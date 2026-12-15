// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { MemoryDb } from '@/test/memory-db';

const { state, gate } = vi.hoisted(() => {
    const state = { db: null as unknown as MemoryDb, granted: ['customers', 'contracts'] as string[], shops: ['shop-1', 'shop-2'], role: 'sales_manager' };
    const gate = async (module: string) => (state.granted.includes(module) ? null : new Response(JSON.stringify({ error: 'Эрхгүй' }), { status: 403 }));
    return { state, gate };
});

vi.mock('@/lib/auth/require-permission', () => ({
    requireModule: gate, requireModuleWrite: gate, requireModuleDelete: gate, requireAnyModule: gate,
    resolvePermissions: async () => ({ role: state.role, permissions: { modules: state.granted } }),
}));
vi.mock('@/lib/auth/supabase-auth', () => ({
    getUserShop: async () => ({ id: 'shop-1' }),
    getUserId: async () => 'user-1',
    getAccessibleShopIds: async () => new Set(state.shops),
}));
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: () => state.db }));
vi.mock('@/lib/services/AuditService', () => ({ recordAudit: vi.fn(async () => undefined) }));
vi.mock('@/lib/utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { createMemoryDb } from '@/test/memory-db';
import { GET, POST } from '../buyers/route';
import { GET as GET_CUSTOMER } from '../[id]/route';

const post = (body: unknown = {}) => POST(new NextRequest('http://localhost/api/dashboard/customers/buyers', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({}) });
const customers = () => (state.db.tables.customers ?? []) as Array<Record<string, unknown>>;
const get = (query = '') => GET(new NextRequest(`http://localhost/api/dashboard/customers/buyers${query}`), { params: Promise.resolve({}) });

beforeEach(() => {
    state.granted = ['customers', 'contracts'];
    state.shops = ['shop-1', 'shop-2'];
    state.role = 'sales_manager';
    state.db = createMemoryDb({
        shops: [{ id: 'shop-1', name: 'Mandala Garden' }, { id: 'shop-2', name: 'Elysium Residence' }, { id: 'shop-3', name: 'Гадны' }],
        property_contracts: [
            { id: 'c1', shop_id: 'shop-1', customer_name: 'Бат.Дорж', total_price: 100, deleted_at: null },
            { id: 'c2', shop_id: 'shop-2', customer_name: 'Дорж Бат', total_price: 200, deleted_at: null },
            { id: 'c3', shop_id: 'shop-2', customer_name: 'Сараа.Болд', total_price: 50, deleted_at: null },
            { id: 'c4', shop_id: 'shop-1', customer_name: 'Устгасан.Хүн', deleted_at: '2026-10-01T00:00:00Z' },
            { id: 'c5', shop_id: 'shop-3', customer_name: 'Бат.Дорж', total_price: 999, deleted_at: null },
        ],
    });
});

describe('GET /api/dashboard/customers/buyers', () => {
    it('merges one person across the projects the user can access, and never reads other shops', async () => {
        const body = await (await get()).json();
        expect(body.buyers.map((buyer: { name: string; units: number; totalValue: number }) => [buyer.name, buyer.units, buyer.totalValue]))
            .toEqual([[expect.stringMatching(/Бат/), 2, 300], ['Сараа.Болд', 1, 50]]);
        expect(body.summary).toEqual({ buyers: 2, repeatBuyers: 1, units: 3, multiProject: 1, unidentified: 0 });
        expect(body.projects.map((project: { name: string }) => project.name)).toEqual(['Mandala Garden', 'Elysium Residence']);
    });

    it('filters by an accessible project and refuses others', async () => {
        const body = await (await get('?project=shop-2')).json();
        expect(body.buyers).toHaveLength(2);
        expect(body.summary).toMatchObject({ buyers: 2, units: 2, multiProject: 1 });
        expect((await get('?project=shop-3')).status).toBe(403);
    });

    it('needs both the customers and the contracts module', async () => {
        state.granted = ['customers'];
        expect((await get()).status).toBe(403);
        state.granted = ['contracts'];
        expect((await get()).status).toBe(403);
    });
});

describe('buyer ↔ CRM customer', () => {
    beforeEach(() => {
        state.db = createMemoryDb({
            shops: [{ id: 'shop-1', name: 'Mandala Garden' }, { id: 'shop-2', name: 'Elysium Residence' }],
            property_contracts: [
                { id: 'c1', shop_id: 'shop-1', customer_name: 'Бат.Дорж', customer_registration: 'УУ90010112', customer_phone: '99112233', deleted_at: null },
                { id: 'c2', shop_id: 'shop-1', customer_name: 'Сараа.Болд', customer_registration: 'АА11111111', deleted_at: null },
                { id: 'c3', shop_id: 'shop-1', customer_name: 'Ганаа.Пүрэв', deleted_at: null },
                { id: 'c4', shop_id: 'shop-2', customer_name: 'Оюу.Цэнд', customer_registration: 'ББ22222222', deleted_at: null },
            ],
            customers: [
                { id: 'k1', shop_id: 'shop-1', name: 'Bat', phone: '99112233', phone_normalized: '99112233', registration_number: null, deleted_at: null },
            ],
        });
    });

    it('shows the linked CRM customer on the buyer and the purchases on the customer', async () => {
        const body = await (await get()).json();
        const bat = body.buyers.find((buyer: { key: string }) => buyer.key === 'rd:УУ90010112');
        expect(bat.customers).toEqual([{ buyerKey: 'rd:УУ90010112', customerId: 'k1', shopId: 'shop-1', name: 'Bat', by: 'phone' }]);
        expect(body.registrationAvailable).toBe(true);

        const detail = await (await GET_CUSTOMER(new NextRequest('http://localhost/'), { params: Promise.resolve({ id: 'k1' }) })).json();
        expect(detail.customer.purchases).toMatchObject({ by: 'phone', buyer: { key: 'rd:УУ90010112', units: 1 } });
    });

    it('creates one profile per registered buyer of this project, skipping linked people, other projects and name-only buyers', async () => {
        const response = await post();
        expect(response.status).toBe(201);
        expect(await response.json()).toMatchObject({ created: 1, alreadyLinked: 1 });
        expect(customers().filter(row => row.id !== 'k1')).toEqual([
            expect.objectContaining({ shop_id: 'shop-1', name: 'Сараа.Болд', registration_number: 'АА11111111', tags: ['source:contract'] }),
        ]);
        // Дахин дуудахад давхардахгүй: шинэ харилцагч РД-ээр холбогдсон.
        expect(await (await post()).json()).toMatchObject({ created: 0, alreadyLinked: 2 });
        expect(customers()).toHaveLength(2);
    });

    it('creates a single profile on request, also for a buyer without a registration number', async () => {
        expect(await (await post({ key: 'name:ганаа пүрэв' })).json()).toMatchObject({ created: 1 });
        expect(customers().at(-1)).toMatchObject({ name: 'Ганаа.Пүрэв' });
        expect((await post({ key: 'rd:ББ22222222' })).status).toBe(404);
    });

    it('needs customers write access', async () => {
        state.granted = ['contracts'];
        expect((await post()).status).toBe(403);
    });
});

describe('buyer balances', () => {
    beforeEach(() => {
        const contract = (id: string, shop: string, name: string, unit: string, total: number) => ({ id, shop_id: shop, customer_name: name, total_price: total, deleted_at: null,
            product_type: 'residential', unit_label: unit, contract_status: 'active', contract_date: '2026-11-01', order_date: '2026-11-01' });
        const hubRow = (unit: string, paidTotal: number, barterTotal: number) => ({ row: 2, productType: 'residential', unitLabel: unit, orderDate: '2026-11-01', status: 'active', paidTotal, barterTotal });
        state.db = createMemoryDb({
            shops: [{ id: 'shop-1', name: 'Mandala Garden' }, { id: 'shop-2', name: 'Elysium Residence' }],
            property_contracts: [contract('c1', 'shop-1', 'Бат.Дорж', 'Б1-1', 300), contract('c2', 'shop-2', 'Дорж Бат', 'Б2-5', 200)],
            contract_list_imports: [
                { shop_id: 'shop-1', report_date: '2026-12-01', created_at: '2026-12-01T01:00:00Z', rows: [hubRow('Б1-1', 100, 20)] },
                { shop_id: 'shop-2', report_date: '2026-12-08', created_at: '2026-12-08T01:00:00Z', rows: [hubRow('Б2-5', 50, 0)] },
            ],
            cash_receipt_reports: [{
                id: 'f1', shop_id: 'shop-1', deleted_at: null, sequence: 1, period_from: '2026-12-01', period_to: '2026-12-14', file_name: null,
                created_at: '2026-12-15T01:00:00Z', created_by_name: null, row_count: 1, total_amount: 30,
                rows: [{ row: 2, date: '2026-12-05', amount: 30, contractId: 'c1', match: 'number' }],
            }],
        });
    });

    it('subtracts the cash report after each HUB file date for finance users, across projects', async () => {
        state.granted = ['customers', 'contracts', 'finance'];
        const body = await (await get()).json();
        const bat = body.buyers[0];
        expect(body.finance).toBe(true);
        expect(bat.contracts.find((contract: { id: string }) => contract.id === 'c1').balance)
            .toMatchObject({ paidCash: 100, paidBarter: 20, receiptsState: 'included', receipts: { amount: 30 }, remaining: 150 });
        expect(bat.contracts.find((contract: { id: string }) => contract.id === 'c2').balance).toMatchObject({ remaining: 150, paidAsOf: '2026-12-08' });
        expect(bat.balance).toMatchObject({ remaining: 300, known: 2, unknown: 0 });
    });

    it('shows others the balance as of the HUB file date only', async () => {
        const body = await (await get()).json();
        expect(body.finance).toBe(false);
        expect(body.buyers[0].contracts.find((contract: { id: string }) => contract.id === 'c1').balance)
            .toMatchObject({ receiptsState: 'hidden', receipts: null, remaining: 180, asOf: '2026-12-01' });
    });
});
