import { describe, expect, it } from 'vitest';
import { emptyMonthlySales, type MonthlySalesMonth } from '../monthly';
import { buildPlanPerformance, cashReportScopes, monthDayRange, type PlanContract, type PlanPerformanceInput } from '../plan-performance';
import type { CashReportFile, CashReportRow } from '@/lib/finance/cash-report';

/**
 * Эзэмшигчийн шийдвэр 2026-12-15: төсөлд «Касс, харилцахын тайлан» орсон бол мөнгөн урсгалын гүйцэтгэл зөвхөн тэр
 * тайлангаас — тухайн сард «Огноо»-гоор орсон бүх орлого, блок нь тулгасан гэрээнээс; HUB, дэвтэр рүү буцахгүй.
 */
const KIND = {
    b1: { product_type: 'residential', block_name: 'Б1' },
    b2: { product_type: 'residential', block_name: 'Б2' },
    parking: { product_type: 'parking', block_name: 'Б1' },
    storage: { product_type: 'industry', block_name: 'Б1' },
} as const;
const contract = (id: string, kind: keyof typeof KIND, over: Partial<PlanContract> = {}): PlanContract => ({
    id, contract_date: '2025-06-10', contract_status: 'active', ...KIND[kind], unit_label: `${KIND[kind].block_name}-${id}`,
    total_price: 500_000_000, prepayment_due: 150_000_000, paid_amount: null, ...over,
});
const CONTRACTS = [contract('b1-old', 'b1'), contract('b2-new', 'b2', { contract_date: '2026-12-03' }), contract('p-1', 'parking'), contract('s-1', 'storage')];

const line = (date: string, amount: number, contractId: string | null): CashReportRow => ({
    row: 2, date, customer: null, registration: null, description: null, amount, contractId, match: contractId ? 'number' : null,
});
const FILE: CashReportFile = {
    id: 'f1', sequence: 1, periodFrom: '2026-12-01', periodTo: '2026-12-14', fileName: '2026.12.01-2026.12.14_1.xlsx', createdAt: '2026-12-15T02:00:00Z',
    createdByName: null, rowCount: 6, total: 0, rows: [
        line('2026-12-01', 17_000_000, 'b1-old'), // хуучин гэрээний хуваарьт төлбөр — энэ сарын орлого
        line('2026-12-04', 160_000_000, 'b2-new'),
        line('2026-12-07', 32_250_000, 'p-1'),
        line('2026-12-08', 4_000_000, 's-1'), // төлөвлөгөөнд хамаарахгүй (агуулах)
        line('2026-12-11', 5_513_000, null), // гэрээгүй — нийтэд орно
        line('2026-12-12', 1_000_000, 'deleted'), // устгасан / бартер — гэрээгүйтэй адил
    ],
};

const months = (over: (row: MonthlySalesMonth) => Partial<MonthlySalesMonth> = () => ({})): MonthlySalesMonth[] => emptyMonthlySales().map(row => ({
    ...row, revision: 1, cashflow_target_amount: 400_000_000,
    block_amounts: {
        b1: { cashflow_target_amount: 100_000_000 }, b2: { cashflow_target_amount: 200_000_000 }, parking: { cashflow_target_amount: 100_000_000 },
    },
    ...over(row),
}));
const input = (over: Partial<PlanPerformanceInput> = {}): PlanPerformanceInput => ({
    year: 2026, now: new Date('2026-12-14T04:00:00Z'), months: months(), planYears: [2026], contracts: CONTRACTS,
    receipts: [{ month: '2026-12', contractId: 'b1-old', amount: 999_000_000 }],
    ledgerSince: '2026-01-01', latestImportDate: null, hubPaid: { asOf: '2026-12-10', paid: new Map([['b2-new', 777_000_000]]) },
    cashReport: { files: [FILE] }, ...over,
});

describe('cashReportScopes', () => {
    const scopeOf = new Map<string, 'b1' | 'b2' | 'parking' | 'residential_other' | null>([['b1-old', 'b1'], ['b2-new', 'b2'], ['p-1', 'parking'], ['s-1', null]]);

    it('блок, гадуурх, гэрээгүй / тулгагдаагүй орлогыг ялгана', () => {
        const { value } = cashReportScopes([FILE], monthDayRange('2026-12'), '2026-12-14', scopeOf);
        expect(value('b1')).toEqual({ value: 17_000_000, lowerBound: false });
        expect(value('parking')).toEqual({ value: 32_250_000, lowerBound: false });
        expect(value('outside')).toEqual({ value: 4_000_000, lowerBound: false });
        expect(value('unassigned')).toEqual({ value: 6_513_000, lowerBound: false });
        expect(value('residential_other')).toEqual({ value: 0, lowerBound: false });
    });

    it('хамраагүй өдөр → доод хязгаар (0 бол «—»); огт хамраагүй сар → «—»', () => {
        const december = cashReportScopes([FILE], monthDayRange('2026-12'), '2026-12-15', scopeOf);
        expect(december.value('b1')).toEqual({ value: 17_000_000, lowerBound: true });
        expect(december.value('residential_other')).toEqual({ value: null, lowerBound: true });
        expect(cashReportScopes([FILE], monthDayRange('2026-11'), '2026-12-15', scopeOf).value('b1')).toEqual({ value: null, lowerBound: false });
    });

    it('сарын өдрийн хүрээ (өндөр жил)', () => {
        expect(monthDayRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
        expect(monthDayRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    });
});

describe('Төлөвлөгөөний биелэлт — касс, харилцахын тайлан', () => {
    it('сарын блок, нийт мөнгөн урсгал тайлангаас (HUB, дэвтэр биш); гэрээгүй орлого нийтэд', () => {
        const report = buildPlanPerformance(input());
        const december = report.months[11];
        expect(december.blocks.b1.metrics.cashflow).toMatchObject({ actual: 17_000_000, lowerBound: false, source: 'auto', pct: 17 });
        expect(december.blocks.b2.metrics.cashflow).toMatchObject({ actual: 160_000_000, lowerBound: false });
        expect(december.blocks.parking.metrics.cashflow).toMatchObject({ actual: 32_250_000, lowerBound: false });
        expect(december.total.metrics.cashflow).toMatchObject({ actual: 215_763_000, lowerBound: false, source: 'auto' });
        expect(december.outside.cash).toBe(4_000_000);
        // Файл хамраагүй сар «—», 0₮ биш; хуучин эх рүү буцахгүй.
        expect(report.months[10].total.metrics.cashflow).toMatchObject({ actual: null });
        expect(report.cash).toMatchObject({
            source: 'cash_report', availability: 'partial', hubPaidAsOf: null,
            report: { coveredFrom: '2026-12-01', coveredTo: '2026-12-14', unassigned: 6_513_000, unassignedRows: 2 },
        });
        expect(report.cash?.report?.gaps.at(-1)).toEqual({ from: '2026-01-01', to: '2026-11-30' });
        // HUB-ийн гэрээ тус бүрийн төлсөн дүн (сарын гэрээний «Урьдчилгаа» багана) хэвээр.
        expect(report.contractPaid).toMatchObject({ asOf: '2026-12-10', byContract: { 'b2-new': 777_000_000 } });
    });

    it('Мягмар гарсан файл: тайлант өдөр (12.15) хамраагүй бол доод хязгаар', () => {
        const december = buildPlanPerformance(input({ now: new Date('2026-12-15T04:00:00Z') })).months[11];
        expect(december.blocks.b1.metrics.cashflow).toMatchObject({ actual: 17_000_000, lowerBound: true });
        expect(december.total.metrics.cashflow).toMatchObject({ actual: 215_763_000, lowerBound: true });
    });

    it('гараар оруулсан блокийн нүд давамгайлна', () => {
        const report = buildPlanPerformance(input({
            months: months(row => (row.month === 12 ? {
                block_amounts: {
                    b1: { cashflow_target_amount: 100_000_000, manual_cashflow_actual_amount: 20_000_000 },
                    b2: { cashflow_target_amount: 200_000_000 }, parking: { cashflow_target_amount: 100_000_000 },
                },
            } : {})),
        }));
        expect(report.months[11].blocks.b1.metrics.cashflow).toMatchObject({ actual: 20_000_000, source: 'manual' });
        expect(report.months[11].blocks.b2.metrics.cashflow).toMatchObject({ actual: 160_000_000, source: 'auto' });
    });

    it('санхүүгийн эрхгүй (receipts = null) бол мөнгөн урсгал харагдахгүй', () => {
        const report = buildPlanPerformance(input({ receipts: null }));
        expect(report.cash).toBeNull();
        expect(report.months[11].total.metrics.cashflow).toBeUndefined();
    });

    it('файлгүй төсөл (cashReport = null) өмнөх шигээ HUB-аар', () => {
        expect(buildPlanPerformance(input({ cashReport: null })).cash).toMatchObject({ source: 'hub_paid', hubPaidAsOf: '2026-12-10' });
    });
});
