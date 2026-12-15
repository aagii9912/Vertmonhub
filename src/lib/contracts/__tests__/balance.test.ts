import { describe, expect, it } from 'vitest';
import { contractBalance, contractBalances, hasBalance, sumBalances, type HubPaidPoint } from '../balance';
import { effectiveCashReport, type CashReportFile, type CashReportRow } from '@/lib/finance/cash-report';

const receipt = (date: string, amount: number, contractId: string | null, row = 2): CashReportRow =>
    ({ row, date, customer: null, registration: null, description: null, amount, contractId, match: contractId ? 'number' : null });
const file = (id: string, sequence: number, periodFrom: string, periodTo: string, rows: CashReportRow[]): CashReportFile =>
    ({ id, sequence, periodFrom, periodTo, fileName: null, createdAt: '', createdByName: null, rowCount: rows.length, total: rows.reduce((s, r) => s + r.amount, 0), rows });
const hub = (asOf: string, cash: number | null, barter: number | null = null): HubPaidPoint => ({ asOf, cash, barter });
const TODAY = '2026-12-15';

describe('contractBalance', () => {
    it('without a cash report the balance is total − ERP cash − barter as of the HUB file date', () => {
        const balance = contractBalance({ contractId: 'c1', total: 300_000_000, hub: hub('2026-12-01', 120_000_000, 30_000_000), cash: null, today: TODAY });
        expect(balance).toMatchObject({ remaining: 150_000_000, asOf: '2026-12-01', paidAsOf: '2026-12-01', receiptsState: 'none', upperBound: false, missing: null });
    });

    it('subtracts only receipts matched to this contract strictly after the HUB date, as of the last covered day', () => {
        const report = effectiveCashReport([file('f1', 1, '2026-12-01', '2026-12-14', [
            receipt('2026-12-01', 5_000_000, 'c1'),      // HUB-ийн өдөр — ERP-ийн дүнд орсон гэж үзнэ
            receipt('2026-12-03', 10_000_000, 'c1', 3),
            receipt('2026-12-10', 2_500_000.5, 'c1', 4),
            receipt('2026-12-05', 7_000_000, 'c2', 5),   // өөр гэрээ
            receipt('2026-12-06', 9_000_000, null, 6),   // «Гэрээгүй» — хэнийг ч бууруулахгүй
        ])], { from: '2026-12-02', to: TODAY }, TODAY);
        const balance = contractBalance({ contractId: 'c1', total: 300_000_000, hub: hub('2026-12-01', 120_000_000, 30_000_000), cash: report, today: TODAY });
        expect(balance.receipts).toEqual({ amount: 12_500_000.5, count: 2, from: '2026-12-02', to: '2026-12-14', gaps: [] });
        expect(balance).toMatchObject({ remaining: 137_499_999.5, asOf: '2026-12-14', receiptsState: 'included', upperBound: false });
    });

    it('days between the HUB date and the first cash file make it an upper bound', () => {
        const report = effectiveCashReport([file('f1', 1, '2026-12-01', '2026-12-14', [receipt('2026-12-03', 10, 'c1')])], { from: '2026-11-14', to: TODAY }, TODAY);
        const balance = contractBalance({ contractId: 'c1', total: 100, hub: hub('2026-11-13', 50), cash: report, today: TODAY });
        expect(balance).toMatchObject({ remaining: 40, upperBound: true, asOf: '2026-12-14' });
        expect(balance.receipts?.gaps).toEqual([{ from: '2026-11-14', to: '2026-11-30' }]);
    });

    it('a cash report that covers nothing after the HUB date leaves the HUB balance', () => {
        const report = effectiveCashReport([file('f1', 1, '2026-12-01', '2026-12-14', [])], { from: '2026-12-15', to: TODAY }, TODAY);
        expect(contractBalance({ contractId: 'c1', total: 100, hub: hub('2026-12-14', 30), cash: report, today: TODAY }))
            .toMatchObject({ remaining: 70, asOf: '2026-12-14', receiptsState: 'none', receipts: null });
    });

    it('hides the cash report without finance access, and is unknown — never 0 — without a paid amount or a total', () => {
        expect(contractBalance({ contractId: 'c1', total: 100, hub: hub('2026-12-01', 30), cash: 'hidden', today: TODAY }))
            .toMatchObject({ remaining: 70, receiptsState: 'hidden', receipts: null, asOf: '2026-12-01' });
        expect(contractBalance({ contractId: 'c1', total: 100, hub: null, cash: null, today: TODAY })).toMatchObject({ remaining: null, missing: 'paid' });
        expect(contractBalance({ contractId: 'c1', total: 100, hub: hub('2026-12-01', null, 5), cash: null, today: TODAY })).toMatchObject({ remaining: null, missing: 'paid' });
        expect(contractBalance({ contractId: 'c1', total: null, hub: hub('2026-12-01', 30), cash: null, today: TODAY }))
            .toMatchObject({ remaining: null, missing: 'total', paidCash: 30 });
    });

    it('shows an overpayment as a negative balance', () => {
        expect(contractBalance({ contractId: 'c1', total: 100, hub: hub('2026-12-01', 90, 20), cash: null, today: TODAY }).remaining).toBe(-10);
    });
});

describe('contractBalances', () => {
    it('reads each contract after its own HUB date, never adds overlapping files, and skips contracts that are not live', () => {
        const files = [
            file('old', 1, '2026-12-01', '2026-12-07', [receipt('2026-12-03', 100, 'a'), receipt('2026-12-05', 999, 'b')]),
            // Давхцсан шинэ файл 12.01–12.14-ийг бүхэлд нь орлоно: 12.05-ны 999 хуучин файлд л байсан — тоологдохгүй.
            file('new', 2, '2026-12-01', '2026-12-14', [receipt('2026-12-03', 100, 'a'), receipt('2026-12-10', 40, 'b'), receipt('2026-12-02', 7, 'a')]),
        ];
        const balances = contractBalances({
            contracts: [{ id: 'a', total: 1_000, live: true }, { id: 'b', total: 500, live: true }, { id: 'x', total: 10, live: false }],
            hub: new Map([['a', hub('2026-12-02', 200)], ['b', hub('2026-11-30', 100)], ['x', hub('2026-12-01', 0)]]),
            cashFiles: files,
            today: TODAY,
        });
        expect(balances.get('a')).toMatchObject({ remaining: 700, receipts: { amount: 100, count: 1, from: '2026-12-03' } });
        expect(balances.get('b')).toMatchObject({ remaining: 360, upperBound: false, asOf: '2026-12-14' });
        expect(balances.has('x')).toBe(false);
    });

    it('marks every balance hidden without finance access', () => {
        const balances = contractBalances({ contracts: [{ id: 'a', total: 10, live: true }], hub: new Map([['a', hub('2026-12-01', 4)]]), cashFiles: 'hidden', today: TODAY });
        expect(balances.get('a')).toMatchObject({ remaining: 6, receiptsState: 'hidden' });
    });

    it('cancelled and moved contracts have no balance', () => {
        expect([null, 'active', 'closed', 'cancelled', 'transferred'].map(hasBalance)).toEqual([true, true, true, false, false]);
    });
});

describe('sumBalances', () => {
    it('adds known balances, counts unknown ones and keeps the date span and upper-bound flag', () => {
        const a = contractBalance({ contractId: 'a', total: 100, hub: hub('2026-12-01', 40), cash: null, today: TODAY });
        const b = contractBalance({ contractId: 'b', total: 50, hub: hub('2026-12-08', 60), cash: null, today: TODAY });
        const c = contractBalance({ contractId: 'c', total: 50, hub: null, cash: null, today: TODAY });
        expect(sumBalances([a, b, c, null])).toEqual({ remaining: 50, known: 2, unknown: 1, upperBound: false, asOfFrom: '2026-12-01', asOfTo: '2026-12-08' });
        expect(sumBalances([c])).toMatchObject({ known: 0, unknown: 1, asOfFrom: null });
        expect(sumBalances([null, undefined])).toBeNull();
    });
});
