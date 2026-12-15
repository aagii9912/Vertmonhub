import { z } from 'zod';
import { ACTIVE_STATUSES, UNCATEGORIZED_LABEL, categoryOptionLabel, sourceLabel, type LeadCategoryOption } from '@/lib/leads/labels';
import { unitCategoryLabel } from '@/lib/inventory/labels';
import { getLeadWorkQueues } from '@/lib/leads/work-queue';
import { formatMNT } from '@/lib/utils/currency';
import { ubDateStr, ubMonthRange } from '@/lib/utils/date';
import { isBuyerMeeting, MEETING_TYPES } from '@/lib/viewings/labels';
import {
    isMonthlySalesCount, MONTHLY_SALES_LABELS, MONTHLY_SALES_METRICS, MonthlySalesBlocksSchema, monthlySalesAttainment,
    type MonthlySalesField, type MonthlySalesMonth,
} from '@/lib/sales/monthly';
import {
    cashReportScopes, contractAutoValue, contractPlanScope, countsTowardPlan, hasBlockPlan, monthDayRange, resolveMonthMetric, sumPlanValues,
    type PlanResolvedValue, type PlanScope,
} from '@/lib/sales/plan-performance';
import { cashRangeText, cashReportBasis, cashReportValue, type CashReportFile, type EffectiveCashReport } from '@/lib/finance/cash-report';
import { periodContractAmount, periodContractCount, undatedContractsHint } from './contract-dates';

export const OperationsRangeSchema = z.object({
    from: z.iso.date(),
    to: z.iso.date(),
}).refine(({ from, to }) => from <= to && Date.parse(to) - Date.parse(from) <= 366 * 86_400_000, {
    message: 'Эхлэх, дуусах огноог зөв сонгоно уу. Хугацаа 367 өдрөөс урт байж болохгүй.',
});

export type OperationsRange = z.infer<typeof OperationsRangeSchema>;
type Amount = number | string | null;
export interface OperationsContract {
    id: string;
    contract_date: string | null;
    contract_status: string | null;
    total_price: Amount;
    prepayment_paid_cash: Amount;
    product_type?: string | null;
    block_name?: string | null;
    deleted_at?: string | null;
}
export interface OperationsViewing {
    scheduled_at: string;
    status: string | null;
    meeting_type?: string | null;
    deleted_at?: string | null;
}
export interface OperationsLead {
    created_at: string;
    status: string;
    source: string | null;
    sales_manager_name: string | null;
    last_contact_at: string | null;
    next_followup_at: string | null;
    viewing_scheduled_at: string | null;
    category_id?: string | null;
    deleted_at?: string | null;
}
/** Төслийн лидийн ангилал (архивласан нь орно) — «Ангиллаар» задаргааны нэр, эрэмбэ. */
export type OperationsLeadCategory = Pick<LeadCategoryOption, 'id' | 'name' | 'is_active'>;
export interface OperationsTransaction {
    txn_date: string;
    type: string;
    amount: Amount;
    method: string | null;
    contract_id: string | null;
    receipt_kind?: string | null;
}
export interface OperationsTarget {
    year: number; month: number; target_amount: Amount;
    cashflow_target_amount?: Amount; manual_contract_actual_amount?: Amount; manual_cashflow_actual_amount?: Amount;
    contract_count_target?: Amount; manual_contract_count_actual?: Amount;
    revision?: number;
    /** Блокийн задаргаа — төлөвлөгөөнд хамаарах гэрээг ялгахад (`hasBlockPlan`). */
    block_amounts?: unknown;
}

function amount(value: Amount): number | null {
    if (value === null || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) throw new Error('Тайлангийн мөнгөн дүн буруу байна');
    return n;
}

/** Only complete calendar months have comparable stored monthly targets. */
export function targetMonths({ from, to }: OperationsRange): string[] | null {
    const [year, month, day] = from.split('-').map(Number);
    const [endYear, endMonth] = to.split('-').map(Number);
    const end = ubMonthRange(endYear, endMonth - 1).end;
    if (day !== 1 || ubDateStr(new Date(end.getTime() - 1)) !== to) return null;
    const months: string[] = [];
    for (let index = year * 12 + month - 1; index <= endYear * 12 + endMonth - 1; index++) {
        months.push(`${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, '0')}`);
    }
    return months;
}

/** Сарын төлөвлөгөөтэй харьцуулах гэрээний гүйцэтгэл (дүн, тоо) — «Төлөвлөгөөний биелэлт»-ийн M1 дүрмээр. */
export interface OperationsResolvedMonth { contract: PlanResolvedValue; count: PlanResolvedValue }

export interface MonthlyPerformance {
    /**
     * `resolvedCash` — сарын орсон мөнгө M1 дүрмээр: блок = гараар оруулсан нүд, оруулаагүй блок тодорхойгүй (энэ тайланд
     * блокоор ledger тооцохгүй) тул нийт нь доод хязгаар «+»; задаргаагүй гар нийт байвал түүнийг. Санхүүгийн эрхгүйд null.
     */
    months: (MonthlySalesMonth & { year: number; resolved: OperationsResolvedMonth; resolvedCash: PlanResolvedValue | null })[];
    completeMonths: boolean;
    cashflowVisible: boolean;
    /** Системийн орсон мөнгө касс, харилцахын тайлангаас (төсөлд файл орсон бол); эс бөгөөс зөвхөн гараар. */
    cashSource?: 'cash_report' | 'manual';
}

const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;

/** Хадгалсан сарын мөр → `MonthlySalesMonth` (блокийн задаргааг `getTeamMonthlySales`-тай ижил схемээр). */
function monthlySalesRow(target: OperationsTarget | undefined, month: number): MonthlySalesMonth {
    return {
        month, revision: target?.revision ?? 0,
        block_amounts: MonthlySalesBlocksSchema.parse(target?.block_amounts ?? {}),
        target_amount: amount(target?.target_amount ?? null),
        cashflow_target_amount: amount(target?.cashflow_target_amount ?? null),
        manual_contract_actual_amount: amount(target?.manual_contract_actual_amount ?? null),
        manual_cashflow_actual_amount: amount(target?.manual_cashflow_actual_amount ?? null),
        contract_count_target: amount(target?.contract_count_target ?? null),
        manual_contract_count_actual: amount(target?.manual_contract_count_actual ?? null),
    };
}

/**
 * Сар бүрийн гэрээний гүйцэтгэл (дүн, тоо) — «Төлөвлөгөөний биелэлт»-тэй нэг дүрэм (`contractAutoValue`, `resolveMonthMetric`):
 * блок = гараар оруулсан нүд ?? систем (огноотой, цуцлаагүй, төлөвлөгөөнд хамаарах гэрээ; задаргаагүй төлөвлөгөөтэй сард бусад
 * блокийн орон сууц нийтэд); огноогүй амьд гэрээтэй хүрээ доод хязгаар. Гар ба системийн дүнг нэг хүрээнд хэзээ ч нэмэхгүй.
 */
export function resolveOperationsMonths(contracts: OperationsContract[], targets: OperationsTarget[], months: readonly string[]): Map<string, OperationsResolvedMonth> {
    const undated: Record<PlanScope, number> = { b1: 0, b2: 0, parking: 0, residential_other: 0 };
    const agg = new Map<string, { count: number; cents: number; missingAmounts: number }>();
    for (const contract of contracts) {
        if (contract.deleted_at || contract.contract_status === 'cancelled') continue;
        const scope = contractPlanScope(contract);
        if (!scope) continue;
        if (!contract.contract_date) { undated[scope]++; continue; }
        const key = `${contract.contract_date.slice(0, 7)}|${scope}`;
        const row = agg.get(key) ?? { count: 0, cents: 0, missingAmounts: 0 };
        const value = amount(contract.total_price);
        row.count++;
        if (value === null) row.missingAmounts++;
        else row.cents += Math.round(value * 100);
        agg.set(key, row);
    }
    const byMonth = new Map(targets.map(row => [monthKey(row.year, row.month), row]));
    return new Map(months.map(key => {
        const row = monthlySalesRow(byMonth.get(key), Number(key.slice(5, 7)));
        const blockPlanned = hasBlockPlan(row.block_amounts);
        const auto = (scope: PlanScope, kind: 'count' | 'amount') => {
            const cell = agg.get(`${key}|${scope}`) ?? { count: 0, cents: 0, missingAmounts: 0 };
            return contractAutoValue({ count: cell.count, amount: cell.cents / 100, missingAmounts: cell.missingAmounts }, undated[scope], kind);
        };
        const resolve = (metric: 'contract' | 'contract_count', kind: 'count' | 'amount') => resolveMonthMetric(row, metric,
            { b1: auto('b1', kind), b2: auto('b2', kind), parking: auto('parking', kind) }, blockPlanned ? null : auto('residential_other', kind));
        return [key, { contract: resolve('contract', 'amount'), count: resolve('contract_count', 'count') }];
    }));
}

/**
 * Management input is shown separately; missing months remain unknown and partial months are never prorated.
 * `cashReport` (төсөлд «Касс, харилцахын тайлан» орсон бол): блокийн системийн орсон мөнгө тэр тайлангаас
 * (`cashReportScopes`, «Төлөвлөгөөний биелэлт»-тэй нэг дүрэм); гараар оруулсан нүд давамгайлна.
 */
export function buildMonthlyPerformance(
    targets: OperationsTarget[], range: OperationsRange, cashflowVisible: boolean, contracts: OperationsContract[],
    cashReport?: { files: readonly CashReportFile[]; today: string } | null,
): MonthlyPerformance {
    const months = targetMonths(range);
    const byMonth = new Map(targets.map(row => [monthKey(row.year, row.month), row]));
    const resolved = resolveOperationsMonths(contracts, targets, months ?? []);
    const unknownCash = { value: null, lowerBound: true };
    const scopeOf = new Map(contracts.filter(contract => !contract.deleted_at).map(contract => [contract.id, contractPlanScope(contract)]));
    const systemCash = (key: string, row: MonthlySalesMonth): PlanResolvedValue => {
        if (!cashReport) return resolveMonthMetric(row, 'cashflow', { b1: unknownCash, b2: unknownCash, parking: unknownCash }, null);
        const scopes = cashReportScopes(cashReport.files, monthDayRange(key), cashReport.today, scopeOf);
        const extra = sumPlanValues(hasBlockPlan(row.block_amounts) ? [scopes.value('unassigned')] : [scopes.value('residential_other'), scopes.value('unassigned')]);
        return resolveMonthMetric(row, 'cashflow', { b1: scopes.value('b1'), b2: scopes.value('b2'), parking: scopes.value('parking') }, extra);
    };
    return { completeMonths: months !== null, cashflowVisible, cashSource: cashReport ? 'cash_report' : 'manual', months: (months ?? []).map(key => {
        const [year, month] = key.split('-').map(Number);
        const row = byMonth.get(key);
        return { year, month, revision: row?.revision ?? 0,
            contract_count_target: amount(row?.contract_count_target ?? null),
            manual_contract_count_actual: amount(row?.manual_contract_count_actual ?? null),
            target_amount: amount(row?.target_amount ?? null),
            manual_contract_actual_amount: amount(row?.manual_contract_actual_amount ?? null),
            cashflow_target_amount: cashflowVisible ? amount(row?.cashflow_target_amount ?? null) : null,
            manual_cashflow_actual_amount: cashflowVisible ? amount(row?.manual_cashflow_actual_amount ?? null) : null,
            resolved: resolved.get(key)!,
            resolvedCash: cashflowVisible ? systemCash(key, monthlySalesRow(row, month)) : null };
    }) };
}

/** Cash-basis meaning is shared by the operations report and finance dashboard/AI. */
/** Мөнгөн орлогод тооцох хэлбэр (бартер, хэлбэр тодорхойгүйг оруулахгүй). */
export const CASH_RECEIPT_METHODS = ['cash', 'bank', 'bank_transfer', 'mortgage'] as const;

export function summarizeCashTransactions(transactions: OperationsTransaction[], range: OperationsRange, receiptClassificationAvailable = true) {
    const cash = {
        receipts: 0, receiptCount: 0, contractReceipts: 0, disbursements: 0, disbursementCount: 0,
        barterReceipts: 0, barterDisbursements: 0, unclassifiedReceipts: 0, unclassifiedDisbursements: 0, unclassifiedCount: 0, net: 0,
        advanceReceipts: 0, advanceReceiptCount: 0, installmentReceipts: 0, otherReceipts: 0,
        unclassifiedCashReceipts: 0, unclassifiedCashReceiptCount: 0, receiptClassificationAvailable,
    };
    for (const t of transactions) {
        if (t.txn_date < range.from || t.txn_date > range.to) continue;
        const value = amount(t.amount);
        if (value === null) throw new Error('Гүйлгээний дүн дутуу байна');
        if ((CASH_RECEIPT_METHODS as readonly string[]).includes(t.method || '')) {
            if (t.type === 'receipt') {
                cash.receipts += value;
                cash.receiptCount++;
                if (t.contract_id) cash.contractReceipts += value;
                if (t.receipt_kind === 'advance') {
                    cash.advanceReceipts += value;
                    cash.advanceReceiptCount++;
                } else if (t.receipt_kind === 'installment') cash.installmentReceipts += value;
                else if (t.receipt_kind === 'other') cash.otherReceipts += value;
                else {
                    cash.unclassifiedCashReceipts += value;
                    cash.unclassifiedCashReceiptCount++;
                }
            } else if (t.type === 'disbursement') {
                cash.disbursements += value;
                cash.disbursementCount++;
            }
        } else if (t.method === 'barter') {
            if (t.type === 'receipt') cash.barterReceipts += value;
            else if (t.type === 'disbursement') cash.barterDisbursements += value;
        } else {
            cash.unclassifiedCount++;
            if (t.type === 'receipt') cash.unclassifiedReceipts += value;
            else if (t.type === 'disbursement') cash.unclassifiedDisbursements += value;
        }
    }
    cash.net = cash.receipts - cash.disbursements;
    return cash;
}

export function buildOperationsReport(input: {
    range: OperationsRange;
    now: string;
    contracts: OperationsContract[];
    leads: OperationsLead[];
    transactions: OperationsTransaction[] | null;
    targets: OperationsTarget[];
    receiptClassificationAvailable?: boolean;
    viewings?: OperationsViewing[];
    meetingClassificationAvailable?: boolean;
    /** Ангилалгүй төсөлд задаргаа хоосон. */
    categories?: OperationsLeadCategory[];
    /** Касс, харилцахын тайлан (төсөлд файл орсон, санхүүгийн эрхтэй) — хугацааны орсон мөнгөний эх. */
    cashReport?: EffectiveCashReport | null;
}) {
    const { range, now } = input;
    const within = (date: string | null) => !!date && date >= range.from && date <= range.to;
    const contracts = input.contracts.filter(c => !c.deleted_at && c.contract_status !== 'cancelled');
    const periodContracts = contracts.filter(c => within(c.contract_date));
    let contractValue = 0;
    let missingContractAmounts = 0;
    const products = new Map<string, { productType: string; label: string; count: number; value: number; missingAmounts: number }>();
    for (const c of periodContracts) {
        const value = amount(c.total_price);
        const productType = c.product_type?.trim() || 'unknown';
        const product = products.get(productType) || { productType, label: productType === 'unknown' ? 'Төрөл тодорхойгүй' : unitCategoryLabel(productType), count: 0, value: 0, missingAmounts: 0 };
        product.count++;
        if (value === null) product.missingAmounts++;
        else product.value += value;
        products.set(productType, product);
        if (value === null) missingContractAmounts++;
        else contractValue += value;
    }
    const periodViewings = input.viewings?.filter(v => !v.deleted_at && within(ubDateStr(new Date(v.scheduled_at))));
    const completedViewings = periodViewings?.filter(v => v.status === 'completed');
    const classifiedTypes: readonly string[] = MEETING_TYPES;
    const meetings = periodViewings && completedViewings ? {
        count: periodViewings.length,
        completed: completedViewings.length,
        newCustomer: completedViewings.filter(v => v.meeting_type === 'new_customer').length,
        repeatCustomer: completedViewings.filter(v => v.meeting_type === 'repeat_customer').length,
        // «Захиалагч» бүл: шинэ + бусад (хуучин `existing_buyer`) — эзэмшигчийн шийдвэр 2026-12-08.
        existingBuyer: completedViewings.filter(v => isBuyerMeeting(v.meeting_type)).length,
        unclassified: completedViewings.filter(v => !classifiedTypes.includes(v.meeting_type || '')).length,
        scheduled: periodViewings.filter(v => v.status === 'scheduled').length,
        cancelled: periodViewings.filter(v => v.status === 'cancelled').length,
        noShow: periodViewings.filter(v => v.status === 'no_show').length,
        unknownStatus: periodViewings.filter(v => !['completed', 'scheduled', 'cancelled', 'no_show'].includes(v.status || '')).length,
        classificationAvailable: input.meetingClassificationAvailable !== false,
        basis: 'Улаанбаатарын цагаар тайлант хугацаанд товлосон, болсон гэж тэмдэглэсэн уулзалтын бүртгэл. Давтан уулзалтыг тусдаа тоолно. Энэ нь давхардалгүй хүний тоо биш.',
    } : null;
    const snapshots = contracts.map(c => amount(c.prepayment_paid_cash));
    const months = targetMonths(range);
    const targets = new Map(input.targets.map(t => [`${t.year}-${String(t.month).padStart(2, '0')}`, amount(t.target_amount)]));
    const targetValues = months?.map(m => targets.get(m) ?? null);
    const targetAmount = targetValues?.length && targetValues.every(t => t !== null)
        ? targetValues.reduce<number>((sum, n) => sum + (n ?? 0), 0) : null;
    // Төлөвлөгөөтэй харьцуулахдаа зөвхөн төлөвлөгөөнд хамаарах гэрээ (Б1/Б2/Зогсоол; задаргаагүй төлөвлөгөөнд бусад блокийн
    // орон сууц ч орно) — Агуулах, Үйлчилгээ нь «Төлөвлөгөөний биелэлт» хуудастай адил тусдаа.
    const blockPlanned = new Map(input.targets.map(t => [`${t.year}-${String(t.month).padStart(2, '0')}`, hasBlockPlan(t.block_amounts)]));
    let planValue = 0;
    let planCount = 0;
    for (const c of periodContracts) {
        if (!countsTowardPlan(contractPlanScope(c), blockPlanned.get(c.contract_date!.slice(0, 7)) ?? false)) continue;
        planCount++;
        planValue += amount(c.total_price) ?? 0;
    }
    // Биелэлт: сар бүрийн гүйцэтгэл «Төлөвлөгөөний биелэлт»-ийн M1 дүрмээр (гараар оруулсан блок давамгайлна, огноогүй
    // гэрээтэй хүрээ доод хязгаар) — тодорхойгүй сарыг 0 гэж нэмэхгүй.
    const resolvedMonths = months ? resolveOperationsMonths(input.contracts, input.targets, months) : null;
    const planActual = resolvedMonths ? sumPlanValues([...resolvedMonths.values()].map(row => row.contract)) : null;

    const leads = input.leads.filter(l => !l.deleted_at);
    const active = leads.filter(l => ACTIVE_STATUSES.some(status => status === l.status));
    const newLeads = leads.filter(l => within(ubDateStr(new Date(l.created_at))));
    const bySource = new Map<string, number>();
    for (const lead of newLeads) bySource.set(lead.source || 'other', (bySource.get(lead.source || 'other') || 0) + 1);
    // Ангиллаар: тохиргооны эрэмбээр, дараа нь «Ангилалгүй». Тоо 0 ангиллыг харуулахгүй.
    const categories = input.categories ?? [];
    const byCategory = categories.length ? [
        ...categories.map(category => ({ categoryId: category.id as string | null, name: categoryOptionLabel(category), count: newLeads.filter(lead => lead.category_id === category.id).length })),
        { categoryId: null, name: UNCATEGORIZED_LABEL, count: newLeads.filter(lead => !lead.category_id || !categories.some(category => category.id === lead.category_id)).length },
    ].filter(row => row.count > 0) : [];
    const leadQueues = active.map(lead => getLeadWorkQueues(lead, new Date(now)));
    const leadHealth = {
        active: active.length,
        ownerless: leadQueues.filter(queues => queues.includes('unassigned')).length,
        awaitingContact: leadQueues.filter(queues => queues.includes('uncontacted')).length,
        noNextStep: leadQueues.filter(queues => queues.includes('no_followup')).length,
        overdue: leadQueues.filter(queues => queues.includes('overdue')).length,
    };

    // Cash is dated ledger activity only. Contract snapshots and barter are never cash inflow.
    const cash = input.transactions === null ? null : summarizeCashTransactions(input.transactions, range, input.receiptClassificationAvailable !== false);

    return {
        range, generatedAt: now,
        contracts: { count: periodContracts.length, value: contractValue, missingAmounts: missingContractAmounts, undatedCount: contracts.filter(c => !c.contract_date).length,
            byProduct: [...products.values()].sort((a, b) => b.count - a.count || a.productType.localeCompare(b.productType)) },
        meetings,
        target: { amount: targetAmount, completeMonths: !!months, configuredMonths: targetValues?.filter(t => t !== null).length ?? 0, expectedMonths: months?.length ?? 0,
            // Огноогүй (эсвэл дүн дутуу) гэрээтэй хүрээ байвал хувь «N%+» (доод хязгаар); гүйцэтгэл тодорхойгүй бол null.
            attainmentPct: targetAmount && planActual && planActual.value !== null ? Math.round(planActual.value / targetAmount * 100) : null,
            attainmentPartial: !!planActual?.lowerBound,
            actual: planActual,
            planContracts: { count: planCount, value: planValue, outsideCount: periodContracts.length - planCount } },
        cash,
        // Касс, харилцахын тайлан: төсөлд файл орсон бол орсон мөнгөний эх (дэвтрийн гүйлгээ тусдаа хэвээр).
        cashReport: input.cashReport ? (() => {
            const report = input.cashReport;
            const value = cashReportValue(report);
            const linked = report.rows.filter(row => row.contractId);
            const sum = (rows: typeof report.rows) => rows.reduce((total, row) => total + Math.round(row.amount * 100), 0) / 100;
            return {
                value: value.value, lowerBound: value.lowerBound, rowCount: report.rows.length,
                contractAmount: sum(linked), unassigned: sum(report.rows.filter(row => !row.contractId)),
                coveredFrom: report.coveredFrom, coveredTo: report.coveredTo, basis: cashReportBasis(report),
            };
        })() : null,
        // Stored contract/import snapshot. New ledger receipts do not update this field.
        advanceSnapshot: { amount: snapshots.some(n => n !== null) ? snapshots.reduce<number>((sum, n) => sum + (n ?? 0), 0) : null,
            recordedContracts: snapshots.filter(n => n !== null).length, totalContracts: contracts.length },
        leads: { newCount: newLeads.length, bySource: [...bySource].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count), byCategory, health: leadHealth },
    };
}

export type OperationsReport = ReturnType<typeof buildOperationsReport> & { shopName: string; monthlyPerformance?: MonthlyPerformance | null };

export function formatOperationsReportText(report: OperationsReport): string {
    const { range, contracts, target, cash, advanceSnapshot: advance, leads, meetings } = report;
    return [
        `${report.shopName} · Үйл ажиллагааны тайлан`,
        `Хугацаа: ${range.from} – ${range.to} (Улаанбаатар)`,
        `Гаргасан: ${ubDateStr(new Date(report.generatedAt))}`,
        `Гэрээ: ${periodContractCount(contracts.count, contracts.undatedCount)} · бүртгэлтэй дүн ${periodContractAmount(contracts.value, contracts.count, contracts.undatedCount, formatMNT)}`,
        `Дүн дутуу гэрээ: ${contracts.missingAmounts} · огноогүй гэрээ (хугацаанд ороогүй): ${contracts.undatedCount}`,
        ...(contracts.undatedCount ? [undatedContractsHint(contracts.undatedCount)] : []),
        ...(contracts.byProduct || []).map(product => `  ${product.label}: ${product.count} гэрээ · бүртгэлтэй дүн ${formatMNT(product.value)}${product.missingAmounts ? ` · дүн дутуу ${product.missingAmounts}` : ''}`),
        ...(meetings ? [
            `Болсон уулзалтын бүртгэл: ${meetings.completed} · шинэ харилцагч ${meetings.classificationAvailable ? meetings.newCustomer : '—'} · давтан ${meetings.classificationAvailable ? meetings.repeatCustomer : '—'} · захиалагч ${meetings.classificationAvailable ? meetings.existingBuyer : '—'} · төрөл тодорхойгүй ${meetings.unclassified}`,
            `Тайлант хугацааны товлосон уулзалт: хүлээгдэж буй ${meetings.scheduled} · цуцалсан ${meetings.cancelled} · ирээгүй ${meetings.noShow} · төлөв тодорхойгүй ${meetings.unknownStatus}`,
            meetings.basis,
            ...(!meetings.classificationAvailable ? ['Уулзалтын төрлийн ангилал системд хараахан нэвтрээгүй. Болсон уулзалтыг төрөл тодорхойгүйгээр харуулав.'] : []),
        ] : ['Уулзалтын мэдээлэл энэ тайланд байхгүй.']),
        target.amount !== null ? `Гэрээний зорилт: ${formatMNT(target.amount)} · биелэлт ${target.attainmentPct === null ? 'тооцох боломжгүй' : `${target.attainmentPct}%${target.attainmentPartial ? '+' : ''}`}${target.planContracts?.outsideCount ? ` (төлөвлөгөөнд хамаарахгүй ${target.planContracts.outsideCount} гэрээг хассан)` : ''}` : 'Гэрээний зорилт: сонгосон хугацаанд бүрэн тохируулаагүй эсвэл бүтэн сар сонгоогүй',
        ...(report.monthlyPerformance ? [
            'Сарын төлөвлөгөө ба гараар оруулсан гүйцэтгэл (системийн бүртгэлтэй нэмж нийлүүлэхгүй):',
            ...(!report.monthlyPerformance.completeMonths ? ['Сарын мэдээллийг харьцуулахдаа бүтэн сар сонгоно уу.'] : []),
            ...report.monthlyPerformance.months.map(row => {
                const value = (field: MonthlySalesField) => row[field] === null ? 'Оруулаагүй' : isMonthlySalesCount(field) ? `${row[field]} гэрээ` : formatMNT(row[field]);
                return `${row.year}-${String(row.month).padStart(2, '0')}: ${MONTHLY_SALES_METRICS
                    .filter(metric => report.monthlyPerformance!.cashflowVisible || metric.key !== 'cashflow')
                    .map(metric => {
                        const pct = monthlySalesAttainment(row[metric.actual], row[metric.plan]);
                        return `${MONTHLY_SALES_LABELS[metric.plan]} ${value(metric.plan)} · ${MONTHLY_SALES_LABELS[metric.actual]} ${value(metric.actual)}${pct === null ? '' : ` (${pct}%)`}`;
                    }).join(' · ')}`;
            }),
        ] : []),
        ...(report.cashReport ? [
            `Орсон мөнгө (касс, харилцахын тайлан): ${report.cashReport.value === null ? '—' : `${formatMNT(report.cashReport.value)}${report.cashReport.lowerBound ? '+' : ''}`} · ${report.cashReport.rowCount} орлого${report.cashReport.coveredFrom && report.cashReport.coveredTo ? ` · ${cashRangeText({ from: report.cashReport.coveredFrom, to: report.cashReport.coveredTo })}` : ''}`,
            report.cashReport.basis,
        ] : []),
        ...(cash ? [
            `Мөнгөөр орсон бүртгэл: ${cash.receiptCount} гүйлгээ · ${formatMNT(cash.receipts)}`,
            `Үүнээс гэрээтэй холбоотой: ${formatMNT(cash.contractReceipts)}`,
            cash.receiptClassificationAvailable
                ? `Үүнээс урьдчилгаа гэж ангилсан мөнгөн орлого: ${formatMNT(cash.advanceReceipts)} (${cash.advanceReceiptCount} гүйлгээ); ангилаагүй мөнгөн орлого: ${formatMNT(cash.unclassifiedCashReceipts)} (${cash.unclassifiedCashReceiptCount} гүйлгээ)`
                : 'Хугацааны урьдчилгаа мөнгө: орлогын ангилал системд хараахан нэвтрээгүй тул тооцоогүй',
            `Мөнгөөр гарсан бүртгэл: ${cash.disbursementCount} гүйлгээ · ${formatMNT(cash.disbursements)}`,
            `Бүртгэсэн цэвэр мөнгөн урсгал: ${formatMNT(cash.net)}`,
            `Бартер орлого (мөнгөн урсгалд ороогүй): ${formatMNT(cash.barterReceipts)}`,
            `Төлбөрийн хэлбэр тодорхойгүй: ${cash.unclassifiedCount} гүйлгээ; орлого ${formatMNT(cash.unclassifiedReceipts)} (мөнгөн урсгалд ороогүй)`,
            'Эх үүсвэр: системд огноогоор бүртгэсэн гүйлгээ. Банкны хуулгатай тулгаагүй; бүртгээгүй төлбөр орохгүй. Ангилаагүй орлогыг урьдчилгаа гэж таамаглаагүй.',
        ] : ['Мөнгөн урсгал: санхүүгийн эрх шаардлагатай']),
        `Гэрээнд хадгалсан урьдчилгаа мөнгө: ${advance.amount === null ? 'бүртгэлгүй' : formatMNT(advance.amount)} (${advance.recordedContracts}/${advance.totalContracts} гэрээнд дүн бүртгэлтэй). Энэ нь сонгосон хугацааны орлого биш. Импорт/өмнөх бүртгэлийн энэ дүнг шинэ гүйлгээ автоматаар өөрчлөхгүй; хугацааны урьдчилгаатай нэмж нийлбэрлэхгүй.`,
        `Шинэ лид: ${leads.newCount}`,
        ...leads.bySource.map(r => `  ${sourceLabel(r.source)}: ${r.count}`),
        ...(leads.byCategory?.length ? [`Ангиллаар: ${leads.byCategory.map(r => `${r.name} ${r.count}`).join(' · ')}`] : []),
        `Одоогийн идэвхтэй лид: ${leads.health.active}; эзэнгүй ${leads.health.ownerless}; анхны холбоо бүртгээгүй ${leads.health.awaitingContact}; дараагийн алхамгүй ${leads.health.noNextStep}; холбоо барих эсвэл уулзалтын хугацаа хэтэрсэн ${leads.health.overdue}. Ангиллууд давхцаж болно.`,
    ].join('\n');
}
