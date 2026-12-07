// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { MemoryDb } from '@/test/memory-db';

const { state, gate } = vi.hoisted(() => {
    const state = { db: null as unknown as MemoryDb, granted: ['customers', 'contracts'] as string[], shops: ['shop-1', 'shop-2'] };
    const gate = async (module: string) => (state.granted.includes(module) ? null : new Response(JSON.stringify({ error: 'Эрхгүй' }), { status: 403 }));
    return { state, gate };
});

vi.mock('@/lib/auth/require-permission', () => ({ requireModule: gate, requireModuleWrite: gate, requireModuleDelete: gate, requireAnyModule: gate }));
vi.mock('@/lib/auth/supabase-auth', () => ({
    getUserShop: async () => ({ id: 'shop-1' }),
    getUserId: async () => 'user-1',
    getAccessibleShopIds: async () => new Set(state.shops),
}));
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: () => state.db }));
vi.mock('@/lib/utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { createMemoryDb } from '@/test/memory-db';
import { GET } from '../buyers/route';

const get = (query = '') => GET(new NextRequest(`http://localhost/api/dashboard/customers/buyers${query}`), { params: Promise.resolve({}) });

beforeEach(() => {
    state.granted = ['customers', 'contracts'];
    state.shops = ['shop-1', 'shop-2'];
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
