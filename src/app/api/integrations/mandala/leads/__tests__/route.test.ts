import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabaseAdmin } from '@/lib/supabase';
import { POST } from '../route';

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: vi.fn() }));
vi.mock('@/lib/utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const project = '7e96e44e-32e3-4fec-b1f7-2205d2064e7c';
const secret = 'mandala-site-secret-0123456789-0123456789-abcdef';
const requestId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

function post(body: unknown, token: string | null = secret) {
    return new Request('http://localhost/api/integrations/mandala/leads', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    }) as Parameters<typeof POST>[0];
}

const lead = (over: Record<string, unknown> = {}) => ({ requestId, phone: '+61412345678', ...over });

describe('Mandala site lead intake', () => {
    const inserts: Record<string, unknown>[] = [];
    let existing: Record<string, unknown> | null;
    let projectRow: Record<string, unknown> | null;
    let extraProject: boolean;
    const lookups: string[] = [];
    const projectRows = () => (projectRow ? (extraProject ? [projectRow, { id: 'other', shop_id: 'shop-other' }] : [projectRow]) : []);

    beforeEach(() => {
        vi.stubEnv('MANDALA_SITE_LEAD_SECRET', secret);
        vi.stubEnv('MANDALA_SITE_LEAD_PROJECT_ID', project);
        inserts.length = 0;
        existing = null;
        projectRow = { id: project, shop_id: 'shop-mandala' };
        extraProject = false;
        lookups.length = 0;
        vi.mocked(supabaseAdmin).mockReturnValue({
            from(table: string) {
                if (table === 'projects') {
                    const result = { limit: async () => ({ data: projectRows(), error: null }) };
                    return { select: () => ({ eq: (_c: string, v: string) => { lookups.push(`id:${v}`); return result; }, ilike: (_c: string, v: string) => { lookups.push(`name:${v}`); return result; } }) };
                }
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

    it('stores the form as a lead of the configured project with its page and attribution', async () => {
        const response = await POST(post(lead({
            name: 'Тест Хэрэглэгч',
            email: 'test@example.com',
            message: 'Улс: Австрали\nХот: Perth',
            interest: '2 Өрөө, Үйлчилгээний талбай',
            page: { slug: 'webinar', title: 'Онлайн уулзалт', url: 'https://mandalagarden.mn/webinar?utm_source=fb' },
            attribution: { utmSource: 'fb', utmMedium: 'paid', utmCampaign: 'aus-webinar', utmId: '120200000000', fbclid: 'abc_123' },
        })));

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, leadId: 'lead-1', duplicate: false });
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        expect(inserts).toHaveLength(1);
        expect(inserts[0]).toMatchObject({
            shop_id: 'shop-mandala',
            project_id: project,
            client_request_id: requestId,
            customer_name: 'Тест Хэрэглэгч',
            customer_phone: '+61412345678',
            customer_email: 'test@example.com',
            source: 'facebook_ads',
            utm_source: 'fb',
            utm_campaign: 'aus-webinar',
            facebook_campaign_id: '120200000000',
            fbclid: 'abc_123',
            landing_page: 'mandala/webinar',
            landing_page_name: 'Онлайн уулзалт',
            landing_page_url: 'https://mandalagarden.mn/webinar',
        });
        expect(inserts[0]).not.toHaveProperty('sales_manager_name');
        expect(inserts[0].notes).toBe(
            'Mandala Garden сайтын маягтаар ирсэн хүсэлт.\nХуудас: Онлайн уулзалт (/webinar)\nСонирхол: 2 Өрөө, Үйлчилгээний талбай\nУлс: Австрали\nХот: Perth',
        );
    });

    it('treats a lead without signals as a website lead and drops malformed attribution', async () => {
        const response = await POST(post(lead({ page: { slug: 'Bad Slug!' }, attribution: { utmSource: 5, fbclid: '<x>' } })));
        expect(response.status).toBe(200);
        expect(inserts[0]).toMatchObject({ source: 'website', landing_page: null, landing_page_url: null, utm_source: null, fbclid: null, customer_name: null });
    });

    it('replays a retry without inserting again', async () => {
        existing = { id: 'lead-0', project_id: project };
        const response = await POST(post(lead()));
        expect(await response.json()).toEqual({ ok: true, leadId: 'lead-0', duplicate: true });
        expect(inserts).toHaveLength(0);
    });

    it('rejects missing or wrong keys before reading the body', async () => {
        expect((await POST(post(lead(), null))).status).toBe(401);
        expect((await POST(post('not json', 'wrong'))).status).toBe(401);
        expect(inserts).toHaveLength(0);
    });

    it('explains a malformed body to the holder of the key', async () => {
        const response = await POST(post({ requestId: 'nope', phone: '1' }));
        expect(response.status).toBe(400);
        expect(inserts).toHaveLength(0);
    });

    it('finds the single «Mandala Garden» project when no project ID is configured', async () => {
        vi.stubEnv('MANDALA_SITE_LEAD_PROJECT_ID', '');
        expect((await POST(post(lead()))).status).toBe(200);
        expect(lookups).toEqual(['name:Mandala Garden']);
        expect(inserts[0]).toMatchObject({ project_id: project, shop_id: 'shop-mandala' });
        extraProject = true;
        expect((await POST(post(lead()))).status).toBe(503);
    });

    it('is unavailable until configured', async () => {
        vi.stubEnv('MANDALA_SITE_LEAD_SECRET', '');
        expect((await POST(post(lead()))).status).toBe(503);
        vi.stubEnv('MANDALA_SITE_LEAD_SECRET', secret);
        projectRow = null;
        expect((await POST(post(lead()))).status).toBe(503);
    });
});
