import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDb, type MemoryDb } from '@/test/memory-db';

const state = vi.hoisted(() => ({ isManager: false, rosterName: null as string | null, loads: [] as Array<Record<string, unknown>>, unavailable: false, leadsOff: false, db: null as unknown as MemoryDb }));
vi.mock('@/lib/supabase', () => ({
    supabaseAdmin: () => state.db,
}));
vi.mock('@/lib/sales/manager-identity', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/sales/manager-identity')>();
    return { ...actual, resolveReportViewer: async (_db: unknown, _shop: string, input: { userId: string; role: string; modules: string[] }) => ({
        ...actual.reportViewerRule({ role: input.role, modules: input.modules, isManager: state.isManager }), userId: input.userId, managerName: state.rosterName,
        identity: { rosterEntry: state.rosterName ? { name: state.rosterName, user_id: input.userId, is_active: true } : null } }) };
});
vi.mock('@/lib/dashboard/daily-report-load', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/dashboard/daily-report-load')>();
    const { buildDailyReport, readDailyReportConfig } = await import('@/lib/dashboard/daily-report');
    return {
        ...actual,
        loadDailyReport: async (_db: unknown, options: { shopName: string; date: string; to?: string; only: string | null }) => {
            if (state.unavailable) throw new actual.DailyReportUnavailableError();
            state.loads.push(options);
            const report = buildDailyReport({
                date: options.date, to: options.to, completedDays: 2, title: `${options.shopName} баг`, config: readDailyReportConfig(null, options.shopName).config,
                roster: [{ name: 'Хонгорзул.Мөнхгэрэл', is_active: true }, { name: 'Чанцалдулам.Раднаа', is_active: true }],
                counts: [{ manager_name: 'Хонгорзул.Мөнхгэрэл', metric: 'call.l1.total', value: 4 }],
                meetings: [{ id: 'm1', manager: 'Хонгорзул.Мөнхгэрэл', type: 'repeat_customer', customer: 'Загдсүрэн', property: null, notes: '10-50 хувь', feedback: null, scheduled_at: '2026-10-07T02:00:00Z' }],
                pendingMeetings: [{ id: 'p1', manager: 'Хонгорзул.Мөнхгэрэл', type: 'new_customer', customer: 'Болд', scheduled_at: '2026-10-07T05:00:00Z' }],
                leads: state.leadsOff ? null : [
                    { manager: 'Хонгорзул.Мөнхгэрэл', source: 'facebook_ads' }, { manager: 'Хонгорзул.Мөнхгэрэл', source: 'phone' },
                    { manager: 'Хонгорзул.Мөнхгэрэл', source: 'facebook_ads' }, { manager: 'Чанцалдулам.Раднаа', source: 'phone' },
                ],
                notes: {}, completed: null, only: options.only,
            });
            return { report };
        },
    };
});

import { getDailyReportTool } from '../data-assistant/actions2';

const admin = { canWrite: true, canDelete: false, role: 'admin', modules: ['dashboard', 'reports'] };
const manager = { canWrite: true, canDelete: false, role: 'sales_manager', modules: ['dashboard', 'leads'] };

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-10-07T04:00:00Z'), toFake: ['Date'] }); // УБ Лхагва 12:00
    Object.assign(state, { isManager: false, rosterName: null, loads: [], unavailable: false, leadsOff: false });
    state.db = createMemoryDb({
        shops: [{ id: 'shop', name: 'Elysium Residence' }],
        sales_manager_projects: [{ shop_id: 'shop', manager_name: 'Хонгорзул.Мөнхгэрэл', project_id: 'project' }],
    });
});

describe('get_daily_report AI tool', () => {
    it('gives the team today’s report with copy-ready text, missing managers and pending meetings', async () => {
        const result = await getDailyReportTool('shop', {}, 'u-admin', admin) as Record<string, any>;
        expect(state.loads[0]).toMatchObject({ date: '2026-10-07', only: null, shopName: 'Elysium Residence' });
        expect(result.calls).toEqual([
            { line: 'Төслийн утас · 77862222', total: 4, byManager: { 'М. Хонгорзул': 4 } },
            { line: 'Менежерийн дуудлага', total: 0, byManager: {} },
        ]);
        expect(result.meetings).toEqual({ total: 1, byType: [{ type: 'Шинэ', count: 0 }, { type: 'Давтан', count: 1 }, { type: 'Захиалагч · шинэ', count: 0 }, { type: 'Захиалагч · бусад', count: 0 }] });
        expect(result.missingManagers).toEqual(['Чанцалдулам.Раднаа']);
        expect(result.pendingMeetings).toBe(1);
        expect(result.newLeads).toEqual({ total: 4, byManager: { 'М. Хонгорзул': 3, 'Р. Чанцалдулам': 1 }, bySource: [{ source: 'Утас', count: 2 }, { source: 'Facebook Ads', count: 2 }] });
        expect(result.plainText).toContain('Шинэ лид: Нийт 4 лид бүртгэгдсэн');
        // Утасны лидийн шалгалт түр унтраалттай (PHONE_LEAD_CHECK_ENABLED = false) — AI-д ч өгөхгүй.
        expect(result.phoneLeadGaps).toBeUndefined();
        expect(result.guidance).not.toContain('phoneLeadGaps');
        expect(result.plainText).toContain('ELYSIUM RESIDENCE БАГ — 2026.10.07');
        expect(result.plainText).toContain('1. Загдсүрэн — 10-50 хувь');
        expect(result.url).toBe('/dashboard/daily-report');
    });

    it('omits new leads when the loader has the section switched off', async () => {
        state.leadsOff = true;
        const result = await getDailyReportTool('shop', {}, 'u-admin', admin) as Record<string, any>;
        expect(result.newLeads).toBeUndefined();
        expect(result.plainText).not.toContain('Шинэ лид');
    });

    it('gives registered managers the project team report and refuses users without access', async () => {
        Object.assign(state, { isManager: true, rosterName: 'Хонгорзул.Мөнхгэрэл' });
        const own = await getDailyReportTool('shop', { date: '2026-10-06' }, 'u-khon', manager) as Record<string, any>;
        expect(state.loads[0]).toMatchObject({ date: '2026-10-06', only: null });
        expect(own.personal).toBe(false);
        expect(own.plainText).toContain('Р. Чанцалдулам');
        expect(own.missingManagers).toEqual(['Чанцалдулам.Раднаа']);
        expect(await getDailyReportTool('shop', {}, 'u-khon', manager, { projectIds: [], managerName: 'Хонгорзул.Мөнхгэрэл' }))
            .toMatchObject({ error: expect.stringContaining('холбогдоогүй') });
        state.db.tables.sales_manager_projects = [];
        expect(await getDailyReportTool('shop', {}, 'u-khon', manager)).toMatchObject({ error: expect.stringContaining('холбогдоогүй') });

        Object.assign(state, { isManager: false, rosterName: null });
        expect(await getDailyReportTool('shop', {}, 'u-x', { ...admin, role: 'viewer', modules: ['dashboard'] })).toEqual({ error: 'Багийн өдрийн тайланг харах эрхгүй' });
        expect(await getDailyReportTool('shop', {}, 'u-x', manager)).toMatchObject({ error: expect.stringContaining('холбогдоогүй') });
    });

    it('sums a date range for questions like «энэ 7 хоногийн өдрийн тайлан»', async () => {
        const result = await getDailyReportTool('shop', { date: '2026-10-01', to: '2026-10-07' }, 'u-admin', admin) as Record<string, any>;
        expect(state.loads[0]).toMatchObject({ date: '2026-10-01', to: '2026-10-07', only: null });
        expect(result).toMatchObject({ date: '2026-10-01', to: '2026-10-07', days: 7, completedDays: 2 });
        expect(result.plainText).toContain('ELYSIUM RESIDENCE БАГ — 2026.10.01 – 2026.10.07 (7 өдөр)');
        expect(result.plainText).toContain('Баталгаажсан өдөр: 2/7');
        expect(result.url).toBe('/dashboard/daily-report?from=2026-10-01&to=2026-10-07');

        expect(await getDailyReportTool('shop', { date: '2026-10-07', to: '2026-10-01' }, 'u-admin', admin)).toMatchObject({ error: expect.stringContaining('Дуусах огноог') });
        expect(await getDailyReportTool('shop', { date: '2026-10-01', to: '2026-10-08' }, 'u-admin', admin)).toEqual({ error: 'Ирээдүйн өдрийн тайлан гаргахгүй' });
        expect(await getDailyReportTool('shop', { date: '2026-01-01', to: '2026-10-07' }, 'u-admin', admin)).toEqual({ error: 'Хугацаа 92 өдрөөс ихгүй байна' });
        expect(state.loads).toHaveLength(1);
    });

    it('rejects bad or future dates and explains a missing migration', async () => {
        expect(await getDailyReportTool('shop', { date: '07/10/2026' }, 'u-admin', admin)).toEqual({ error: 'Огноог YYYY-MM-DD хэлбэрээр өгнө үү' });
        expect(await getDailyReportTool('shop', { date: '2026-10-08' }, 'u-admin', admin)).toEqual({ error: 'Ирээдүйн өдрийн тайлан гаргахгүй' });
        state.unavailable = true;
        expect(await getDailyReportTool('shop', {}, 'u-admin', admin)).toMatchObject({ error: expect.stringContaining('идэвхжээгүй') });
    });
});
