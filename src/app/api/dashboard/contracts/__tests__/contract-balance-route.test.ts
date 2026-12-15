// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { MemoryDb } from '@/test/memory-db';

const state = vi.hoisted(() => ({ db: null as unknown as MemoryDb, modules: ['contracts'] as string[] }));

vi.mock('@/lib/auth/require-permission', () => ({
    requireModule: async () => null, requireModuleWrite: async () => null, requireModuleDelete: async () => null, requireAnyModule: async () => null,
    resolvePermissions: async () => ({ role: 'manager', permissions: { modules: state.modules } }),
}));
vi.mock('@/lib/auth/supabase-auth', () => ({ getUserShop: async () => ({ id: 'shop-1' }), getUserId: async () => 'user-1' }));
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: () => state.db }));
vi.mock('@/lib/utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { createMemoryDb } from '@/test/memory-db';
import { GET } from '../[id]/balance/route';

const get = (id: string) => GET(new NextRequest(`http://localhost/api/dashboard/contracts/${id}/balance`), { params: Promise.resolve({ id }) });
const contract = (id: string, unit: string, extra: Record<string, unknown> = {}) => ({
    id, shop_id: 'shop-1', deleted_at: null, product_type: 'residential', unit_label: unit, contract_status: 'active',
    contract_date: '2026-11-01', order_date: '2026-11-01', total_price: 1_000, ...extra,
});

beforeEach(() => {
    state.modules = ['contracts'];
    state.db = createMemoryDb({
        property_contracts: [contract('c1', 'Б1-1'), contract('c2', 'Б1-2', { contract_status: 'cancelled' }), contract('x', 'Б1-1', { shop_id: 'shop-2' })],
        contract_list_imports: [{ shop_id: 'shop-1', report_date: '2026-12-01', created_at: '2026-12-01T01:00:00Z', rows: [
            { row: 2, productType: 'residential', unitLabel: 'Б1-1', orderDate: '2026-11-01', status: 'active', paidTotal: 400, barterTotal: 100 },
        ] }],
        cash_receipt_reports: [{
            id: 'f1', shop_id: 'shop-1', deleted_at: null, sequence: 1, period_from: '2026-12-01', period_to: '2026-12-14', file_name: null,
            created_at: '2026-12-15T01:00:00Z', created_by_name: null, row_count: 1, total_amount: 50,
            rows: [{ row: 2, date: '2026-12-04', amount: 50, contractId: 'c1', match: 'number' }],
        }],
    });
});

describe('GET /api/dashboard/contracts/[id]/balance', () => {
    it('gives finance users the cash report after the HUB date, others the HUB balance, and writes nothing', async () => {
        state.modules = ['contracts', 'finance'];
        expect(await (await get('c1')).json()).toMatchObject({ finance: true, balance: { remaining: 450, receiptsState: 'included' } });
        state.modules = ['contracts'];
        expect(await (await get('c1')).json()).toMatchObject({ finance: false, balance: { remaining: 500, receiptsState: 'hidden', asOf: '2026-12-01' } });
        expect(state.db.writes).toEqual([]);
    });

    it('is null for a contract that is not live and 404 for another project', async () => {
        expect(await (await get('c2')).json()).toMatchObject({ balance: null });
        expect((await get('x')).status).toBe(404);
    });
});
