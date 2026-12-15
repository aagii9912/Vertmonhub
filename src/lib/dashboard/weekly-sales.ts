/**
 * Лхагва гарагийн хурлын БОРЛУУЛАЛТЫН тайлан (нэг төсөл = нэг shop).
 *
 * Эх сурвалж:
 *  - ERP-ийн гэрээний экспорт (`property.sale`) — тайлант долоо хоног болон сарын гэрээ,
 *    менежерээр, хоцролт/үлдэгдэл. Хоёр snapshot байвал «Нийт төлсөн дүн»-гийн зөрүүгээр
 *    мөнгөн орлогыг тооцно (snapshot-ын огноогоор, тайлант долоо хоногтой яг давхцахгүй байж болно).
 *  - Үлдэгдэл, давхрын зураглал: HUB гэрээ давхарласан байрны бүртгэл, ERP-ийн бүтээгдэхүүний экспорт эсвэл
 *    `property_units` (`lib/inventory/report-inventory.ts`). Давхрын зураглалд гэрээтэй (ногоон), бартер (саарал),
 *    бусад нь «Худалдаанд» — захиалсан, хадгалсан ч орно (эзний шийдвэр W14, 2026-10-22).
 *  - ERP гэрээ алга бол CRM-ийн `property_contracts`.
 * Лид, уулзалтын тоо үйл ажиллагааны тайлангаас (`/api/dashboard/reports/operations`) ирнэ.
 *
 * Дүрэм: хоосон дүнг 0 гэж таамаглахгүй; гэрээний дүн, мөнгөн орлого, бартер тусдаа.
 */
import type { ErpProduct, ErpSale, ProductKind } from '@/lib/erp/records';
import { PRODUCT_KIND_LABEL } from '@/lib/erp/records';
import type { InventoryStatus } from '@/lib/inventory/labels';
import { UNIT_STATUS_LABEL } from '@/lib/inventory/labels';
import { contractPlanScope, countsTowardPlan } from '@/lib/sales/plan-performance';
import type { ReportInventorySourceKind } from '@/lib/inventory/report-inventory';
import { knownPeriodAmount, undatedContractsHint } from './contract-dates';
import { previousReportRange, reportMonthDay } from './report-range';
import { isBarterChannel } from '@/lib/contracts/barter';
import { cashReportBasis, cashReportValue, type EffectiveCashReport } from '@/lib/finance/cash-report';

const DAY = 86_400_000;
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const within = (date: string | null, from: string, to: string) => !!date && date >= from && date <= to;

/** Сарыг Лхагва–Мягмар долоо хоногт хуваана (сарын хилээр тасална, 1 өдрийн эхний хэсгийг дараагийнхтай нийлүүлнэ). */
export function monthWeeks(month: string): Array<{ label: string; from: string; to: string }> {
    const first = `${month}-01`;
    const last = shift(shift(`${month}-28`, 4).slice(0, 7) + '-01', -1);
    const segments: Array<{ from: string; to: string }> = [];
    for (let start = first; start <= last;) {
        const tuesday = shift(start, (2 - weekday(start) + 7) % 7);
        const end = tuesday < last ? tuesday : last;
        segments.push({ from: start, to: end });
        start = shift(end, 1);
    }
    if (segments.length > 1 && segments[0].from === segments[0].to) {
        segments[1] = { from: segments[0].from, to: segments[1].to };
        segments.shift();
    }
    return segments.map((segment, index) => ({ ...segment, label: `${index + 1}-р долоо хоног` }));
}

export interface ContractLine {
    key: string;
    contractNumber: string | null;
    date: string | null;
    kind: ProductKind;
    kindLabel: string;
    block: string | null;
    unit: string | null;
    customer: string | null;
    /** Өрөөний тоо: гэрээнд байвал түүнийг, эс бөгөөс үлдэгдлийн байрнаас (ижил ангилал + код). */
    rooms?: number | null;
    /** Давхар (тоо): гэрээнд байвал түүнийг, эс бөгөөс үлдэгдлийн байрнаас; «B1» зэрэг тоон бус давхар → null. */
    floor?: number | null;
    /** «Сэжим» (хаанаас ирсэн) — нэгтгэгч холбох хүртэл үргэлж null. */
    referral?: string | null;
    area: number | null;
    pricePerSqm: number | null;
    advanceCondition: string | null;
    total: number | null;
    advance: number | null;
    paid: number | null;
    manager: string | null;
    channel: string | null;
    status: string;
}

/** Тайлангийн гэрээний мөр: өрөө, давхар, сэжим үргэлж бөглөгдсөн (тодорхойгүй бол null). */
export type ReportContractLine = ContractLine & { rooms: number | null; floor: number | null; referral: string | null };

export interface SnapshotInfo { date: string; source: string }

export interface WeeklySalesInput {
    range: { from: string; to: string };
    /** ERP гэрээний сүүлийн snapshot (хурлын өдрөөс өмнөх). */
    sales: { info: SnapshotInfo; rows: ErpSale[] } | null;
    /** Өмнөх хурлын үеийн snapshot — мөнгөн орлогын зөрүүнд. */
    previousSales: { info: SnapshotInfo; rows: ErpSale[] } | null;
    /** ERP-гүй үед CRM-ийн гэрээ. */
    crmContracts: ContractLine[] | null;
    /** Төсөл бартер гэрээг борлуулалтад тооцдоггүй (`projectExcludesBarter`). */
    excludeBarter?: boolean;
    /** CRM-ийн огноогүй (хугацааны асуулгад ороогүй) идэвхтэй гэрээний тоо. */
    crmUndated?: number;
    /** Тэдгээрийн бүтээгдэхүүн, блок — төлөвлөгөөнд хамаарах огноогүй гэрээг тоолоход (Агуулах г.м. хувийг «+» болгохгүй). */
    crmUndatedLines?: Array<{ kind: ProductKind; block: string | null }>;
    /** Тайлангийн үлдэгдэл (ижил хэлбэрт хувиргасан); `unmatchedContracts` — байр нь олдоогүй амьд гэрээ. */
    inventory: { info: SnapshotInfo & { kind: ReportInventorySourceKind }; rows: ErpProduct[]; unmatchedContracts?: number } | null;
    /** Сарын гэрээний төлөвлөгөө (₮). Тохируулаагүй бол null. */
    monthTarget: number | null;
    /**
     * Сарын төлөвлөгөө блокоор (Б1/Б2/Зогсоол) задалсан эсэх. Задалсан бол Б1/Б2-оос бусад блокийн орон сууц
     * төлөвлөгөөнд хамаарахгүй; өгөөгүй бол задаргаагүй гэж үзнэ (нийт төлөвлөгөөнд орно). Агуулах, Үйлчилгээ үргэлж гадуур.
     */
    monthBlockPlanned?: boolean;
    /**
     * «Касс, харилцахын тайлан» (эзэмшигчийн шийдвэр 2026-12-15): төсөлд файл орсон бол мөнгөн орлого зөвхөн эндээс
     * (ERP snapshot-ын зөрүүг уншихгүй). `managerOf` — тулгасан гэрээ → `sales_manager`; `excluded` — борлуулалтад
     * тооцохгүй (бартер) гэрээ.
     */
    cashReport?: { report: EffectiveCashReport; managerOf: ReadonlyMap<string, string | null>; excluded?: ReadonlySet<string> } | null;
    /** Санхүүгийн эрхгүй хэрэглэгч кассын тайлангийн мөнгөн урсгалыг харахгүй (хэсгийг нууна). */
    cashHidden?: boolean;
}

/** Тайлангийн мөнгөн орлого: ERP snapshot-ын «Нийт төлсөн дүн»-гийн зөрүү эсвэл касс, харилцахын тайлан. */
export interface WeeklyCash {
    source: 'erp_delta' | 'cash_report';
    from: string;
    to: string;
    /** null = тодорхойгүй (тайлан хамраагүй) — 0 биш. */
    delta: number | null;
    /** Хугацааны зарим өдрийг файл хамраагүй — доод хязгаар. */
    lowerBound: boolean;
    /** ERP: төлсөн дүн хоосон мөр. */
    unknown: number;
    basis: string;
    /** Касс: гэрээгүй / тулгагдаагүй орлого (нийтэд орсон, менежер тодорхойгүй). */
    unassigned?: number;
}

const sum = (values: Array<number | null>) => values.reduce<number>((total, value) => total + (value ?? 0), 0);
const missing = (values: Array<number | null>) => values.filter(value => value === null).length;
/** Нэг ч утга тодорхойгүй бол нийлбэр тодорхойгүй (null) — хоосон төлсөн дүн, урьдчилгааг 0 гэж нэмэхгүй. */
export const knownSum = (values: Array<number | null>): number | null => values.some(value => value === null) ? null : sum(values);

export function saleToLine(sale: ErpSale): ContractLine {
    return {
        key: sale.key, contractNumber: sale.contractNumber, date: sale.orderDate, kind: sale.kind, kindLabel: PRODUCT_KIND_LABEL[sale.kind],
        block: sale.block, unit: sale.unitCode, customer: sale.customer, area: sale.area, pricePerSqm: sale.pricePerSqm,
        advanceCondition: sale.advanceCondition, total: sale.total, advance: sale.advanceAmount, paid: sale.paid,
        manager: sale.manager, channel: sale.channel, status: sale.statusLabel,
    };
}

/** `barter` — тухайн хугацааны бартер гэрээний тоо (мэдээлэл; төсөл бартерыг хасдаг бол мөр, тоо, дүнд ороогүй). */
function summarize(lines: ContractLine[], barter = 0) {
    const byKind = new Map<ProductKind, ContractLine[]>();
    for (const line of lines) byKind.set(line.kind, [...(byKind.get(line.kind) ?? []), line]);
    return {
        count: lines.length,
        total: sum(lines.map(line => line.total)),
        missingTotals: missing(lines.map(line => line.total)),
        barter,
        byKind: [...byKind].map(([kind, rows]) => ({
            kind, label: PRODUCT_KIND_LABEL[kind], count: rows.length, total: sum(rows.map(row => row.total)),
            advance: knownSum(rows.map(row => row.advance)), paid: knownSum(rows.map(row => row.paid)),
        })).sort((a, b) => b.total - a.total),
    };
}

export type FloorCell = { code: string; model: string | null; area: number | null; status: InventoryStatus | null; statusLabel: string; barter: boolean; manager: string | null };
export type FloorTone = 'sold' | 'available' | 'barter';
/** Давхрын зураглалын нүд: бартер (худалдаанд биш) → саарал, зарагдсан/хүлээлгэсэн → гэрээтэй, бусад бүгд «Худалдаанд». */
export const floorTone = (cell: Pick<FloorCell, 'barter' | 'status'>): FloorTone =>
    cell.barter && cell.status !== 'available' ? 'barter' : cell.status === 'sold' || cell.status === 'handed_over' ? 'sold' : 'available';
/** Ногоон нүдний тайлбар (дэлгэц, илтгэл нэг): HUB горимд (`contracts`) амьд гэрээ, ERP/байрны бүртгэлд байрны төлөв. */
export const floorSoldLabel = (liveContracts: boolean) => liveContracts ? 'Амьд гэрээтэй (цуцлаагүй)' : 'Гэрээтэй (зарагдсан, хүлээлгэсэн)';

export function buildWeeklySales(input: WeeklySalesInput) {
    const { range } = input;
    // Тайлант сар = хугацааны ихэнх өдөр орсон сар, сарын эхнээс `monthDay` хүртэл (`reportMonthDay`).
    const monthDay = reportMonthDay(range);
    const month = monthDay.slice(0, 7);
    const weeks = monthWeeks(month);
    const notes: string[] = [];

    // Гэрээ: ERP байвал түүнээс, үгүй бол CRM-ээс. Цуцлагдсан гэрээг тоолохгүй.
    // Өрөө, давхар дутуу бол үлдэгдлийн ижил ангилал + кодтой байрнаас (HUB/ERP гэрээнд байдаггүй).
    const units = new Map((input.inventory?.rows ?? []).map(unit => [`${unit.kind}|${unit.code}`, unit]));
    const enrich = (line: ContractLine): ReportContractLine => {
        const unit = line.unit && (line.rooms == null || line.floor == null) ? units.get(`${line.kind}|${line.unit.split(',')[0].trim()}`) : undefined;
        return { ...line, rooms: line.rooms ?? unit?.rooms ?? null, floor: line.floor ?? unit?.floor ?? null, referral: line.referral ?? null };
    };
    const liveLines = input.sales
        ? input.sales.rows.filter(sale => sale.status !== 'cancelled').map(saleToLine)
        : input.crmContracts ?? [];
    // Төслийн тохиргоо асаалттай бол бартер гэрээ жагсаалт, тоо, дүнд орохгүй (`lib/contracts/barter.ts`).
    const countBarter = (lines: ContractLine[]) => lines.filter(line => isBarterChannel(line.channel)).length;
    const barterLines = input.excludeBarter ? liveLines.filter(line => isBarterChannel(line.channel)) : [];
    const allLines = liveLines.filter(line => !barterLines.includes(line)).map(enrich);
    const barterWithin = (from: string, to: string) => barterLines.filter(line => within(line.date, from, to)).length;
    const barterInMonth = barterWithin(`${month}-01`, monthDay);
    if (barterInMonth) notes.push(`Энэ сарын ${barterInMonth} бартер гэрээг борлуулалтын гүйцэтгэлд тооцоогүй.`);
    if (!input.sales) notes.push(input.crmContracts ? 'ERP гэрээний экспорт оруулаагүй тул CRM-ийн гэрээг ашиглав.' : 'Гэрээний мэдээлэл алга.');
    const byDate = (a: ContractLine, b: ContractLine) => (a.date ?? '').localeCompare(b.date ?? '') || a.key.localeCompare(b.key);
    const weekLines = allLines.filter(line => within(line.date, range.from, range.to)).sort(byDate);
    // Сарын эхнээс сарын тайлант өдөр (`monthDay`) хүртэл — хурлын өдрийн snapshot-д орсон дараагийн гэрээг тоолохгүй.
    const monthLines = allLines.filter(line => within(line.date, `${month}-01`, monthDay));
    // Харьцуулах хугацаа = өмнөх ижил урттай хугацаа (7 хоногт өмнөх хурлын 7 хоног; `report-range.ts`).
    const previousWeek = previousReportRange(range);
    const undated = input.sales ? allLines.filter(line => !line.date).length : input.crmUndated ?? 0;
    // Төлөвлөгөөтэй харьцуулахдаа зөвхөн төлөвлөгөөнд хамаарах гэрээ («Төлөвлөгөөний биелэлт»-тэй нэг дүрэм) —
    // огноогүй гэрээнээс ч төлөвлөгөөнд хамаарахыг л «+»-д тооцно.
    const inPlan = (line: { kind: ProductKind; block: string | null }) =>
        countsTowardPlan(contractPlanScope({ product_type: line.kind, block_name: line.block }), input.monthBlockPlanned ?? false);
    const undatedLines = input.sales ? allLines.filter(line => !line.date) : input.crmUndatedLines;
    const undatedPlan = undatedLines ? undatedLines.filter(inPlan).length : undated;
    if (undated) notes.push(input.sales ? `${undated} гэрээний огноо хоосон тул хугацаанд ороогүй.`
        : `${undatedContractsHint(undated)} Эсвэл ERP-ийн борлуулалтын экспортыг оруулбал долоо хоногийн тайлан түүнээс тооцогдоно.`);

    const kinds = [...new Set(monthLines.map(line => line.kind))];
    const monthByWeek = kinds.map(kind => {
        const rows = monthLines.filter(line => line.kind === kind);
        return { kind, label: PRODUCT_KIND_LABEL[kind], weeks: weeks.map(week => rows.filter(line => within(line.date, week.from, week.to)).length), count: rows.length, total: sum(rows.map(row => row.total)) };
    });

    // Мөнгөн орлого: касс, харилцахын тайлан (төсөлд файл орсон бол), эс бөгөөс хоёр ERP snapshot-ын «Нийт төлсөн дүн»-гийн зөрүү.
    let cash: { from: string; to: string; delta: number | null; perManager: Map<string, number>; unknown: number; lowerBound?: boolean; basis?: string; unassigned?: number } | null = null;
    if (input.cashHidden) {
        notes.push('Мөнгөн орлогыг санхүүгийн эрхтэй ажилтан харна.');
    } else if (input.cashReport) {
        const { report, managerOf, excluded } = input.cashReport;
        const rows = report.rows.filter(row => !row.contractId || !excluded?.has(row.contractId));
        const value = cashReportValue(report, rows);
        const perManager = new Map<string, number>();
        let unassignedCents = 0;
        for (const row of rows) {
            if (row.contractId && managerOf.has(row.contractId)) {
                const name = managerOf.get(row.contractId) || 'Менежергүй';
                perManager.set(name, (perManager.get(name) ?? 0) + Math.round(row.amount * 100));
            } else unassignedCents += Math.round(row.amount * 100);
        }
        const unassigned = unassignedCents / 100;
        cash = {
            from: range.from, to: report.through ?? range.to, delta: value.value, lowerBound: value.lowerBound, unknown: 0,
            perManager: new Map([...perManager].map(([name, cents]) => [name, cents / 100])), unassigned,
            basis: `${cashReportBasis(report)}${unassigned ? ` Гэрээгүй / тулгагдаагүй орлого ${unassigned.toLocaleString('en-US')}₮ нийтэд орсон, менежерт хуваагдаагүй.` : ''}`
                + (excluded?.size && rows.length < report.rows.length ? ' Бартер гэрээний орлого ороогүй.' : ''),
        };
    } else if (input.sales && input.previousSales && input.previousSales.info.date < input.sales.info.date) {
        const before = new Map(input.previousSales.rows.map(sale => [sale.key, sale.paid]));
        const perManager = new Map<string, number>();
        let delta = 0;
        let unknown = 0;
        for (const sale of input.sales.rows) {
            if (sale.paid === null) { unknown++; continue; }
            const change = sale.paid - (before.get(sale.key) ?? 0);
            if (!change) continue;
            delta += change;
            const name = sale.manager ?? 'Менежергүй';
            perManager.set(name, (perManager.get(name) ?? 0) + change);
        }
        cash = { from: input.previousSales.info.date, to: input.sales.info.date, delta, perManager, unknown };
    } else if (input.sales) {
        notes.push('Мөнгөн орлогыг тооцоход өмнөх долоо хоногийн ERP гэрээний snapshot хэрэгтэй.');
    }

    // Менежерээр (долоо хоног, сар, мөнгөн орлого).
    // Долоо хоног хоёр сар дамнаж болох тул долоо хоног, сарыг тус тусад нь тоолно.
    const managers = new Map<string, { manager: string; weekCount: number; weekTotal: number; monthCount: number; monthTotal: number }>();
    const managerRow = (name: string) => managers.get(name) ?? managers.set(name, { manager: name, weekCount: 0, weekTotal: 0, monthCount: 0, monthTotal: 0 }).get(name)!;
    for (const line of weekLines) {
        const row = managerRow(line.manager ?? 'Менежергүй');
        row.weekCount++;
        row.weekTotal += line.total ?? 0;
    }
    for (const line of monthLines) {
        const row = managerRow(line.manager ?? 'Менежергүй');
        row.monthCount++;
        row.monthTotal += line.total ?? 0;
    }
    for (const name of cash?.perManager.keys() ?? []) managerRow(name);
    const byManager = [...managers.values()].map(row => ({ ...row, cash: cash && cash.delta !== null ? cash.perManager.get(row.manager) ?? 0 : null }))
        .sort((a, b) => b.monthTotal - a.monthTotal || b.weekTotal - a.weekTotal || a.manager.localeCompare(b.manager, 'mn'));

    // Авлага: одоогийн ERP snapshot-ын идэвхтэй гэрээ.
    const active = input.sales?.rows.filter(sale => sale.status === 'active') ?? [];
    const receivables = input.sales ? {
        balance: sum(active.map(sale => sale.balance)),
        overdue: sum(active.map(sale => sale.overdue)),
        overdueContracts: new Set(active.filter(sale => (sale.overdue ?? 0) > 0).map(sale => sale.contractNumber)).size,
        penalty: sum(active.map(sale => sale.penalty)),
        missing: missing(active.map(sale => sale.balance)),
    } : null;

    // Үлдэгдэл ба давхрын зураглал.
    const inventory = input.inventory ? (() => {
        const groups = new Map<string, { block: string; kind: ProductKind; label: string; total: number; barter: number; statuses: Record<string, number> }>();
        for (const unit of input.inventory.rows) {
            const block = unit.block ?? 'Блокгүй';
            const id = `${block}|${unit.kind}`;
            const group = groups.get(id) ?? { block, kind: unit.kind, label: PRODUCT_KIND_LABEL[unit.kind], total: 0, barter: 0, statuses: {} };
            group.total++;
            if (unit.barter) group.barter++;
            const status = unit.status ?? 'unknown';
            group.statuses[status] = (group.statuses[status] ?? 0) + 1;
            groups.set(id, group);
        }
        const residential = input.inventory.rows.filter(unit => unit.kind === 'residential' && unit.floor !== null);
        const floorMaps = [...new Set(residential.map(unit => unit.block ?? 'Блокгүй'))].sort().map(block => {
            const units = residential.filter(unit => (unit.block ?? 'Блокгүй') === block);
            const models = [...new Set(units.map(unit => unit.model ?? '—'))].sort((a, b) => a.localeCompare(b, 'mn', { numeric: true }));
            const floors = [...new Set(units.map(unit => unit.floor!))].sort((a, b) => b - a).map(floor => {
                const cells: Record<string, FloorCell[]> = {};
                for (const unit of units.filter(unit => unit.floor === floor)) {
                    (cells[unit.model ?? '—'] ||= []).push({ code: unit.code, model: unit.model, area: unit.area, status: unit.status, statusLabel: unit.statusLabel, barter: unit.barter, manager: unit.manager });
                }
                const list = Object.values(cells).flat();
                const tones = list.map(floorTone);
                return {
                    floor, cells,
                    counts: { sold: tones.filter(t => t === 'sold').length, available: tones.filter(t => t === 'available').length, barter: tones.filter(t => t === 'barter').length },
                };
            });
            const totals = floors.reduce((acc, row) => ({ sold: acc.sold + row.counts.sold, available: acc.available + row.counts.available, barter: acc.barter + row.counts.barter }), { sold: 0, available: 0, barter: 0 });
            return { block, models, floors, totals };
        });
        return {
            source: input.inventory.info,
            blocks: [...groups.values()].sort((a, b) => a.block.localeCompare(b.block, 'mn', { numeric: true }) || a.kind.localeCompare(b.kind)),
            statusLabels: { ...UNIT_STATUS_LABEL, unknown: 'Тодорхойгүй' } as Record<string, string>,
            floorMaps,
        };
    })() : null;
    if (!inventory) notes.push('Байрны үлдэгдлийн мэдээлэл алга (ERP бүтээгдэхүүний экспорт эсвэл байрны бүртгэл).');
    if (input.inventory?.unmatchedContracts) notes.push(`${input.inventory.unmatchedContracts} амьд гэрээний байр байрны бүртгэлд олдоогүй тул үлдэгдэлд тооцогдоогүй.`);

    const week = summarize(weekLines, input.excludeBarter ? barterWithin(range.from, range.to) : countBarter(weekLines));
    const monthSummary = summarize(monthLines, input.excludeBarter ? barterInMonth : countBarter(monthLines));
    const planLines = monthLines.filter(inPlan);
    const planTotal = sum(planLines.map(line => line.total));
    const previousWeekLines = allLines.filter(line => within(line.date, previousWeek.from, previousWeek.to));
    return {
        range,
        // `lines` — сарын амьд гэрээ огноо, түлхүүрээр (Лхагвын илтгэлийн сарын гэрээний хүснэгт).
        month: { month, weeks, ...monthSummary, lines: [...monthLines].sort(byDate), byWeek: monthByWeek,
            planCount: planLines.length, planTotal, outsidePlanCount: monthLines.length - planLines.length,
            target: input.monthTarget, attainmentPct: input.monthTarget && knownPeriodAmount(planTotal, planLines.length, undatedPlan) !== null ? Math.round(planTotal / input.monthTarget * 100) : null },
        week: { ...week, lines: weekLines },
        previousWeek: { ...previousWeek, count: previousWeekLines.length, total: sum(previousWeekLines.map(line => line.total)) },
        byManager,
        cash: cash ? {
            source: input.cashReport ? 'cash_report' : 'erp_delta', from: cash.from, to: cash.to, delta: cash.delta, lowerBound: !!cash.lowerBound,
            unknown: cash.unknown, unassigned: cash.unassigned,
            basis: cash.basis ?? `ERP-ийн «Нийт төлсөн дүн»-гийн зөрүү (${cash.from} → ${cash.to}). Бартер, буцаалт ERP-д бүртгэгдсэнээрээ орно; банкны хуулгатай тулгаагүй.`,
        } satisfies WeeklyCash : null,
        /** Касс тайлан орсон ч санхүүгийн эрхгүй — мөнгөн орлогыг нуусан. */
        cashHidden: !!input.cashHidden,
        receivables,
        inventory,
        sources: {
            sales: input.sales?.info ?? null,
            previousSales: input.previousSales?.info ?? null,
            contracts: input.sales ? 'erp' as const : input.crmContracts ? 'crm' as const : null,
            /** Огноогүй гэрээ — >0 бол долоо хоног, сарын тоо бүрэн биш (`lib/dashboard/contract-dates.ts`). */
            undatedContracts: undated,
            /** Үүнээс төлөвлөгөөнд хамаарах нь — төлөвлөгөөтэй харьцуулсан дүн, хувийн «+»/«—» үүгээр. */
            undatedPlanContracts: undatedPlan,
        },
        notes,
    };
}

export type WeeklySalesReport = ReturnType<typeof buildWeeklySales>;
