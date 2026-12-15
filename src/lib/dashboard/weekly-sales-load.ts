import type { SupabaseClient } from '@supabase/supabase-js';
import { isBarterChannel, projectExcludesBarter } from '@/lib/contracts/barter';
import { erpNumber, parseErpSale, PRODUCT_KIND_LABEL, productKind, type ProductKind } from '@/lib/erp/records';
import { listErpSnapshots, loadErpDatasets, snapshotRecords } from '@/lib/erp/snapshots';
import { loadReportInventory } from '@/lib/inventory/report-inventory';
import { readLatestContractListImport } from '@/lib/contracts/live';
import { customerShortName } from '@/lib/contracts/list-format';
import { fetchAllRows } from '@/lib/utils/pagination';
import { isMissingReferralSchema, loadReferralNames } from '@/lib/sales/referral-sources-store';
import { hasBlockPlan } from '@/lib/sales/plan-performance';
import { buildWeeklySales, type ContractLine } from './weekly-sales';
import { weeklyReviewRange } from './weekly-review';
import { previousReportRange, reportMonthDay, type ReportRange } from './report-range';
import { buildWeeklyFiles } from './weekly-files';
import { loadCashReport, loadCashReportContracts } from '@/lib/finance/cash-report-load';
import { ubDateStr } from '@/lib/utils/date';

type CrmContract = {
    id: string; contract_number: string | null; contract_date: string | null; product_type: string | null; block_name: string | null;
    unit_label: string | null; unit_number: string | null; contracted_area: number | string | null; price_per_sqm: number | string | null;
    prepayment_condition: string | null; total_price: number | string | null; prepayment_due: number | string | null;
    paid_amount: number | string | null; sales_manager: string | null; sales_channel: string | null; contract_status: string | null; customer_name: string | null;
    customer_first_name: string | null; customer_last_name: string | null; rooms: number | null; floor: string | null;
    referral_source_id?: string | null;
};

const money = (value: number | string | null) => value === null || value === '' ? null : erpNumber(String(value));
/** CRM-ийн `product_type` → ERP-ийн бүтээгдэхүүний төрөл (огноотой, огноогүй гэрээнд нэг дүрэм). */
export const crmKind = (productType: string | null): ProductKind => productKind(productType === 'industry' ? 'Агуулах' : productType === 'parking' ? 'Зогсоол'
    : productType === 'commercial' ? 'Үйлчилгээ' : productType === 'residential' ? 'Орон сууц' : productType);

/**
 * Хурлын долоо хоногийн борлуулалтын тайлангийн эх өгөгдлийг уншина (нэг shop = нэг төсөл).
 * ERP snapshot-ыг багануудаар нь танина: гэрээ (`property.sale`) ба бүтээгдэхүүн. Уншилтын алдаа
 * тайланг бүхэлд нь унагаана — хоосон өгөгдлийг 0 гэж харуулахгүй.
 * `range` — хуудсан дээр сонгосон тайлант хугацаа (`resolveReportRange`); өгөөгүй бол хурлын Лхагва–Мягмар.
 * Snapshot, үлдэгдэл, HUB импорт хурлын өдрийн байдлаар хэвээр.
 * Мөнгөн орлого: төсөлд «Касс, харилцахын тайлан» орсон бол тайлант хугацааных (санхүүгийн эрхтэйд; эрхгүйд нууна),
 * эс бөгөөс өмнөх шигээ ERP snapshot-ын зөрүү.
 */
export async function loadWeeklySales(db: SupabaseClient, options: { shopId: string; meetingDate: string; range?: ReportRange; canSeeCustomers: boolean; canReadFinance: boolean }) {
    const { shopId, meetingDate } = options;
    const range = options.range ?? weeklyReviewRange(meetingDate);
    const previous = previousReportRange(range);
    const month = reportMonthDay(range).slice(0, 7);
    const year = Number(month.slice(0, 4));
    const monthNumber = Number(month.slice(5, 7));

    // Хурлын өдөр хүртэлх сүүлийн snapshot-ууд (эхний sheet-ийн баганаар төрлийг танина).
    const metas = await listErpSnapshots(db, shopId, meetingDate);
    const salesMeta = metas.find(meta => meta.kind === 'sales') ?? null;
    // Мөнгөн орлогын зөрүүний өмнөх snapshot: тайлант хугацааны эхнээс хойшгүй (анхдагч 7 хоногт хурлаас 7 хоногийн өмнөх).
    const previousMeta = salesMeta
        ? metas.find(meta => meta.kind === 'sales' && meta.report_date < salesMeta.report_date && meta.report_date <= range.from) ?? null
        : null;
    const [datasets, inventory, hub] = await Promise.all([
        loadErpDatasets(db, shopId, [salesMeta, previousMeta].flatMap(meta => meta ? [meta.id] : [])),
        // Үлдэгдэл: HUB гэрээ + байрны бүртгэл, ERP бүтээгдэхүүн эсвэл байрны бүртгэл (`lib/inventory/report-inventory.ts`).
        loadReportInventory(db, shopId, meetingDate, { metas }),
        // Тайлан бэлдэх эхний алхам: гэрээний HUB жагсаалтын сүүлийн импорт (хурлын өдөр хүртэл).
        readLatestContractListImport(db, shopId, { upTo: meetingDate }),
    ]);
    const sales = snapshotRecords(salesMeta, datasets, parseErpSale);
    const previousSales = snapshotRecords(previousMeta, datasets, parseErpSale);

    // ERP гэрээ алга бол CRM-ийн гэрээ (сар болон өмнөх долоо хоногийг хамруулна).
    const excludeBarter = await projectExcludesBarter(db, shopId);
    let crmContracts: ContractLine[] | null = null;
    let crmUndated = 0;
    let crmUndatedLines: Array<{ kind: ProductKind; block: string | null }> = [];
    if (!sales) {
        // Огноогүй гэрээ (ERP байрны экспортоос үүссэн) хугацааны асуулгад орохгүй — тусад нь авч, тайланд «тодорхойгүй» гэнэ;
        // төрөл, блокоор нь төлөвлөгөөнд хамаарахыг ялгана.
        const undatedRows = await fetchAllRows<{ id: string; product_type: string | null; block_name: string | null; sales_channel: string | null }>((from, to) => db.from('property_contracts')
            .select('id, product_type, block_name, sales_channel')
            .eq('shop_id', shopId).is('deleted_at', null).is('contract_date', null).or('contract_status.is.null,contract_status.neq.cancelled')
            .order('id').range(from, to)).then(rows => rows.filter(row => !excludeBarter || !isBarterChannel(row.sales_channel)));
        crmUndated = undatedRows.length;
        crmUndatedLines = undatedRows.map(row => ({ kind: crmKind(row.product_type), block: row.block_name }));
        const earliest = [`${month}-01`, previous.from].sort()[0];
        const contractFields = 'id, contract_number, contract_date, product_type, block_name, floor, unit_label, unit_number, contracted_area, price_per_sqm, prepayment_condition, total_price, prepayment_due, paid_amount, sales_manager, sales_channel, contract_status, customer_name, customer_first_name, customer_last_name, rooms';
        type ContractPage = PromiseLike<{ data: CrmContract[] | null; error: { message: string } | null }>;
        const readContracts = (withReferral: boolean) => fetchAllRows<CrmContract>((from, to) => db.from('property_contracts')
            .select(withReferral ? `${contractFields}, referral_source_id` : contractFields)
            .eq('shop_id', shopId).is('deleted_at', null).gte('contract_date', earliest).lte('contract_date', range.to)
            .order('contract_date').order('id').range(from, to) as unknown as ContractPage);
        // «Сэжим» (migration 20261023151000): багана алга бол сэжимгүйгээр уншина.
        const rows = await readContracts(true).catch(async (error: unknown) => {
            if (!isMissingReferralSchema({ message: error instanceof Error ? error.message : String(error) })) throw error;
            return readContracts(false);
        });
        const referralNames = await loadReferralNames(db, shopId, rows.map(row => row.referral_source_id));
        crmContracts = rows.filter(row => row.contract_status !== 'cancelled').map(row => {
            const kind = crmKind(row.product_type);
            return {
                key: row.id, contractNumber: row.contract_number, date: row.contract_date, kind, kindLabel: PRODUCT_KIND_LABEL[kind],
                // Давхар нь текст («12», «01», «B1»): тоон бол тоо, эс бөгөөс үлдэгдлийн байрнаас (buildWeeklySales).
                block: row.block_name, unit: row.unit_label ?? row.unit_number, customer: customerShortName(row), rooms: row.rooms, floor: erpNumber(row.floor),
                area: money(row.contracted_area), pricePerSqm: money(row.price_per_sqm), advanceCondition: row.prepayment_condition,
                total: money(row.total_price), advance: money(row.prepayment_due), paid: money(row.paid_amount),
                manager: row.sales_manager, channel: row.sales_channel, status: row.contract_status ?? '',
                referral: row.referral_source_id ? referralNames.get(row.referral_source_id) ?? null : null,
            };
        });
    }

    // Касс, харилцахын тайлан: хүснэгт алга (null) эсвэл файл ороогүй бол өмнөх эх (ERP зөрүү).
    const cashLoaded = await loadCashReport(db, shopId, range, { today: [meetingDate, ubDateStr()].sort()[0] });
    let cashReport: Parameters<typeof buildWeeklySales>[0]['cashReport'] = null;
    if (cashLoaded?.active && options.canReadFinance) {
        const ids = [...new Set(cashLoaded.report.rows.flatMap(row => (row.contractId ? [row.contractId] : [])))];
        const linked = await loadCashReportContracts(db, shopId, ids);
        cashReport = {
            report: cashLoaded.report,
            managerOf: new Map(linked.map(row => [row.id, row.sales_manager])),
            excluded: excludeBarter ? new Set(linked.filter(row => isBarterChannel(row.sales_channel)).map(row => row.id)) : undefined,
        };
    }

    const { data: target, error: targetError } = await db.from('team_sales_targets')
        .select('target_amount, block_amounts').eq('shop_id', shopId).eq('year', year).eq('month', monthNumber).maybeSingle();
    if (targetError) throw targetError;

    const report = buildWeeklySales({
        range, sales, previousSales, crmContracts, crmUndated, crmUndatedLines, excludeBarter,
        inventory: inventory ? { info: inventory.info, rows: inventory.rows, unmatchedContracts: inventory.unmatchedContracts } : null,
        monthTarget: target?.target_amount ? money(target.target_amount) : null,
        monthBlockPlanned: hasBlockPlan(target?.block_amounts),
        cashReport, cashHidden: !!cashLoaded?.active && !options.canReadFinance,
    });
    // Захиалагчийн нэрийг зөвхөн гэрээ харах эрхтэй хүнд харуулна.
    if (!options.canSeeCustomers) {
        report.week.lines = report.week.lines.map(line => ({ ...line, customer: null }));
        report.month.lines = report.month.lines.map(line => ({ ...line, customer: null }));
    }
    // Долоо хоног бүр оруулдаг эх файлууд: аль нь хэзээ орсон, тайланд хэрэгтэй эсэх (`weekly-files.ts`).
    const productsMeta = metas.find(meta => meta.kind === 'products') ?? null;
    const files = buildWeeklyFiles({
        range,
        hub: hub.latest ? { date: hub.latest.report_date, name: hub.latest.file_name, by: hub.latest.created_by_name } : null,
        products: productsMeta ? { date: productsMeta.report_date, name: productsMeta.source } : null,
        sales: salesMeta ? { date: salesMeta.report_date, name: salesMeta.source } : null,
        cash: cashLoaded?.latestTo ? { date: cashLoaded.latestTo, name: cashLoaded.files.find(file => file.periodTo === cashLoaded.latestTo)?.fileName ?? null } : null,
    });
    return { meetingDate, ...report, files };
}
