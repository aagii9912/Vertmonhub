import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadContractBalance, loadContractBalances } from '../balance-load';

type Row = Record<string, unknown>;
/** select/eq/is/lte/gte/order/limit/range-тэй жижиг DB: хүснэгт бүрийн мөрийг шүүж буцаана. */
function fakeDb(tables: Record<string, Row[]>, missing: string[] = []) {
    const reads: string[] = [];
    const db = { from(table: string) {
        reads.push(table);
        const filters: Array<(row: Row) => boolean> = [];
        const result = () => missing.includes(table)
            ? { data: null, error: { code: '42P01', message: `relation "${table}" does not exist` } }
            : { data: (tables[table] ?? []).filter(row => filters.every(test => test(row))), error: null };
        const query: Record<string, unknown> = {
            select: () => query, order: () => query, limit: () => query, range: () => query,
            eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query; },
            is: (key: string, value: null) => { filters.push(row => (row[key] ?? null) === value); return query; },
            lte: (key: string, value: string) => { filters.push(row => String(row[key]) <= value); return query; },
            gte: (key: string, value: string) => { filters.push(row => String(row[key]) >= value); return query; },
            maybeSingle: async () => ({ data: result().data?.[0] ?? null, error: null }),
            then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
        };
        return query;
    } } as unknown as SupabaseClient;
    return { db, reads };
}
const contract = (id: string, unit: string, extra: Row = {}): Row => ({ id, shop_id: 's', deleted_at: null, product_type: 'residential', unit_label: unit,
    contract_status: 'active', contract_date: '2026-11-01', order_date: '2026-11-01', total_price: '300000000', ...extra });
const hubRow = (unit: string, paidTotal: number | null, barterTotal?: number): Row =>
    ({ row: 2, productType: 'residential', unitLabel: unit, orderDate: '2026-11-01', status: 'active', paidTotal, ...(barterTotal === undefined ? {} : { barterTotal }) });
const tables = (): Record<string, Row[]> => ({
    property_contracts: [contract('c1', 'Б1-1'), contract('c2', 'Б1-2'), contract('c3', 'Б1-3', { contract_status: 'cancelled' }), contract('o1', 'Б1-1', { shop_id: 'other' })],
    contract_list_imports: [
        { shop_id: 's', report_date: '2026-12-01', created_at: '', rows: [hubRow('Б1-1', 100_000_000, 20_000_000), hubRow('Б1-2', 50_000_000), hubRow('Б1-3', 9)] },
        // Хэсэгчилсэн шинэ файл — зөвхөн Б1-2.
        { shop_id: 's', report_date: '2026-12-08', created_at: '', rows: [hubRow('Б1-2', 60_000_000)] },
    ],
    cash_receipt_reports: [{
        id: 'f1', shop_id: 's', deleted_at: null, sequence: 1, period_from: '2026-12-01', period_to: '2026-12-14', file_name: null, created_at: '',
        created_by_name: null, row_count: 3, total_amount: 30_000_000, rows: [
            { row: 2, date: '2026-12-05', amount: 10_000_000, contractId: 'c1', match: 'number' },
            { row: 3, date: '2026-12-06', amount: 10_000_000, contractId: 'c2', match: 'number' }, // c2-ийн D = 12.08 → ERP-д орсон
            { row: 4, date: '2026-12-09', amount: 10_000_000, contractId: 'c2', match: 'registration' },
        ],
    }],
});

describe('loadContractBalances', () => {
    afterEach(() => { vi.useRealTimers(); delete process.env.TZ; });

    it('pairs each contract with its newest HUB file and subtracts the cash report after that date', async () => {
        const { db } = fakeDb(tables());
        const rows = tables().property_contracts.filter(row => row.shop_id === 's');
        const balances = await loadContractBalances(db, 's', rows as never, { withCash: true, today: '2026-12-15' });
        expect(balances.get('c1')).toMatchObject({ paidAsOf: '2026-12-01', remaining: 170_000_000, asOf: '2026-12-14', receiptsState: 'included' });
        expect(balances.get('c2')).toMatchObject({ paidAsOf: '2026-12-08', remaining: 230_000_000, receipts: { count: 1, amount: 10_000_000 } });
        expect(balances.has('c3')).toBe(false);
    });

    it('does not read the cash report without finance access, and treats a missing cash table as no report', async () => {
        const hidden = fakeDb(tables());
        const rows = tables().property_contracts.filter(row => row.shop_id === 's') as never;
        const balances = await loadContractBalances(hidden.db, 's', rows, { withCash: false, today: '2026-12-15' });
        expect(hidden.reads).not.toContain('cash_receipt_reports');
        expect(balances.get('c1')).toMatchObject({ remaining: 180_000_000, receiptsState: 'hidden', asOf: '2026-12-01' });
        const missing = fakeDb(tables(), ['cash_receipt_reports']);
        expect((await loadContractBalances(missing.db, 's', rows, { withCash: true, today: '2026-12-15' })).get('c1'))
            .toMatchObject({ remaining: 180_000_000, receiptsState: 'none' });
    });

    it('loads one contract with the whole project for pairing; today is the Ulaanbaatar day on a UTC server', async () => {
        process.env.TZ = 'UTC';
        vi.useFakeTimers({ toFake: ['Date'] });
        // УБ 2026-12-10 01:30 = UTC 12-09 17:30: 12.09-ний орлого «өнөөдрөөс» өмнө тул тоологдоно.
        vi.setSystemTime(new Date('2026-12-09T17:30:00Z'));
        const { db } = fakeDb(tables());
        expect(await loadContractBalance(db, 's', 'c2', { withCash: true })).toMatchObject({ remaining: 230_000_000, asOf: '2026-12-10' });
        expect(await loadContractBalance(db, 's', 'c3', { withCash: true })).toBeNull();
    });
});
