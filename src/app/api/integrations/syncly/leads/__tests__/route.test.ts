import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabaseAdmin } from '@/lib/supabase';
import { POST } from '../route';

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: vi.fn() }));
vi.mock('@/lib/utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const mandala = '7e96e44e-32e3-4fec-b1f7-2205d2064e7c';
const tower = '3b0d2c1a-9f4e-4c7b-8a65-0d1e2f3a4b5c';
const unlisted = '11111111-2222-4333-8444-555555555555';
const mandalaSecret = 'mandala-secret-0123456789-0123456789-abcdef';
const towerSecret = 'tower-secret-0123456789-0123456789-abcdefgh';
const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';

function post(body: unknown, token: string | null = mandalaSecret) {
    return new Request('http://localhost/api/integrations/syncly/leads', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    }) as Parameters<typeof POST>[0];
}

const lead = (over: Record<string, unknown> = {}) => ({ requestId, projectId: mandala, phone: '99112233', ...over });

describe('Syncly lead intake', () => {
    const inserts: Record<string, unknown>[] = [];
    const activities: Record<string, unknown>[] = [];
    /** client_request_id → өмнө нь хадгалагдсан лид (давтан илгээлтийг дуурайна). */
    let existing: Record<string, unknown> | null;
    let projectLookups: number;

    beforeEach(() => {
        vi.stubEnv('SYNCLY_LEAD_PROJECTS', JSON.stringify({ [mandala]: mandalaSecret, [tower]: towerSecret }));
        inserts.length = 0;
        activities.length = 0;
        existing = null;
        projectLookups = 0;
        vi.mocked(supabaseAdmin).mockReturnValue({
            from(table: string) {
                if (table === 'projects') return {
                    select: () => ({ eq: (_column: string, id: string) => ({ maybeSingle: async () => {
                        projectLookups += 1;
                        return { data: { id, shop_id: `shop-of-${id}` }, error: null };
                    } }) }),
                };
                if (table === 'lead_activities') return {
                    insert: (record: Record<string, unknown>) => ({ select: () => ({ single: async () => {
                        activities.push(record);
                        return { data: { id: 'activity-1', ...record }, error: null };
                    } }) }),
                };
                return {
                    select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: existing, error: null }) }) }) }),
                    insert: (record: Record<string, unknown>) => ({ select: () => ({ single: async () => {
                        inserts.push(record);
                        return { data: { id: 'lead-1', project_id: record.project_id }, error: null };
                    } }) }),
                };
            },
        } as never);
    });

    it('stores a lead in the project the key belongs to', async () => {
        const response = await POST(post(lead({
            name: 'Бат',
            channel: 'instagram',
            requirements: { purpose: 'buy', propertyType: 'Орон сууц', rooms: 2, districts: ['ХУД', 'Зайсан'], budgetMin: 180_000_000, budgetMax: 220_000_000, paymentMethod: 'mortgage', timeline: '3 сарын дотор' },
            interests: ['Mandala Garden A блок 2 өрөө'],
            questions: ['6%-ийн зээлд хамрагдах уу'],
            conversationUrl: 'https://www.syncly.mn/dashboard/inbox/abc',
        })));

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, leadId: 'lead-1', duplicate: false });
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        expect(inserts).toHaveLength(1);
        expect(inserts[0]).toMatchObject({
            shop_id: `shop-of-${mandala}`,
            project_id: mandala,
            client_request_id: requestId,
            customer_name: 'Бат',
            customer_phone: '99112233',
            source: 'instagram',
            preferred_rooms: 2,
            preferred_type: 'apartment',
            preferred_district: 'ХУД, Зайсан',
            budget_min: 180_000_000,
            budget_max: 220_000_000,
        });
        const notes = inserts[0].notes as string;
        expect(notes).toContain('Syncly AI чатаар ирсэн сонирхогч.');
        expect(notes).toContain('Төсөв: 180 сая – 220 сая');
        expect(notes).toContain('Төлбөр: Ипотек / банкны зээл');
        expect(notes).toContain('Асуусан: «6%-ийн зээлд хамрагдах уу»');
        expect(notes).toContain('Яриа: https://www.syncly.mn/dashboard/inbox/abc');
        // Хариуцагч оноохгүй — менежер өөрөө авна (эзний шийдвэр 2026-10-15).
        expect(inserts[0]).not.toHaveProperty('sales_manager_name');
        expect(inserts[0]).not.toHaveProperty('status');
    });

    it('stores a phone-only lead as anonymous on Messenger', async () => {
        expect((await POST(post(lead()))).status).toBe(200);
        expect(inserts[0]).toMatchObject({ customer_name: null, source: 'messenger', preferred_rooms: null, budget_max: null });
    });

    it('a repeat send never rewrites the lead: it adds a timeline entry instead', async () => {
        existing = { id: 'lead-9', project_id: mandala };
        const response = await POST(post(lead({ requirements: { rooms: 3 } })));

        expect(await response.json()).toEqual({ ok: true, leadId: 'lead-9', duplicate: true });
        expect(inserts).toHaveLength(0);
        expect(activities).toHaveLength(1);
        expect(activities[0]).toMatchObject({
            shop_id: `shop-of-${mandala}`, lead_id: 'lead-9', type: 'system', created_by_name: 'Syncly холболт',
        });
        expect(activities[0].content).toContain('Өрөө: 3');
    });

    it('rejects a request id already used in another project', async () => {
        existing = { id: 'lead-9', project_id: tower };
        expect((await POST(post(lead()))).status).toBe(409);
        expect(activities).toHaveLength(0);
    });

    describe('only the listed projects, each with its own key', () => {
        it('rejects a missing or wrong key before touching the database', async () => {
            expect((await POST(post(lead(), null))).status).toBe(401);
            expect((await POST(post(lead(), 'wrong-key-0123456789-0123456789-0123456789'))).status).toBe(401);
            expect(projectLookups).toBe(0);
        });

        it("rejects another project's key", async () => {
            expect((await POST(post(lead(), towerSecret))).status).toBe(401);
            expect((await POST(post(lead({ projectId: tower }), towerSecret))).status).toBe(200);
            expect(inserts).toHaveLength(1);
            expect(inserts[0].project_id).toBe(tower);
        });

        it('rejects a project that is not listed, even with a valid key', async () => {
            const response = await POST(post(lead({ projectId: unlisted })));
            expect(response.status).toBe(401);
            expect(inserts).toHaveLength(0);
        });

        it('matches the project id case-insensitively', async () => {
            expect((await POST(post(lead({ projectId: mandala.toUpperCase() })))).status).toBe(200);
            expect(inserts[0].project_id).toBe(mandala);
        });
    });

    describe('validation', () => {
        it('explains a bad body only to a sender holding a valid key', async () => {
            const bad = { requestId, projectId: mandala };
            const known = await POST(post(bad));
            expect(known.status).toBe(400);
            expect((await POST(post(bad, 'wrong-key-0123456789-0123456789-0123456789'))).status).toBe(401);
            expect((await POST(post('not json'))).status).toBe(400);
        });

        it('requires a phone, a uuid request id and an https conversation link', async () => {
            expect((await POST(post(lead({ phone: '' })))).status).toBe(400);
            expect((await POST(post(lead({ requestId: 'customer-1' })))).status).toBe(400);
            expect((await POST(post(lead({ conversationUrl: 'javascript:alert(1)' })))).status).toBe(400);
            expect((await POST(post(lead({ conversationUrl: 'http://syncly.mn/x' })))).status).toBe(400);
            expect(inserts).toHaveLength(0);
        });
    });

    describe('configuration', () => {
        it.each([
            ['unset', ''],
            ['not JSON', '{oops'],
            ['a non-uuid project', JSON.stringify({ mandala: mandalaSecret })],
            ['a short key', JSON.stringify({ [mandala]: 'short' })],
            ['an empty object', '{}'],
        ])('answers 503 when SYNCLY_LEAD_PROJECTS is %s', async (_label, value) => {
            vi.stubEnv('SYNCLY_LEAD_PROJECTS', value);
            expect((await POST(post(lead()))).status).toBe(503);
            expect(inserts).toHaveLength(0);
        });
    });

    it('answers 503 when the listed project no longer exists', async () => {
        vi.mocked(supabaseAdmin).mockReturnValue({
            from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
        } as never);
        expect((await POST(post(lead()))).status).toBe(503);
    });
});
