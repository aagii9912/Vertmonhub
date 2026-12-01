import { describe, expect, it } from 'vitest';
import { latestHubRowsByContract, type HubPaidContract } from '../list-import';

const row = (unit: string, orderDate: string, paidTotal: number | null, extra: Record<string, unknown> = {}) =>
    ({ row: 2, productType: 'residential', unitLabel: unit, orderDate, status: 'active', paidTotal, ...extra });
const contract = (id: string, unit: string, date: string, status = 'active'): HubPaidContract =>
    ({ id, product_type: 'residential', unit_label: unit, contract_status: status, contract_date: date, order_date: date });
const paid = (r: { paidTotal: number | null }) => r.paidTotal !== null;

describe('latestHubRowsByContract', () => {
    // Elysium 2026-11: 11/13-ны бүтэн файл, дараа нь 11/24-ний зөвхөн шинэ 3 гэрээтэй файл.
    const contracts = [contract('c70', 'Б1-70', '2026-11-03'), contract('c149', 'Б2-149', '2026-11-05'), contract('c104', 'Б1-104', '2026-11-17')];
    const full = { asOf: '2026-11-13', rows: [row('Б1-70', '2026-11-03', 157_963_000, { barterTotal: 105_000_000 }), row('Б2-149', '2026-11-05', 0)] };
    const partial = { asOf: '2026-11-24', rows: [row('Б1-104', '2026-11-17', 0)] };

    it('keeps the earlier full file for contracts a later partial file does not mention', () => {
        const latest = latestHubRowsByContract([full, partial], contracts, paid)!;
        expect(latest).toMatchObject({ asOf: '2026-11-24', oldest: '2026-11-13' });
        expect(Object.fromEntries([...latest.byContract].map(([id, r]) => [id, r.paidTotal]))).toEqual({ c70: 157_963_000, c149: 0, c104: 0 });
        expect(latest.byContract.get('c70')?.barterTotal).toBe(105_000_000);
    });
    it('the newest file that mentions a unit wins, and a file without amounts says nothing', () => {
        const newer = { asOf: '2026-11-30', rows: [row('Б1-70', '2026-11-03', 262_963_000)] };
        const blank = { asOf: '2026-12-01', rows: [row('Б1-70', '2026-11-03', null), row('Б2-149', '2026-11-05', null)] };
        const latest = latestHubRowsByContract([full, blank, newer, partial], contracts, paid)!;
        expect(latest.asOf).toBe('2026-11-30');
        expect(latest.byContract.get('c70')?.paidTotal).toBe(262_963_000);
        expect(latest.byContract.get('c149')?.paidTotal).toBe(0);
    });
    it('a unit cancelled in a newer file does not fall back to the older live amount', () => {
        const cancelled = { asOf: '2026-11-24', rows: [row('Б1-70', '2026-11-03', 0, { status: 'cancelled' }), row('Б1-104', '2026-11-17', 5)] };
        const latest = latestHubRowsByContract([full, cancelled], contracts, paid)!;
        expect(latest.byContract.has('c70')).toBe(false);
        expect(latest.byContract.get('c149')?.paidTotal).toBe(0);
    });
    it('is null when no file carries amounts', () => {
        expect(latestHubRowsByContract([{ asOf: '2026-11-13', rows: [row('Б1-70', '2026-11-03', null)] }], contracts, paid)).toBeNull();
    });
});
