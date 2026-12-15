import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { ROLE_PERMISSIONS } from '../src/lib/rbac';
import { buildOperationsReport } from '../src/lib/dashboard/operations-report';
import { buildMarketingPerformance, previousRange, type MarketingActivity, type MarketingSpend } from '../src/lib/marketing/performance';
import { nextMeetingDate, shiftReviewDate, weeklyReviewRange } from '../src/lib/dashboard/weekly-review';
import { buildWeeklySales } from '../src/lib/dashboard/weekly-sales';
import { buildWeeklyFiles } from '../src/lib/dashboard/weekly-files';
import { emptyMonthlySales, monthlySalesWithBlockTotals } from '../src/lib/sales/monthly';
import type { ErpProduct, ErpSale } from '../src/lib/erp/records';
import { scoreKpi } from '../src/lib/sales/kpi';
import { buildBudgetOverview } from '../src/lib/marketing/budget';
import { summarizeInstagramWeek, summarizeSocialWeek } from '../src/lib/marketing/social-week';
import type { MarketingConnections } from '../src/lib/marketing/connections';
import { ubParts } from '../src/lib/utils/date';
import { managerActivityFixture } from './support/manager-activity';
import { teamDeckFixtures } from './support/team-deck';
import { COMPACT_VIEWPORT } from './support/viewports';

const userId = '00000000-0000-4000-8000-000000000001';
// 1×1 PNG — маркетингийн постерын орлуулга.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const shopId = '00000000-0000-4000-8000-000000000002';
const meetingDate = nextMeetingDate();
const range = weeklyReviewRange(meetingDate);
const teamDeck = teamDeckFixtures(meetingDate, shopId);

// Synthetic ERP export (Elysium-like): 3 contracts this week, previous snapshot for cash, Б1 floor map.
const sale = (key: string, overrides: Partial<ErpSale>): ErpSale => ({
    key, contractNumber: key.split('|')[0], orderDate: range.from, manager: 'Номин.Менежер', product: key, unitCode: 'Б1-1', model: 'E1', kind: 'residential',
    block: 'Б1', channel: 'Пропертис', condition: 'Энгийн', customer: 'Б. Энхжин', advanceCondition: '30%', advanceAmount: 120000000, status: 'active',
    statusLabel: 'Гэрээ үүссэн', bankStatus: null, pricePerSqm: 5000000, area: 80, total: 400000000, paid: 120000000, refund: 0, balance: 280000000,
    overdue: 0, overdueDays: 0, penalty: 0, ...overrides,
});
const weeklySalesFixture = () => {
    const units: ErpProduct[] = [];
    for (const floor of [2, 3, 4, 5]) for (const model of ['E1', 'E2', 'E3']) {
        const index = units.length;
        units.push({ key: `u${index}`, code: `Б1-${index + 1}`, block: 'Б1', floor, model, kind: 'residential', rooms: 3, area: 60 + index, price: null,
            status: index % 4 === 0 ? 'sold' : index % 5 === 0 ? 'reserved' : 'available', statusLabel: '', barter: index === 7, manager: index % 4 === 0 ? 'Номин.Менежер' : null });
    }
    units[7].status = 'sold';
    return buildWeeklySales({
        range,
        sales: { info: { date: range.to, source: 'Elysium гэрээ' }, rows: [
            sale('EL-1|Б1-1', { paid: 180000000 }),
            sale('EL-2|Б1-76', { kind: 'parking', unitCode: 'Б1-76', total: 72600000, advanceAmount: 21780000, paid: 21780000, area: 12.5 }),
            sale('EL-3|Б1-32', { kind: 'industry', unitCode: 'Б1-32', total: 10700000, advanceAmount: null, paid: 0, area: 3.4, channel: 'Бартер', manager: 'Сараа.Менежер' }),
        ] },
        previousSales: { info: { date: shiftReviewDate(range.to, -7), source: 'Elysium гэрээ' }, rows: [sale('EL-1|Б1-1', { paid: 120000000 })] },
        crmContracts: null,
        inventory: { info: { date: range.to, source: 'Elysium ERP', kind: 'erp' }, rows: units },
        monthTarget: 900000000,
    });
};

async function setup(page: Page, restricted = false) {
    // `urls` — хүсэлтийн зам + query (тайлант хугацааны `from`/`to`-г шалгана).
    const state = { updates: [] as Record<string, unknown>[], failure: false, failSave: false, missingFx: false, requests: [] as string[], urls: [] as string[], errors: [] as string[], writes: 0,
        kpiWrites: [] as Record<string, unknown>[], slides: [] as Record<string, unknown>[], media: new Map<string, Buffer>(), content: [] as Record<string, unknown>[],
        // «Гараар нөхөх» алхам: `office` — хязгааргүй (удирдлагын) хэрэглэгч; `hubContracts` — гэрээг CRM-ээс (HUB жагсаалт) уншдаг төсөл.
        office: false, hubContracts: false, managerWrites: [] as Record<string, unknown>[], planWrites: [] as Record<string, unknown>[],
        // Сарын ажлын төлөвлөгөө (хариуцагч, чек).
        workPlan: [] as Record<string, any>[],
        undated: [{ id: 'c-54', number: 'EL-54', date: null, block: 'Б1', unit: 'Б1-76 (01)', kindLabel: 'Зогсоол', customer: null, total: 72600000, inWeek: false, manager: null, dateEntry: true }],
        planMonths: emptyMonthlySales().map(row => row.month === Number(range.to.slice(5, 7))
            ? { ...row, revision: 2, target_amount: 900000000, block_amounts: { b1: { target_amount: 900000000 } } } : row),
        managerless: [
            { id: 'c-53', number: null, date: range.to, block: 'Б1', unit: 'Б1-53, E2', kindLabel: 'Орон сууц', customer: 'Б.Энхжин', total: 450000000, inWeek: true },
            { id: 'c-54', number: 'EL-54', date: null, block: 'Б1', unit: 'Б1-76 (01)', kindLabel: 'Зогсоол', customer: null, total: 72600000, inWeek: false },
        ] };
    page.on('pageerror', error => state.errors.push(error.message));
    await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname;
        if (path.startsWith('/api/auth/')) return route.continue();
        state.requests.push(path);
        state.urls.push(`${path}${url.search}`);
        const reply = (json: unknown, status = 200) => route.fulfill({ status, json });
        // `office` — супер админ (төлөвлөгөө оруулах эрхтэй); эс бөгөөс борлуулалтын менежер.
        if (path === '/api/me') return reply({ user: { fullName: 'Номин' }, role: state.office ? 'super_admin' : 'sales_manager', permissions: { ...ROLE_PERMISSIONS.sales_manager, modules: restricted ? ['dashboard'] : [...ROLE_PERMISSIONS.sales_manager.modules, 'reports', 'marketing-roi', 'ai-assistant'] }, shops: [{ id: shopId, name: 'Vertmon · Туршилтын өгөгдөл', is_active: true, setup_completed: true }] });
        if (path === '/api/dashboard/mode') return reply(state.office ? { mode: 'org', managerName: null, isManager: false, canViewTeam: true }
            : { mode: 'personal', managerName: 'Номин', isManager: true, canViewTeam: !restricted });
        if (path === '/api/dashboard/reports/weekly-manual') {
            const plan = state.planMonths[Number(range.to.slice(5, 7)) - 1];
            return reply({ month: range.to.slice(0, 7), undated: state.undated.length, undatedContracts: state.undated,
                managerless: { count: state.managerless.length, contracts: state.managerless },
                plan: { contractAmount: plan.target_amount !== null, contractCount: plan.contract_count_target !== null, cashflow: null },
                manualActuals: { contractAmount: false, contractCount: false, cashflow: null } });
        }
        // Сарын төлөвлөгөө: алхам доторх засварлагч зөвхөн саруудыг уншиж, өөрчилсөн нүдээ хувилбартай нь илгээнэ.
        if (path === '/api/admin/sales-targets' && request.method() === 'GET') return reply({ year: Number(range.to.slice(0, 4)), months: state.planMonths, extrasAvailable: true });
        if (path === '/api/admin/sales-targets' && request.method() === 'POST') {
            const body = request.postDataJSON() as { months: Array<{ month: number; block_amounts?: Record<string, Record<string, number | null>> }> };
            state.planWrites.push(body);
            state.planMonths = state.planMonths.map(row => {
                const patch = body.months.find(item => item.month === row.month);
                if (!patch) return row;
                const blocks = { ...row.block_amounts } as Record<string, Record<string, number | null>>;
                for (const [block, cells] of Object.entries(patch.block_amounts ?? {})) blocks[block] = { ...blocks[block], ...cells };
                return monthlySalesWithBlockTotals({ ...row, revision: row.revision + 1, block_amounts: blocks });
            });
            return reply({ success: true, months: state.planMonths });
        }
        if (path === '/api/dashboard/contracts/managers') return reply({ managers: [{ name: 'Номин.Менежер', roster: true, contracts: 4 }, { name: 'Сараа.Менежер', roster: false, contracts: 1 }] });
        const fixed = [...state.managerless, ...state.undated].find(contract => path === `/api/dashboard/contracts/${contract.id}`);
        if (fixed && request.method() === 'PATCH') {
            const body = request.postDataJSON() as Record<string, unknown>;
            state.managerWrites.push({ id: fixed.id, ...body });
            if (body.sales_manager) state.managerless = state.managerless.filter(contract => contract.id !== fixed.id);
            if (body.order_date) state.undated = state.undated.filter(contract => contract.id !== fixed.id);
            return reply({ contract: { id: fixed.id, ...body } });
        }
        if (path === '/api/dashboard/nav-counts') return reply({ leads: 8, inbox: 3, meetings: 2 });
        if (path === '/api/dashboard/my-stats') return reply({ manager: { name: 'Номин', isSelf: true, inRoster: true, hasAccount: true }, onboarding: false, period: 'today', missing: [],
            kpis: { activeLeads: 24, newLeads: 8, leadsByStatus: {}, viewingsToday: 2, viewingsThisWeek: 6, activeContracts: 4, overdueContracts: 0, salesThisMonth: 680000000, salesThisYear: 2300000000, contractCountThisYear: 12 },
            target: { periods: { month: { target: 900000000, actual: 680000000 } } },
            tasks: [{ type: 'followup', id: 'lead-1', title: 'Б. Энхжинтэй дахин холбогдох', subtitle: '99112233 · 3 өрөө байр сонирхсон', dueAt: new Date().toISOString(), overdue: false, href: '/dashboard/leads?lead=lead-1' },
                { type: 'personal', id: 'task-1', title: 'Үнийн санал бэлтгэх', subtitle: 'Уулзалтын дараах материал', dueAt: new Date().toISOString(), overdue: false, href: '/dashboard/tasks' }],
            recentLeads: [{ id: 'lead-2', customer_name: 'Г. Тэмүүлэн', customer_phone: '88112233', source: 'facebook', status: 'new', created_at: new Date().toISOString() }], upcomingViewings: [], revenueTrend: [] });
        if (path === '/api/dashboard/tasks') return reply({ available: true, tasks: [{ id: 'done-1', title: 'Харилцагчид үнийн санал хүргүүлсэн', note: null, status: 'done', completed_at: `${range.from}T03:00:00Z` }] });
        if (path === '/api/dashboard/weekly-updates') {
            if (request.method() === 'PUT') {
                state.writes++;
                if (state.failSave) return reply({ error: 'Хадгалалт түр боломжгүй. Дахин оролдоно уу.' }, 503);
                const body = request.postDataJSON();
                const update = { id: 'update-1', user_id: userId, author_name: 'Номин', meeting_date: body.meetingDate, achievements: body.achievements, blockers: body.blockers, next_steps: body.nextSteps, updated_at: new Date().toISOString() };
                state.updates = [update];
                return reply({ update });
            }
            return reply({ updates: state.updates.filter(update => update.meeting_date === url.searchParams.get('meetingDate')), canViewTeam: !restricted });
        }
        if (path === '/api/dashboard/reports/operations') {
            if (state.failure) return reply({ error: 'Борлуулалтын эх үүсвэр түр боломжгүй.' }, 503);
            const selected = { from: url.searchParams.get('from')!, to: url.searchParams.get('to')! };
            return reply({ ...buildOperationsReport({ range: selected, now: new Date().toISOString(), contracts: [{ id: 'contract-1', contract_date: selected.from, product_type: 'residential', total_price: 286000000, contract_status: 'active', prepayment_paid_cash: 80000000 }], transactions: null, targets: [],
                viewings: (selected.from === range.from ? ['new_customer', 'repeat_customer', 'existing_buyer'] : ['new_customer']).map(meeting_type => ({ scheduled_at: `${selected.from}T03:00:00Z`, status: 'completed', meeting_type })),
                leads: Array.from({ length: 18 }, (_, index) => ({ created_at: `${selected.from}T03:00:00Z`, status: 'new', source: index < 12 ? 'facebook' : 'website', sales_manager_name: index < 15 ? 'Номин' : null, last_contact_at: null, next_followup_at: null, viewing_scheduled_at: null })) }), shopName: 'Vertmon · Туршилтын өгөгдөл' });
        }
        if (path === '/api/dashboard/reports/sales-kpi') {
            if (request.method() === 'PUT') { state.kpiWrites.push(request.postDataJSON()); return reply({ success: true }); }
            const plans = state.kpiWrites.length ? { contract_amount: 900000000, cash_collected: 300000000, new_meetings: 10 } : { contract_amount: 900000000 };
            const card = (manager: string, actuals: Record<string, number | null>, management: number | null) => ({ manager, active: true, contracts: 2,
                review: { management, note: '' }, plans, manual: { calls_chats: actuals.calls_chats ?? null }, crm: { calls: 12, requests: null },
                daily: { calls: null, meetings: null }, ...scoreKpi({ plans, actuals, management }) });
            return reply({ year: Number(url.searchParams.get('year')), month: Number(url.searchParams.get('month')), canEdit: true,
                sources: { contracts: { date: range.to, source: 'Elysium гэрээ' }, cashFrom: { date: range.from, source: 'Elysium гэрээ' } },
                managers: [card('Номин', { contract_amount: 1080000000, cash_collected: 240000000, overdue_collected: 0, new_meetings: 8, calls_chats: null, followup: 75 }, 4),
                    card('Сараа', { contract_amount: 400000000, cash_collected: 90000000, overdue_collected: 0, new_meetings: 3, calls_chats: null, followup: null }, null)] });
        }
        if (path === '/api/dashboard/reports/manager-activity') {
            const now = new Date().toISOString();
            const { year, month } = ubParts();
            return reply(managerActivityFixture(url, 'Номин', {
                roster: [{ name: 'Номин', user_id: userId, is_active: true }],
                calls: [{ created_by: userId, created_by_name: 'Номин', created_at: now }, { created_by: userId, created_by_name: 'Номин', created_at: now }],
                meetings: [{ sales_manager_name: 'Номин', scheduled_at: now, status: 'completed', meeting_type: 'new_customer' }],
                targets: [{ manager_name: 'Номин', year, month, daily: { calls: 20, meetings: 2 } }],
            }));
        }
        if (path === '/api/marketing/channel-reports') {
            const report = (source: string, totals: Record<string, number | string>, breakdown: unknown[] = []) => ({ id: source, source, period_from: range.from, period_to: range.to,
                file_name: `${source}.csv`, totals, warnings: [], row_count: 4, note: null, imported_by: userId, created_at: range.to, updated_at: range.to, breakdown, mapping: {} });
            const none = { report: null, exact: false, previous: null, comparison: null };
            return reply({ reports: [], latest: {
                // Өмнөх долоо хоногийн (залгаа, 7 өдөр) тайлантай — слайдын шошго «Өмнөх 7 хоног».
                meta_ads: { report: report('meta_ads', { spend: 300.38, currency: 'USD', reach: 270214, impressions: 483209, link_clicks: 800 },
                    [{ kind: 'campaign', label: '[Block contents] 201 мкв 5 өрөө', values: { spend: 124.41 } }]), exact: true,
                    previous: { ...report('meta_ads', { spend: 250, currency: 'USD' }), id: 'meta_ads-previous', ...(({ from, to }) => ({ period_from: from, period_to: to }))(weeklyReviewRange(shiftReviewDate(meetingDate, -7))) },
                    comparison: { spend: { current: 300.38, previous: 250, delta: 50.38, pct: 20.2, comparable: true } } },
                facebook_page: none,
                callpro: { report: report('callpro', { answered: 16, missed: 6, abandoned: 1, answer_rate: 66.7, selected: 24 },
                    [{ kind: 'hour', label: '12:00', values: { missed: 3 } }, { kind: 'hour', label: '15:00', values: { missed: 2 } }]), exact: true, previous: null, comparison: null },
                sms: none,
            } });
        }
        if (path === '/api/dashboard/marketing/social-week') {
            const prior = weeklyReviewRange(shiftReviewDate(meetingDate, -7));
            const day = (from: string, i: number) => shiftReviewDate(from, i);
            const rows = Array.from({ length: 7 }, (_, i) => [
                { day: day(range.from, i), metric: 'page_media_view', value: 1000 }, { day: day(prior.from, i), metric: 'page_media_view', value: 800 },
                { day: day(range.from, i), metric: 'page_follows', value: 4806 + i }, { day: day(prior.from, i), metric: 'page_follows', value: 4780 + i },
            ]).flat();
            const igRows = Array.from({ length: 7 }, (_, i) => [{ day: day(range.from, i), metric: 'views', value: 300 }, { day: day(prior.from, i), metric: 'views', value: 250 }]).flat();
            return reply({ week: {
                page: { id: '676357242225387', name: 'Туршилтын хуудас' }, range, previousRange: prior, syncedTo: range.to, rangeDays: 7,
                metrics: summarizeSocialWeek(rows, range, prior),
                posts: [{ id: '1_2', content: 'Онцлох орон сууц — Facebook пост', publishedAt: `${range.from}T04:00:00Z`, views: 70662, clicks: 327, likes: 289, comments: 0, shares: 7, asOf: range.to }],
            }, instagram: {
                account: { id: '17841475771440904', username: 'turshilt_ig' }, range, previousRange: prior, syncedTo: range.to, rangeDays: 7,
                metrics: summarizeInstagramWeek(igRows, range, prior),
                posts: [{ id: 'ig-1', content: 'Reel — 5 өрөө байрны танилцуулга', publishedAt: `${range.from}T05:00:00Z`, views: 12345, reach: 8100, likes: 210, comments: 14, shares: 9, saved: 31, asOf: range.to }],
            }, instagramError: null });
        }
        if (path === '/api/dashboard/marketing/connections') {
            const synced = { lastAttemptAt: `${range.to}T04:00:00Z`, lastSuccessAt: `${range.to}T04:00:00Z`, from: range.from, to: range.to, error: null };
            const connections: MarketingConnections = {
                page: { connected: true, name: 'Туршилтын хуудас', sync: synced },
                instagram: { connected: true, username: 'turshilt_ig', sync: synced },
                ads: { accountId: 'act_1129994262383674', tokenSource: 'system', tokenDaysLeft: null, tokenExpired: false, insights: synced, spend: synced, currency: 'USD', mntPerUnit: 3450 },
            };
            return reply({ connections });
        }
        // 1–9-р сард бүртгэлтэй зардал; 10-р сард бүртгэлгүй → «—», «0 ₮» биш.
        if (path === '/api/marketing/budget') return reply({ year: Number(url.searchParams.get('year')), available: true,
            overview: buildBudgetOverview(Array(12).fill(10000000), Array.from({ length: 12 }, (_, index) => index < 9 ? 8000000 : 0), Array(12).fill(0)),
            spendStatus: Array.from({ length: 12 }, (_, index) => ({ month: index + 1, recorded: index < 9, pending: {} })) });
        if (path === '/api/dashboard/kpi-report') return reply({ manager: { name: 'Номин', isSelf: true }, shopName: 'Vertmon · Туршилтын өгөгдөл', year: 2026, month: 10, onboarding: true });
        if (path === '/api/dashboard/reports/weekly-sales' && state.hubContracts) {
            const fixture = weeklySalesFixture();
            return reply({ meetingDate, projectName: 'Vertmon · Туршилтын өгөгдөл', ...fixture, sources: { ...fixture.sources, contracts: 'crm' },
                files: buildWeeklyFiles({ range, hub: { date: range.to, name: 'HUB data.xlsx', by: 'Номин' }, products: null, sales: null }) });
        }
        if (path === '/api/dashboard/reports/weekly-sales') return reply({ meetingDate, projectName: 'Vertmon · Туршилтын өгөгдөл', ...weeklySalesFixture(),
            // Эхний алхам: гэрээний экспорт энэ долоо хоногийнх, бүтээгдэхүүний экспорт өмнөх долоо хоногийнх.
            files: buildWeeklyFiles({ range, hub: null, products: { date: shiftReviewDate(range.to, -7), name: 'Elysium ERP' }, sales: { date: range.to, name: 'Elysium гэрээ' } }) });
        // «Борлуулалт (албаны загвар)» илтгэлийн эх сурвалж.
        if (path === '/api/dashboard/reports/plan-performance') return reply(teamDeck.plan);
        if (path === '/api/dashboard/reports/sales-activity') return reply(teamDeck.activity);
        if (path === '/api/dashboard/reports/meeting-details') return reply(teamDeck.meetings);
        if (path === '/api/dashboard/reports/negotiations') return reply(teamDeck.negotiations);
        if (path === '/api/dashboard/report-branding') return reply(teamDeck.branding);
        if (path === '/api/dashboard/report-branding/media') {
            return teamDeck.brandingPaths.includes(url.searchParams.get('path') || '') ? route.fulfill({ status: 200, contentType: 'image/png', body: PNG }) : reply({ error: 'Зураг олдсонгүй' }, 404);
        }
        if (path === '/api/marketing/performance') {
            const selected = { from: url.searchParams.get('from')!, to: url.searchParams.get('to')! };
            const prior = previousRange(selected);
            const activities: MarketingActivity[] = [
                { id: 'campaign', name: 'Open Day кампанит ажил', activity_kind: 'campaign', completed_on: selected.to, start_date: selected.from, status: 'completed', channel: 'event', project_id: null, marketing_owner_name: null },
                { id: 'content', name: 'Төслийн контент', activity_kind: 'content', completed_on: selected.to, start_date: selected.from, status: 'completed', channel: 'facebook', project_id: null, marketing_owner_name: null },
                { id: 'prior-campaign', name: 'Өмнөх кампанит ажил', activity_kind: 'campaign', completed_on: prior.to, start_date: prior.from, status: 'completed', channel: 'event', project_id: null, marketing_owner_name: null },
            ];
            const spend: MarketingSpend[] = [
                { id: 'facebook-spend', spent_at: selected.from, amount: 120000, channel: 'facebook', project_id: null, marketing_owner_name: null, marketing_campaign_id: null, note: null },
                { id: 'google-spend', spent_at: selected.from, amount: 180000, channel: 'google_ads', project_id: null, marketing_owner_name: null, marketing_campaign_id: null, note: null },
                { id: 'prior-spend', spent_at: prior.from, amount: 90000, channel: 'facebook', project_id: null, marketing_owner_name: null, marketing_campaign_id: null, note: null },
            ];
            if (state.missingFx) spend.push({ id: 'missing-fx', spent_at: selected.from, amount: 0, channel: 'facebook', source: 'meta', exclusion: 'missing_fx', native_amount: 100, currency: 'USD', project_id: null, marketing_owner_name: null, marketing_campaign_id: null, note: null });
            const marketingLeads = [
                ...Array.from({ length: 18 }, (_, index) => ({ id: `marketing-${index}`, created_at: `${selected.from}T03:00:00Z`, project_id: null, source: index < 12 ? 'facebook' : 'website', marketing_campaign_id: null, marketing_owner_name: null, marketing_channel: null, sales_handoff_at: index < 9 ? `${selected.to}T03:00:00Z` : null, sales_manager_name: index < 9 ? 'Номин' : null })),
                ...Array.from({ length: 9 }, (_, index) => ({ id: `prior-marketing-${index}`, created_at: `${prior.from}T03:00:00Z`, project_id: null, source: 'facebook', marketing_campaign_id: null, marketing_owner_name: null, marketing_channel: null, sales_handoff_at: index < 3 ? `${prior.to}T03:00:00Z` : null, sales_manager_name: index < 3 ? 'Номин' : null })),
            ];
            return reply({ report: buildMarketingPerformance({ projects: [], activities, targets: [], spend, leads: marketingLeads,
                contracts: [{ lead_id: 'marketing-0', contract_date: selected.to, contract_number: 'VM-1', total_price: 286000000, contract_status: 'active' }, { lead_id: 'marketing-1', contract_date: selected.to, contract_number: 'VM-2', total_price: 286000000, contract_status: 'active' }] }, selected), projects: [], activities, spend: spend.filter(item => item.spent_at >= selected.from) });
        }
        if (path === '/api/dashboard/weekly-slides/media') {
            if (request.method() === 'POST') {
                const mediaPath = `${shopId}/${userId}/00000000-0000-4000-8000-00000000000${state.media.size + 1}.png`;
                state.media.set(mediaPath, PNG);
                return reply({ path: mediaPath, url: `/api/dashboard/weekly-slides/media?path=${encodeURIComponent(mediaPath)}` }, 201);
            }
            const body = state.media.get(url.searchParams.get('path') || '');
            return body ? route.fulfill({ status: 200, contentType: 'image/png', body }) : reply({ error: 'Зураг олдсонгүй' }, 404);
        }
        if (path === '/api/marketing/content-plan') {
            if (request.method() === 'POST') {
                const body = request.postDataJSON();
                const item = { id: `00000000-0000-4000-8000-0000000002${String(state.content.length).padStart(2, '0')}`, title: body.title, type: body.type, platform: body.platform ?? null,
                    scheduled_date: body.scheduledDate, scheduled_time: null, status: body.status ?? 'planned', description: body.description || null, assigned_to: body.assignedTo || null,
                    color: '#3B82F6', image_paths: body.imagePaths ?? [], created_by: userId, updated_at: new Date().toISOString() };
                state.content.push(item);
                return reply({ item }, 201);
            }
            const from = url.searchParams.get('from')!, to = url.searchParams.get('to')!;
            return reply({ items: state.content.filter(item => String(item.scheduled_date) >= from && String(item.scheduled_date) <= to) });
        }
        if (path.startsWith('/api/marketing/content-plan/') && request.method() === 'PATCH') {
            const item = state.content.find(entry => path.endsWith(String(entry.id)));
            if (!item) return reply({ error: 'Контент олдсонгүй' }, 404);
            const body = request.postDataJSON();
            Object.assign(item, body.status ? { status: body.status } : {}, { updated_at: new Date().toISOString() });
            return reply({ item });
        }
        if (path === '/api/dashboard/work-plan') {
            const roster = [{ id: '00000000-0000-4000-8000-0000000000a1', name: 'Номин.Менежер' }, { id: '00000000-0000-4000-8000-0000000000a2', name: 'Хонгорзул.Мөнхгэрэл' }];
            if (request.method() === 'POST') {
                const body = request.postDataJSON();
                const item = { id: `00000000-0000-4000-8000-0000000002${String(state.workPlan.length).padStart(2, '0')}`, month: body.month, title: body.title,
                    assignees: roster.filter(manager => body.assigneeIds.includes(manager.id)), done: false, done_at: null, done_by_name: null,
                    created_by: userId, created_by_name: 'Номин', sort_order: (state.workPlan.length + 1) * 10 };
                state.workPlan.push(item);
                return reply({ item }, 201);
            }
            return reply({ month: url.searchParams.get('month'), available: true, roster, items: state.workPlan.filter(item => item.month === url.searchParams.get('month')) });
        }
        const workPlanItem = path.match(/^\/api\/dashboard\/work-plan\/([0-9a-f-]+)$/);
        if (workPlanItem) {
            const item = state.workPlan.find(candidate => candidate.id === workPlanItem[1]);
            if (!item) return reply({ error: 'Ажил олдсонгүй' }, 404);
            const body = request.postDataJSON();
            if (body.done !== undefined) Object.assign(item, { done: body.done, done_at: body.done ? new Date().toISOString() : null, done_by_name: body.done ? 'Номин' : null });
            return reply({ item });
        }
        if (path === '/api/dashboard/weekly-slides') {
            if (request.method() === 'POST') {
                const body = request.postDataJSON();
                const slide = { id: `00000000-0000-4000-8000-0000000001${String(state.slides.length).padStart(2, '0')}`, meeting_date: body.meetingDate, part: body.part, section: body.section,
                    title: body.title, note: body.note, image_paths: body.imagePaths, position: state.slides.length, author_id: userId, author_name: 'Номин', updated_at: new Date().toISOString() };
                state.slides.push(slide);
                return reply({ slide }, 201);
            }
            return reply({ slides: state.slides.filter(slide => slide.meeting_date === url.searchParams.get('meetingDate')), parts: ['sales', 'marketing'] });
        }
        if (path === '/api/ai-assistant/conversations') return reply({ conversations: [] });
        return reply({ error: `Unimplemented fixture: ${path}` }, 501);
    });
    await page.goto('/auth/login');
    await page.getByLabel('Имэйл', { exact: true }).fill('workflow@example.invalid');
    await page.getByLabel('Нууц үг', { exact: true }).fill('workflow-test-only');
    await page.getByRole('button', { name: 'Нэвтрэх', exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    return state;
}

for (const compact of [false, true]) {
    test(`ажлын самбар → хурлын шинэчлэл → экспорт (${compact ? 'compact' : 'desktop'})`, async ({ page, context }) => {
        await page.setViewportSize(compact ? COMPACT_VIEWPORT : { width: 1440, height: 1050 });
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        const state = await setup(page);
        await expect(page.getByRole('heading', { name: 'Сайн байна уу, Номин.' })).toBeVisible();
        await expect(page.getByText('Б. Энхжинтэй дахин холбогдох', { exact: true })).toBeVisible();
        await expect(page.getByRole('group', { name: 'Өнөөдрийн идэвх' })).toContainText('дуудлага');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        mkdirSync('output/workday', { recursive: true });
        await page.screenshot({ path: `output/workday/${compact ? 'compact' : 'desktop'}-today.png`, fullPage: true });
        await page.getByLabel('AI туслахад өгөх даалгавар', { exact: true }).fill('Өнөөдрийн ажлыг эрэмбэлэхэд туслаач.');
        await page.getByRole('button', { name: 'AI туслахад нээх', exact: true }).click();
        const panel = page.getByRole('complementary', { name: 'AI туслах', exact: true });
        await expect(panel.getByRole('textbox', { name: 'AI туслахад бичих' })).toHaveValue('Өнөөдрийн ажлыг эрэмбэлэхэд туслаач.');
        await panel.getByRole('button', { name: 'Хаах', exact: true }).click();
        await page.getByRole('link', { name: 'Хурлын бэлтгэл нээх', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Лхагва гарагийн хурал' })).toBeVisible();
        // Бүтэн тайлан: бүх хэсэг нэг хуудсанд (алхамчилсан горимыг тусдаа тест шалгана).
        await page.getByRole('button', { name: 'Бүтэн тайлан', exact: true }).click();
        await page.getByRole('button', { name: 'Дууссан ажлаас оруулах (1)' }).click();
        await page.getByLabel('Саад, шийдэх зүйл', { exact: true }).fill('Төлбөрийн нөхцөлийг батлуулах шаардлагатай.');
        await page.getByLabel('Дараагийн алхам', { exact: true }).fill('Пүрэв гарагт саналаа илгээх.');
        await expect(page.getByRole('button', { name: 'Дараагийн хурал', exact: true })).toBeDisabled();
        await expect(page.getByRole('button', { name: 'Хуулах', exact: true })).toBeDisabled();
        await page.getByRole('button', { name: 'Тайланд оруулах', exact: true }).click();
        await expect(page.getByText('Таны шинэчлэл хадгалагдсан.')).toBeVisible();
        await expect(page.locator('article')).toContainText('Харилцагчид үнийн санал хүргүүлсэн');
        await page.reload();
        await expect(page.getByLabel('Саад, шийдэх зүйл', { exact: true })).toHaveValue('Төлбөрийн нөхцөлийг батлуулах шаардлагатай.');
        await page.getByRole('button', { name: 'Хуулах', exact: true }).click();
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        expect(copied).toContain('Лхагва гарагийн хурал');
        expect(copied).toContain('Пүрэв гарагт саналаа илгээх.');
        expect(copied).toContain('Санхүүгийн эрх шаардлагатай'.toLowerCase());
        expect(copied).toContain('Өмнөх 9 · +9 (+100%)');
        expect(copied).toContain('Шилжилт: 50% (өмнөх 33.3%)');
        expect(copied).toContain('Гэрээлэлт: 11.1% (өмнөх 0%)');
        expect(copied).toContain('Нэг лидийн өртөг: 16,667₮');
        expect(copied).toContain('Google Ads: 0 лид');
        expect(copied).toContain('Болсон уулзалт: Өмнөх 1 · +2 (+200%)');
        expect(copied).toContain('Орон сууц: 1 гэрээ');
        expect(copied).toContain('Дууссан кампанит ажил: Өмнөх 1 · 0 (0%)');
        expect(copied).toContain('Дууссан контент: Өмнөх 0 · +1');
        await expect(page.getByRole('heading', { name: 'Болсон уулзалтын төрөл', exact: true })).toBeVisible();
        // ERP экспортоос: долоо хоногийн гэрээ, мөнгөн орлого, давхрын зураглал.
        await expect(page.getByRole('heading', { name: 'Гэрээ, үлдэгдэл, давхрын зураглал', exact: true })).toBeVisible();
        const weekContracts = page.getByRole('region', { name: 'Энэ долоо хоногийн гэрээ' });
        await expect(weekContracts.getByRole('row')).toHaveCount(4);
        await expect(page.getByText('Мөнгөн орлого (ERP)', { exact: true })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Б1 блокийн давхрын зураглал' })).toBeVisible();
        await expect(page.getByText(/оны үндсэн төсөв$/)).toBeVisible();
        const meta = page.getByRole('region', { name: 'Meta Ads Manager' });
        await expect(meta.getByText('300.38 USD', { exact: true })).toBeVisible();
        await expect(page.getByRole('region', { name: 'CallPro дуудлага' }).getByText(/Алдсан дуудлага их цаг: 12:00 \(3\)/)).toBeVisible();
        // Facebook хуудас API-аар холбогдсон (холболтын төлөв) — хуудасны экспорт дутуу гэж тооцохгүй.
        await expect(page.getByText(/Экспорт оруулаагүй: Масс SMS\./)).toBeVisible();
        await expect(page.getByText('Facebook хуудас: API-аар (дээрх хуудасны үзүүлэлт).', { exact: true })).toBeVisible();
        expect(copied).toContain('Энэ долоо хоног: 3 гэрээ');
        expect(copied).toContain('Б1 блок орон сууц: гэрээтэй');
        const products = page.getByRole('region', { name: 'Гэрээний бүтээгдэхүүний задаргаа' });
        await expect(products.getByRole('rowheader', { name: 'Орон сууц', exact: true })).toBeVisible();
        const agenda = copied.split('1. Борлуулалт')[0];
        expect(agenda).toContain('Хурлаар шийдэх');
        expect(agenda).toContain('Эзэнгүй 3 лид');
        expect(agenda).toContain('Номин: Төлбөрийн нөхцөлийг батлуулах шаардлагатай.');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (!compact) {
            await page.getByRole('button', { name: 'Танилцуулах', exact: true }).click();
            // Суулгасан Chrome-ийн headless горим (E2E_BROWSER_CHANNEL=chrome) бүтэн дэлгэцийг зөвшөөрдөггүй («not granted»):
            // тэр үед хуудас PDF / хэвлэх рүү чиглүүлэх анхааруулга гаргах ёстой. Зөвшөөрсөн хөтөчид танилцуулга нээгдэж хаагдана.
            const fullscreen = page.locator('article:fullscreen');
            const refused = page.getByText('Бүтэн дэлгэц нээгдсэнгүй. PDF / хэвлэх үйлдлийг ашиглана уу.');
            await expect(fullscreen.or(refused)).toBeVisible();
            if (await fullscreen.count()) {
                await page.getByRole('button', { name: 'Танилцуулгыг хаах', exact: true }).click();
                await expect(fullscreen).toHaveCount(0);
            }
        }
        await page.screenshot({ path: `output/workday/${compact ? 'compact' : 'desktop'}-weekly.png`, fullPage: true });
        expect(state.writes).toBe(1);
        expect(state.errors).toEqual([]);
        if (!compact) {
            await page.emulateMedia({ media: 'print' });
            await page.setViewportSize({ width: 688, height: 1050 });
            await expect(page.locator('[data-sonner-toaster]')).toBeHidden();
            const printedChannels = page.getByRole('region', { name: 'Маркетингийн сувгийн KPI' });
            await expect.poll(() => printedChannels.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
            await expect.poll(() => printedChannels.evaluate(element => {
                const bounds = element.getBoundingClientRect();
                return [...element.querySelectorAll('th, td')].every(cell => {
                    const rect = cell.getBoundingClientRect();
                    return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
                });
            })).toBe(true);
            await page.pdf({ path: 'output/workday/weekly-review.pdf', format: 'A4', printBackground: true });
            await page.emulateMedia({ media: 'screen' });
            await page.setViewportSize({ width: 1440, height: 1050 });
        }
        await page.getByRole('link', { name: 'Лидийн эх сурвалж, хөрвөлт дэлгэрэнгүй', exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`/marketing/performance\\?from=${range.from}&to=${range.to}$`));
        await expect(page.getByLabel('Эхлэх өдөр', { exact: true })).toHaveValue(range.from);
        await expect(page.getByLabel('Дуусах өдөр', { exact: true })).toHaveValue(range.to);
        const channels = page.getByRole('region', { name: 'Маркетингийн сувгийн KPI' });
        const facebook = channels.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Facebook', exact: true }) });
        await expect(facebook.getByRole('cell').last()).toHaveText('10,000 ₮');
        const google = channels.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Google Ads', exact: true }) });
        await expect(google).toBeVisible();
        await expect(google.getByRole('cell').first()).toHaveText('0');
        await expect(google.getByRole('cell').nth(4)).toHaveText('180,000 ₮');
        await expect(google.getByRole('cell').last()).toHaveText('—');
        await page.goto(`/marketing?from=${range.from}&to=${range.to}&tab=department`);
        await expect(page.getByRole('button', { name: 'Албаны KPI', exact: true })).toHaveAttribute('aria-pressed', 'true');
        const department = page.getByRole('region', { name: 'Маркетингийн албаны KPI', exact: true });
        await expect(department.getByRole('heading', { name: 'Албаны KPI · 6 шалгуур', exact: true })).toBeVisible();
        await expect(department.getByText('Жин 40%', { exact: true })).toBeVisible();
        await expect(department.getByText('Жин 25%', { exact: true })).toBeVisible();
        await expect(department.getByText('Жин 5%', { exact: true })).toHaveCount(2);
        await expect(page.getByLabel('Эхлэх өдөр', { exact: true })).toHaveValue(range.from);
        await department.getByText('Тохируулах шалгуур', { exact: false }).first().click();
        await expect(department.getByText('Qualified Lead-ийн шалгуур ба баталгаажуулах бүртгэл тодорхойгүй.', { exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `output/workday/${compact ? 'compact' : 'desktop'}-department-kpi.png`, fullPage: true });
        await page.goto('/dashboard/ai-assistant');
        await expect(page.getByRole('heading', { name: 'Өнөөдөр юуг хамт хийх вэ?' })).toBeVisible();
        await expect(page.getByRole('textbox', { name: 'AI туслахад бичих', exact: true })).toBeVisible();
        await expect(page.getByRole('textbox', { name: 'AI туслахад бичих', exact: true })).toHaveCSS('outline-style', 'none');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: `output/workday/${compact ? 'compact' : 'desktop'}-ai.png`, fullPage: true });
        await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
        await expect(page.getByRole('button', { name: 'Нэгдсэн тайлан', exact: true })).toHaveCSS('color', 'rgb(199, 204, 214)');
        await page.screenshot({ path: `output/workday/${compact ? 'compact' : 'desktop'}-ai-dark.png`, fullPage: true, animations: 'disabled' });
    });
}

test('алдаатай эх үүсвэрийг тэг гэж үзүүлэхгүй, шинэчлээд сэргээнэ', async ({ page }) => {
    const state = await setup(page);
    state.failure = true;
    await page.goto('/dashboard/weekly?track=sales&step=overview');
    await expect(page.getByText('Борлуулалтын мэдээлэл түр боломжгүй. Шинэчлэх товчоор дахин оролдоно уу.')).toBeVisible();
    state.failure = false;
    await page.getByRole('button', { name: 'Шинэчлэх', exact: true }).click();
    await expect(page.getByText('Гэрээний бүртгэлтэй дүн', { exact: true })).toBeVisible();
    expect(state.errors).toEqual([]);
});

test('удирдлага менежер, огноо, сарын төлөвлөгөөг «Гараар нөхөх» алхам дотроос өөр хуудас руу явалгүй оруулна', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1050 });
    const state = await setup(page);
    Object.assign(state, { office: true, hubContracts: true });
    await page.goto('/dashboard/weekly?track=sales&step=manual');
    const steps = page.getByRole('navigation', { name: 'Борлуулалтын тайлан: алхмууд' });
    await expect(steps.getByRole('button', { name: /Гараар нөхөх/ })).toContainText('гараар нөхөх зүйл байна');
    const manual = page.getByRole('region', { name: 'Гараар нөхөх' });
    // Хадгалах товчны ачааллын дүрс ч `role="status"` — нөхөх зүйлийн мэдэгдлийг текстээр нь сонгоно.
    const manualStatus = manual.getByRole('status').filter({ hasText: 'Нөхөх зүйл' });
    await expect(manualStatus).toContainText('Нөхөх зүйл: менежергүй 2 гэрээ, огноогүй 1 гэрээ.');
    await expect(manual.getByRole('link', { name: 'Огноогүй гэрээ' })).toHaveAttribute('href', '/dashboard/contracts?filter=undated');
    const rows = manual.getByRole('list', { name: 'Менежергүй гэрээ' }).getByRole('listitem');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('Энэ долоо хоног');
    mkdirSync('output/workday', { recursive: true });
    await page.screenshot({ path: 'output/workday/desktop-weekly-steps-manual.png', fullPage: true });

    await expect(manual.getByRole('button', { name: 'Б1-53, E2: менежер хадгалах' })).toBeDisabled();
    await manual.getByRole('combobox', { name: 'Б1-53, E2: менежер' }).selectOption('Номин.Менежер');
    await manual.getByRole('button', { name: 'Б1-53, E2: менежер хадгалах' }).click();
    // Хадгалсан гэрээ жагсаалтаас гарч, үлдсэн тоо шинэчлэгдэнэ.
    await expect(manualStatus).toContainText('Нөхөх зүйл: менежергүй 1 гэрээ, огноогүй 1 гэрээ.');
    await expect(rows).toHaveCount(1);
    expect(state.managerWrites).toEqual([{ id: 'c-53', sales_manager: 'Номин.Менежер' }]);

    // Огноогүй гэрээ: огноог мөр дээр нь сонгож, баталгаажуулаад хадгална (нэг удаа оруулдаг).
    const undated = manual.getByRole('list', { name: 'Огноогүй гэрээ' }).getByRole('listitem');
    await expect(undated).toHaveCount(1);
    await manual.getByLabel('Б1-76 (01): захиалга өгсөн огноо').fill(range.from);
    await manual.getByRole('button', { name: 'Б1-76 (01): огноо хадгалах' }).click();
    const confirm = page.getByRole('dialog').filter({ hasText: `Б1-76 (01): огноог ${range.from} гэж хадгалах уу?` });
    await expect(confirm).toContainText('Хадгалсны дараа солихгүй.');
    await confirm.getByRole('button', { name: 'Хадгалах', exact: true }).click();
    await expect(manual.getByRole('list', { name: 'Огноогүй гэрээ' })).toHaveCount(0);
    await expect(manual.getByText('Огноогүй амьд гэрээ алга.')).toBeVisible();
    expect(state.managerWrites[1]).toEqual({ id: 'c-54', order_date: range.from });

    // Сарын төлөвлөгөө: хүснэгт алхам дотор нээгдэнэ. Хадгалаагүй өөрчлөлттэй бол өөр алхам руу шилжихгүй.
    await manual.getByRole('button', { name: 'Төлөвлөгөө засах', exact: true }).click();
    const plan = manual.getByRole('form', { name: /сарын төлөвлөгөө, гүйцэтгэл$/ });
    await expect(plan.getByRole('textbox', { name: 'Б1 блок Гэрээний төлөвлөгөө' })).toHaveValue('900,000,000');
    await plan.getByRole('textbox', { name: 'Б2 блок Гэрээний төлөвлөгөө' }).fill('600000000');
    await plan.getByRole('textbox', { name: 'Б1 блок Гэрээний тооны төлөвлөгөө' }).fill('4');
    await expect(plan.getByRole('cell', { name: 'Нийт Гэрээний төлөвлөгөө' })).toContainText('1,500,000,000');
    await page.screenshot({ path: 'output/workday/desktop-weekly-steps-manual-plan.png', fullPage: true });
    await page.getByRole('button', { name: 'Дараах: Тоон тойм', exact: true }).click();
    await expect(page.getByText('Төлөвлөгөөний өөрчлөлтөө эхлээд «Хадгалах» эсвэл «Болих» дарна уу.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Гараар нөхөх', exact: true })).toBeVisible();
    await plan.getByRole('button', { name: 'Хадгалах', exact: true }).click();
    await expect(page.getByText('Төлөвлөгөө, гүйцэтгэл хадгалагдлаа')).toBeVisible();
    await expect(plan).toHaveCount(0);
    expect(state.planWrites).toEqual([{ shopId, year: Number(range.to.slice(0, 4)), months: [{ month: Number(range.to.slice(5, 7)), expectedRevision: 2,
        block_amounts: { b1: { contract_count_target: 4 }, b2: { target_amount: 600000000 } } }] }]);
    // Бүгд нөхөгдсөн: менежергүй нэг гэрээ л үлдсэн.
    await expect(manualStatus).toContainText('Нөхөх зүйл: менежергүй 1 гэрээ.');
    await expect(manual.getByText(/Төлөвлөгөө орсон: гэрээний тоо, гэрээний дүн\./)).toBeVisible();
    await page.getByRole('button', { name: 'Дараах: Тоон тойм', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Тоон тойм', exact: true })).toBeFocused();
    expect(state.errors).toEqual([]);
});

test('ханшгүй зардалтай хурлын тайлан өртгийг таамаглахгүй', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const state = await setup(page);
    state.missingFx = true;
    await page.goto('/dashboard/weekly?view=full');
    const cost = page.getByText('Нэг лидийн өртөг', { exact: true }).locator('..');
    await expect(cost.locator('dd').first()).toHaveText('—');
    await expect(cost).toContainText('Ханш дутуу · өртөг тооцоогүй');
    const agenda = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Энэ хурлаар шийдэх', exact: true }) });
    await expect(agenda).toContainText('Ханшгүй 1 зардал');
    await page.getByRole('button', { name: 'Хуулах', exact: true }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain('Нэг лидийн өртөг: тооцох боломжгүй');
    expect(copied).not.toContain('Нэг лидийн өртөг: 0₮');
    expect(copied.split('1. Борлуулалт')[0]).toContain('Ханшгүй 1 зардал');
    expect(state.errors).toEqual([]);
});

test('хурлын тайланг алхам алхмаар бэлдэж, алхам бүрт зөвхөн өөрийн хэсгийг харуулна', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1050 });
    const state = await setup(page);
    await page.goto('/dashboard/weekly');
    const salesSteps = page.getByRole('navigation', { name: 'Борлуулалтын тайлан: алхмууд' });
    await expect(salesSteps.getByRole('button')).toHaveText([/ERP мэдээлэл оруулах/, /Гараар нөхөх/, /Тоон тойм/, /Гэрээ, үлдэгдэл/, /Лидийн эх сурвалж/, /Сарын ажлын төлөвлөгөө/, /Нэмэлт слайд/, /Миний шинэчлэл/, /Шалгаад татах/]);
    // Эхний алхам: ERP-ийн файл. Хуучин файлыг нэрлэж, оруулах хуудас руу нь холбоно; тайлангийн тоо дараагийн алхмаас.
    await expect(page.getByRole('heading', { name: 'ERP мэдээлэл оруулах', exact: true })).toBeVisible();
    const files = page.getByRole('region', { name: 'ERP мэдээлэл оруулах' });
    await expect(files.getByRole('status')).toContainText('Шинэ файл хэрэгтэй: ERP бүтээгдэхүүний экспорт.');
    await expect(files.getByRole('link', { name: /Файл оруулах.*ERP бүтээгдэхүүний экспорт/ })).toHaveAttribute('href', '/dashboard/reports/erp');
    // Гэрээний HUB импортыг сервер менежерт зөвшөөрдөггүй тул холбоос биш, хэн оруулахыг хэлнэ.
    await expect(files.getByRole('link', { name: /Гэрээний жагсаалт/ })).toHaveCount(0);
    await expect(files.getByText('Файлыг удирдлага (импортын эрхтэй хүн) оруулна.')).toBeVisible();
    await expect(page.getByText('Гэрээний бүртгэлтэй дүн', { exact: true })).toHaveCount(0);
    await expect(salesSteps.getByRole('button', { name: /ERP мэдээлэл оруулах/ })).toContainText('шинэ файл хэрэгтэй');
    mkdirSync('output/workday', { recursive: true });
    await page.screenshot({ path: 'output/workday/desktop-weekly-steps-files.png', fullPage: true });
    // Хоёр дахь алхам: файлд байдаггүй зүйлс. Энэ төсөл гэрээг ERP-ийн экспортоос уншдаг тул менежер, огноог гараар нөхөхгүй.
    await page.getByRole('button', { name: 'Дараах: Гараар нөхөх', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Гараар нөхөх', exact: true })).toBeFocused();
    await expect(page).toHaveURL(/\?track=sales&step=manual$/);
    const manual = page.getByRole('region', { name: 'Гараар нөхөх' });
    await expect(manual.getByRole('status')).toContainText('Гараар нөхөх зүйл алга.');
    await expect(manual.getByText('Энэ төсөлд гэрээний менежер ERP-ийн гэрээний экспортоос ирдэг.')).toBeVisible();
    await expect(manual.getByRole('list', { name: 'Менежергүй гэрээ' })).toHaveCount(0);
    await expect(manual.getByText('Төлөвлөгөө, гүйцэтгэлийг удирдлага (супер админ) оруулна.')).toBeVisible();
    await page.getByRole('button', { name: 'Дараах: Тоон тойм', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Тоон тойм', exact: true })).toBeFocused();
    // Хуучин файлтай алхмыг үзсэн төдийгөөр «бөглөсөн» гэж тэмдэглэхгүй.
    await expect(salesSteps.getByRole('button', { name: /ERP мэдээлэл оруулах/ })).not.toContainText('бөглөсөн');
    await expect(page.getByText('Гэрээний бүртгэлтэй дүн', { exact: true })).toBeVisible();
    // Нэг алхамд нэг хэсэг: гэрээний дэлгэрэнгүй, слайд татах товч дараагийн алхмуудад.
    await expect(page.getByRole('region', { name: 'Энэ долоо хоногийн гэрээ' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Борлуулалтын слайд', exact: true })).toHaveCount(0);
    mkdirSync('output/workday', { recursive: true });
    await page.screenshot({ path: 'output/workday/desktop-weekly-steps.png', fullPage: true });
    await page.getByRole('button', { name: 'Дараах: Гэрээ, үлдэгдэл', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Гэрээ, үлдэгдэл', exact: true })).toBeFocused();
    await expect(page.getByRole('region', { name: 'Энэ долоо хоногийн гэрээ' })).toBeVisible();
    await expect(page).toHaveURL(/\?track=sales&step=contracts$/);
    await expect(salesSteps.getByRole('button', { name: /Тоон тойм/ })).toContainText('бөглөсөн');

    // Сарын ажлын төлөвлөгөө: ажил нэмж, хариуцагчтай нь харна (илтгэлийн слайдын эх сурвалж).
    await salesSteps.getByRole('button', { name: /Сарын ажлын төлөвлөгөө/ }).click();
    await expect(page).toHaveURL(/\?track=sales&step=workplan$/);
    await page.getByLabel('Шинэ ажлын нэр').fill('Showroom тохижуулах');
    await page.getByRole('group', { name: 'Шинэ ажлын хариуцагч' }).getByRole('button', { name: 'Бүх баг', exact: true }).click();
    await page.getByRole('button', { name: 'Ажил нэмэх', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: 'Showroom тохижуулах: хийгдсэн' })).not.toBeChecked();
    await expect(page.getByText('0/1')).toBeVisible();
    await page.screenshot({ path: 'output/workday/desktop-weekly-steps-workplan.png', fullPage: true });
    await salesSteps.getByRole('button', { name: /Миний шинэчлэл/ }).click();
    await page.getByLabel('Хийсэн ажил', { exact: true }).fill('Гурван гэрээ байгуулсан.');
    // Хадгалаагүй шинэчлэлтэй бол өөр алхам руу шилжиж бичвэрээ алдахгүй.
    await page.getByRole('button', { name: 'Дараах: Шалгаад татах', exact: true }).click();
    await expect(page.getByText('Шинэчлэлээ эхлээд «Тайланд оруулах» эсвэл «Болих» дарна уу.')).toBeVisible();
    await expect(page.getByLabel('Хийсэн ажил', { exact: true })).toHaveValue('Гурван гэрээ байгуулсан.');
    await page.getByRole('button', { name: 'Тайланд оруулах', exact: true }).click();
    await expect(page.getByText('Таны шинэчлэл хадгалагдсан.')).toBeVisible();
    await page.getByRole('button', { name: 'Дараах: Шалгаад татах', exact: true }).click();

    const finish = page.getByRole('region', { name: 'Шалгаад татах' });
    await expect(finish).toContainText('Эзэнгүй 3 лид');
    await expect(finish).toContainText('Гурван гэрээ байгуулсан.');
    await page.screenshot({ path: 'output/workday/desktop-weekly-steps-finish.png', fullPage: true });
    const salesDownload = page.waitForEvent('download');
    await finish.getByRole('button', { name: 'Борлуулалтын слайд', exact: true }).click();
    expect((await salesDownload).suggestedFilename()).toBe(`Vertmon · Туршилтын өгөгдөл - Борлуулалт - Лхагва ${meetingDate}.pptx`);

    // Маркетингийн тайлан өөрийн алхмуудтай; борлуулалтын хэлэлцэх асуудал орохгүй.
    await page.getByRole('button', { name: 'Маркетингийн тайлан', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Контент төлөвлөгөө', exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\?track=marketing&step=content$/);
    const marketingSteps = page.getByRole('navigation', { name: 'Маркетингийн тайлан: алхмууд' });
    await expect(marketingSteps.getByRole('button')).toHaveText([/Контент төлөвлөгөө/, /Суваг, төсөв/, /Нэмэлт слайд/, /Миний шинэчлэл/, /Шалгаад татах/]);
    await marketingSteps.getByRole('button', { name: /Шалгаад татах/ }).click();
    await expect(finish).not.toContainText('Эзэнгүй 3 лид');
    await expect(finish.getByRole('button', { name: 'Маркетингийн слайд', exact: true })).toBeVisible();
    await expect(finish.getByRole('button', { name: 'Борлуулалтын слайд', exact: true })).toHaveCount(0);

    // Бүтэн тайлан (танилцуулах, хэвлэх) хэвээр; дахин ачаалахад харагдац хадгалагдана.
    await finish.getByRole('button', { name: 'Бүтэн тайлан · хэвлэх', exact: true }).click();
    await expect(page.getByRole('button', { name: 'PDF / хэвлэх', exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\?view=full$/);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Энэ хурлаар шийдэх', exact: true })).toBeVisible();
    await page.goto('/dashboard/weekly?track=marketing&step=channels');
    await expect(page.getByRole('heading', { name: 'Суваг, төсөв', exact: true })).toBeVisible();
    expect(state.errors).toEqual([]);
});

const pptxText = async (path: string) => {
    const zip = await JSZip.loadAsync(readFileSync(path));
    const slides = await Promise.all(Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).map(name => zip.file(name)!.async('string')));
    return { text: slides.join(' '), media: Object.keys(zip.files).filter(name => name.startsWith('ppt/media/') && !name.endsWith('/')) };
};

test('маркетинг өөрийн контент төлөвлөгөөгөөр, борлуулалтаас тусдаа слайд гаргана', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1050 });
    const state = await setup(page);
    await page.goto('/dashboard/weekly?view=full');
    // Маркетингийн контент: төлөвлөх → постер хавсаргах → нийтэлсэн.
    const plan = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Маркетинг — контент төлөвлөгөө ба гүйцэтгэл', exact: true }) });
    await expect(plan).toContainText('Энэ долоо хоногт контент төлөвлөөгүй.');
    await plan.getByRole('button', { name: 'Контент нэмэх', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Шинэ контент' });
    await dialog.getByPlaceholder('Контентын гарчиг').fill('Онцлох орон сууц: 201 мкв 5 өрөө');
    await dialog.getByLabel('Огноо', { exact: true }).fill(range.from);
    await dialog.getByLabel('Хариуцагч', { exact: true }).fill('Анужин');
    await dialog.locator('input[type=file]').setInputFiles({ name: 'poster.png', mimeType: 'image/png', buffer: PNG });
    await expect(dialog.getByRole('img', { name: 'Зураг 1' })).toBeVisible();
    mkdirSync('output/workday', { recursive: true });
    await page.screenshot({ path: 'output/workday/desktop-weekly-content-dialog.png' });
    await dialog.getByRole('button', { name: 'Үүсгэх', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(state.content[0]).toMatchObject({ status: 'planned', assigned_to: 'Анужин', image_paths: [...state.media.keys()] });
    await plan.getByLabel('Онцлох орон сууц: 201 мкв 5 өрөө — төлөв').selectOption('published');
    await expect.poll(() => state.content[0].status).toBe('published');
    await expect(plan.getByText('Төлөвлөгөөний 100%')).toBeVisible();
    await plan.screenshot({ path: 'output/workday/desktop-weekly-content-plan.png' });

    // Facebook хуудасны долоо хоногийн органик үзүүлэлт хадгалсан insights-аас.
    const channelsSection = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Суваг: Page, Instagram, Ads, CallPro, SMS · төсөв', exact: true }) });
    await expect(channelsSection.getByLabel('Холболтын төлөв')).toContainText('Instagram');
    await expect(channelsSection).toContainText('Туршилтын хуудас');
    await expect(channelsSection).toContainText('7,000');
    await expect(channelsSection).toContainText('+1,400 (+25%)');
    await expect(channelsSection).toContainText('Онцлох орон сууц — Facebook пост');
    await channelsSection.getByText('Туршилтын хуудас', { exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]').screenshot({ path: 'output/workday/desktop-weekly-facebook.png' });
    // Instagram: хуудастай нэг хүсэлтээр, өөрийн карт.
    const instagramCard = channelsSection.getByRole('region', { name: 'Instagram' });
    await expect(instagramCard).toContainText('@turshilt_ig');
    await expect(instagramCard).toContainText('2,100');
    await expect(instagramCard).toContainText('+350 (+20%)');
    await expect(instagramCard).toContainText('Reel — 5 өрөө байрны танилцуулга');
    await instagramCard.screenshot({ path: 'output/workday/desktop-weekly-instagram.png' });
    // Meta зар: слайдтай ижил кампанит ажлын хүснэгт (хаалттай, дарж нээнэ).
    const metaCard = channelsSection.getByRole('region', { name: 'Meta Ads Manager' });
    await metaCard.getByText('Кампанит ажлын хүснэгт (1 мөр)', { exact: true }).click();
    await expect(metaCard.getByRole('region', { name: 'Задаргаа: Кампанит ажил' })).toContainText('[Block contents] 201 мкв 5 өрөө');
    await metaCard.screenshot({ path: 'output/workday/desktop-weekly-meta-ads.png' });

    // Сувгийн дэлгэцийн зураг нэмэлт слайдаар.
    const extra = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Дэлгэцийн зураг, нэмэлт слайд', exact: true }) });
    await extra.getByRole('button', { name: 'Слайд нэмэх', exact: true }).click();
    const slideDialog = page.getByRole('dialog', { name: 'Слайд нэмэх' });
    await slideDialog.getByLabel('Гарчиг', { exact: true }).fill('CallPro — алдсан дуудлага');
    await slideDialog.getByLabel('Тайлбар, дүгнэлт', { exact: true }).fill('Алдсан дуудлага 12:00 цагт төвлөрсөн.');
    await slideDialog.getByRole('button', { name: 'Хадгалах', exact: true }).click();
    await expect(slideDialog).toBeHidden();
    await expect(extra.getByRole('heading', { name: 'CallPro — алдсан дуудлага', exact: true })).toBeVisible();

    const marketingDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Маркетингийн слайд', exact: true }).click();
    const marketingFile = await marketingDownload;
    expect(marketingFile.suggestedFilename()).toBe(`Vertmon · Туршилтын өгөгдөл - Маркетинг - Лхагва ${meetingDate}.pptx`);
    await marketingFile.saveAs('output/workday/weekly-marketing.pptx');
    const marketingDeck = await pptxText('output/workday/weekly-marketing.pptx');
    for (const needle of ['МАРКЕТИНГИЙН АЛБА', 'Контент төлөвлөгөө ба гүйцэтгэл', 'Онцлох орон сууц: 201 мкв 5 өрөө', 'CallPro — алдсан дуудлага', 'Сувгийн экспорт', 'Meta зар — долоо хоногийн тойм', 'Өмнөх 7 хоног 250 USD · +50.38 (+20.2%)', 'Meta зар — кампанит ажлаар', '[Block contents] 201 мкв 5 өрөө', 'Төсөв ба зарцуулалт',
        'Туршилтын хуудас — долоо хоногийн үзүүлэлт', 'Энэ долоо хоногт нийтэлсэн пост', 'Онцлох орон сууц — Facebook пост', '70,662',
        'Холболтын төлөв', '@turshilt_ig — долоо хоногийн үзүүлэлт', 'Энэ долоо хоногт Instagram-д нийтэлсэн пост', 'Reel — 5 өрөө байрны танилцуулга', '12,345']) {
        expect(marketingDeck.text).toContain(needle);
    }
    expect(marketingDeck.text).not.toContain('ачаалж чадсангүй');
    // Бүртгэлгүй сарын зарцуулалт «—», хэзээ ч «0 ₮» биш.
    expect(marketingDeck.text).not.toContain('>0 ₮<');
    for (const needle of ['Энэ долоо хоногийн гэрээ', 'Лидийн эх сурвалж', 'Менежерт шилжсэн', 'Эзэнгүй 3 лид']) expect(marketingDeck.text).not.toContain(needle);
    expect(marketingDeck.media).toHaveLength(1);
    await expect(page.getByText('Маркетингийн слайд (.pptx) татагдлаа')).toBeVisible();

    const salesDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Борлуулалтын слайд', exact: true }).click();
    const salesFile = await salesDownload;
    expect(salesFile.suggestedFilename()).toBe(`Vertmon · Туршилтын өгөгдөл - Борлуулалт - Лхагва ${meetingDate}.pptx`);
    await salesFile.saveAs('output/workday/weekly-sales.pptx');
    const salesDeck = await pptxText('output/workday/weekly-sales.pptx');
    for (const needle of ['Борлуулалтын тойм', 'Энэ долоо хоногийн гэрээ', 'Орон сууцны үлдэгдэл — Б1 блок', 'Лидийн эх сурвалж, хөрвөлт', 'Эзэнгүй 3 лид']) expect(salesDeck.text).toContain(needle);
    for (const needle of ['Контент төлөвлөгөө', 'Онцлох орон сууц', 'CallPro — алдсан дуудлага', 'Сувгийн экспорт', 'долоо хоногийн үзүүлэлт']) expect(salesDeck.text).not.toContain(needle);
    expect(salesDeck.media).toHaveLength(0);
    expect(state.errors).toEqual([]);
});

test('борлуулалтын албаны загварын слайд: албаны дараалал, брэнд, мөнгөн урсгалгүй', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1050 });
    // Fixture GoTrue Supabase Realtime-ийг дуурайдаггүй (501) — хуудас realtime-гүйгээр ажиллана (contracts-hub.spec.ts-тэй ижил).
    const realtimeNoise = /WebSocket connection to 'ws:\/\/127\.0\.0\.1:\d+\/realtime\/v1\/websocket/;
    const consoleErrors: string[] = [];
    page.on('console', message => { if (message.type() === 'error' && !realtimeNoise.test(message.text())) consoleErrors.push(message.text()); });
    const state = await setup(page);
    await page.goto('/dashboard/weekly?view=full');
    const button = page.getByRole('button', { name: 'Борлуулалт (албаны загвар)', exact: true });
    // Сарын ажлын төлөвлөгөө: ажил нэмж, хариуцагч оноож, хийгдсэн гэж чеклэнэ — илтгэлд эхний үсэг, ✓-тэй гарна.
    const workPlan = page.locator('section', { has: page.getByRole('heading', { name: /бусад ажлын төлөвлөгөө/ }) });
    await workPlan.getByLabel('Шинэ ажлын нэр').fill('Хаалганд tag байршуулах');
    await workPlan.getByRole('group', { name: 'Шинэ ажлын хариуцагч' }).getByRole('button', { name: 'Хонгорзул', exact: true }).click();
    await workPlan.getByRole('button', { name: 'Ажил нэмэх' }).click();
    await workPlan.getByRole('checkbox', { name: 'Хаалганд tag байршуулах: хийгдсэн' }).click();
    await expect(workPlan.getByRole('checkbox', { name: 'Хаалганд tag байршуулах: хийгдсэн' })).toBeChecked();
    await expect(workPlan.getByText('1/1')).toBeVisible();
    await expect(button).toBeEnabled();
    const download = page.waitForEvent('download');
    await button.click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`Vertmon · Туршилтын өгөгдөл - Борлуулалт (албаны загвар) - Лхагва ${meetingDate}.pptx`);
    mkdirSync('output/workday', { recursive: true });
    await file.saveAs('output/workday/weekly-sales-team.pptx');
    await expect(page.getByText('Борлуулалтын албаны загварын слайд (.pptx) татагдлаа')).toBeVisible();
    const deck = await pptxText('output/workday/weekly-sales-team.pptx');
    const month = Number(range.to.slice(5, 7));
    for (const needle of [`${range.to.slice(0, 4)} оны ${range.from.slice(5).replace('-', '.')}-${range.to.slice(5).replace('-', '.')} хүртэлх тайлан`,
        'ЯРИГДАЖ БУЙ ГЭРЭЭНИЙ ДЭЛГЭРЭНГҮЙ', '312,498,000₮', `${month}-Р САР ЗАХИАЛГЫН ГЭРЭЭНИЙ ДЭЛГЭРЭНГҮЙ`, 'Дулаан зогсоол', 'Орон сууц',
        `${month}-Р САРЫН БОРЛУУЛАЛТЫН ТӨЛӨВЛӨГӨӨ, ГҮЙЦЭТГЭЛ`, '2,245,776,000', '2,195,395,000', '98%', 'Мөнгөн урсгалыг санхүүгийн эрхтэй ажилтан харна.',
        'БОРЛУУЛАЛТЫН АЛБА-ТООН МЭДЭЭЛЭЛ', 'НИЙТ УУЛЗАЛТЫН ДЭЛГЭРЭНГҮЙ', 'Ойрхон амьдардаг', 'ДАВХРЫН ЗУРАГЛАЛ — ТУРШИЛТ Б1 БЛОК',
        `${range.to.slice(0, 4)} ОНЫ БОРЛУУЛАЛТЫН ТӨЛӨВЛӨГӨӨ, ГҮЙЦЭТГЭЛ`, `${month}-р сарын бусад ажлын төлөвлөгөө`, 'Анхаарал хандуулсанд баярлалаа.']) {
        expect(deck.text, needle).toContain(needle);
    }
    for (const needle of ['Хаалганд tag байршуулах', 'Хийгдсэн 1/1', '✓']) expect(deck.text, needle).toContain(needle);
    // Fixture-д сарын төлөвлөгөө Б1, Б2, зогсоолоор задарсан тул блок тус бүрийн слайд ба нийт дүнгийн слайд гарна (2026-12-01, `blockPlanSlides`).
    for (const needle of ['Б1 БЛОК', 'Б2 БЛОК', 'ДУЛААН ЗОГСООЛ', `${month}-Р САРЫН ГЭРЭЭНИЙ НИЙТ ТӨЛӨВЛӨГӨӨ`]) expect(deck.text, needle).toContain(needle);
    // Хуучин борлуулалтын илтгэлийн хэсэг, нэмэлт төлөвлөгөөгүй сарын мөр орохгүй.
    for (const needle of ['Борлуулалтын тойм', 'Энэ хурлаар шийдэх', 'Нэмэлт төлөвлөгөө:']) expect(deck.text).not.toContain(needle);
    // Нүүрний зураг, лого (брэнд) орно.
    expect(deck.media.length).toBeGreaterThanOrEqual(2);
    for (const path of ['/api/dashboard/reports/plan-performance', '/api/dashboard/reports/sales-activity', '/api/dashboard/reports/meeting-details',
        '/api/dashboard/reports/negotiations', '/api/dashboard/report-branding', '/api/dashboard/report-branding/media']) expect(state.requests).toContain(path);
    expect(state.errors).toEqual([]);
    expect(consoleErrors).toEqual([]);
});

test('тайлант хугацааг календараас сонгоно: борлуулалт, албаны загварын илтгэл тэр хугацаагаар, маркетинг хурлын 7 хоногоор', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1050 });
    const state = await setup(page);
    await page.goto('/dashboard/weekly?view=full');
    const picker = page.getByRole('group', { name: 'Тайлант хугацаа' });
    const start = picker.getByLabel('Эхлэх өдөр', { exact: true });
    const end = picker.getByLabel('Дуусах өдөр', { exact: true });
    await expect(start).toHaveValue(range.from);
    await expect(end).toHaveValue(range.to);
    await expect(page.getByText('Анхдагч: хурлын өмнөх Лхагва–Мягмар.')).toBeVisible();

    // Мягмар → Даваа, 14 хоног (хурал хоёр хоногийн дараа).
    const from = shiftReviewDate(meetingDate, -15);
    const to = shiftReviewDate(meetingDate, -2);
    await end.fill(to);
    await start.fill(from);
    await expect(page.getByText('Сонгосон хугацаа · 14 хоног.', { exact: false })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`\\?view=full&meeting=${meetingDate}&from=${from}&to=${to}$`));
    await expect(page.getByRole('heading', { name: `${from} — ${to}` })).toBeVisible();
    await expect(page.getByText(`Маркетинг: хурлын 7 хоног ${range.from} — ${range.to}`)).toBeVisible();
    await page.screenshot({ path: 'output/workday/desktop-weekly-period.png' });
    // Борлуулалтын эх сурвалж сонгосон хугацаагаар; маркетингийн суваг хурлын 7 хоногоор.
    await expect.poll(() => state.urls).toContain(`/api/dashboard/reports/weekly-sales?meetingDate=${meetingDate}&from=${from}&to=${to}`);
    await expect.poll(() => state.urls).toContain(`/api/dashboard/reports/operations?from=${from}&to=${to}`);
    await expect.poll(() => state.urls).toContain(`/api/dashboard/reports/weekly-manual?meetingDate=${meetingDate}&from=${from}&to=${to}`);
    expect(state.urls).toContain(`/api/marketing/channel-reports?from=${range.from}&to=${range.to}`);

    // Илтгэлийн нүүр сонгосон хугацаагаар; тоон мэдээлэл, уулзалтын дэлгэрэнгүйд хугацаа дамжина.
    const button = page.getByRole('button', { name: 'Борлуулалт (албаны загвар)', exact: true });
    await expect(button).toBeEnabled();
    const download = page.waitForEvent('download');
    await button.click();
    mkdirSync('output/workday', { recursive: true });
    await (await download).saveAs('output/workday/weekly-sales-team-period.pptx');
    const deck = await pptxText('output/workday/weekly-sales-team-period.pptx');
    expect(deck.text).toContain(`${to.slice(0, 4)} оны ${from.slice(5).replace('-', '.')}-${to.slice(5).replace('-', '.')} хүртэлх тайлан`);
    expect(state.urls).toContain(`/api/dashboard/reports/sales-activity?meeting=${meetingDate}&from=${from}&to=${to}`);
    expect(state.urls).toContain(`/api/dashboard/reports/meeting-details?meeting=${meetingDate}&from=${from}&to=${to}`);

    // Буруу хугацаа: тайлан өмнөх хугацаагаараа үлдэж, шалтгааныг бичнэ.
    await start.fill(shiftReviewDate(to, 1));
    await expect(page.getByText(`Эхлэх өдөр дуусах өдрөөс хойш байж болохгүй. Тайлан ${from} — ${to} хугацаагаар хэвээр.`)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`from=${from}&to=${to}$`));
    // Анхдагч руу буцна.
    await page.getByRole('button', { name: 'Лхагва–Мягмар болгох' }).click();
    await expect(page).toHaveURL(/\?view=full$/);
    await expect(start).toHaveValue(range.from);
    await expect(page.getByText('Анхдагч: хурлын өмнөх Лхагва–Мягмар.')).toBeVisible();
    // Хаягаар нээвэл сонгосон хугацаа сэргэнэ.
    await page.goto(`/dashboard/weekly?track=sales&step=overview&meeting=${meetingDate}&from=${from}&to=${to}`);
    await expect(page.getByRole('group', { name: 'Тайлант хугацаа' }).getByLabel('Эхлэх өдөр', { exact: true })).toHaveValue(from);
    await expect(page.getByText(`Маркетингийн хэсэг хурлын 7 хоногоор: ${range.from} — ${range.to}.`)).toBeVisible();
    await page.screenshot({ path: 'output/workday/desktop-weekly-period-steps.png' });
    expect(state.errors).toEqual([]);
});

test('хувийн эрхтэй хэрэглэгч нэгдсэн тайлан дуудахгүй', async ({ page }) => {
    const state = await setup(page, true);
    await page.goto('/dashboard/weekly?view=full');
    await expect(page.getByRole('heading', { name: 'Миний явц, хэлэлцэх зүйл' })).toBeVisible();
    expect(state.requests).not.toContain('/api/dashboard/reports/operations');
    expect(state.requests).not.toContain('/api/marketing/performance');
    expect(state.requests).not.toContain('/api/dashboard/weekly-slides');
    expect(state.requests).not.toContain('/api/dashboard/marketing/social-week');
    expect(state.requests).not.toContain('/api/dashboard/marketing/connections');
    await expect(page.getByRole('button', { name: 'Слайд нэмэх' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Борлуулалт (албаны загвар)' })).toHaveCount(0);
    expect(state.errors).toEqual([]);
});

test('хадгалалт бүтэлгүйтвэл бичвэр үлдэж, дахин хадгалж болно', async ({ page }) => {
    const state = await setup(page);
    state.failSave = true;
    await page.goto('/dashboard/weekly?view=full');
    await page.getByLabel('Хийсэн ажил', { exact: true }).fill('Харилцагчтай уулзсан.');
    await page.getByRole('button', { name: 'Тайланд оруулах', exact: true }).click();
    await expect(page.getByText('Хадгалалт түр боломжгүй. Дахин оролдоно уу.')).toBeVisible();
    await expect(page.getByLabel('Хийсэн ажил', { exact: true })).toHaveValue('Харилцагчтай уулзсан.');
    expect(state.updates).toEqual([]);
    state.failSave = false;
    await page.getByRole('button', { name: 'Тайланд оруулах', exact: true }).click();
    await expect(page.getByText('Таны шинэчлэл хадгалагдсан.')).toBeVisible();
    expect(state.updates).toHaveLength(1);
});

test('KPI карт: багийн оноо, менежерийн үзүүлэлт, төлөвлөгөө хадгалах', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1050 });
    const state = await setup(page);
    await page.goto('/dashboard/reports/kpi');
    const team = page.getByRole('region', { name: 'Багийн KPI' });
    await expect(team.getByRole('row')).toHaveCount(3);
    const card = page.getByRole('region', { name: 'Номин KPI' });
    await expect(card.getByRole('rowheader', { name: /^Гэрээний дүн/ })).toBeVisible();
    await expect(card.getByText('төлөвлөгөөгүй').first()).toBeVisible();
    await page.getByRole('button', { name: 'Төлөвлөгөө, үнэлгээ', exact: true }).click();
    await page.getByLabel('Орсон мөнгө (урьдчилгаа + төлбөр) төлөвлөгөө', { exact: true }).fill('300000000');
    await page.getByLabel('Шинэ харилцагчтай уулзалт төлөвлөгөө', { exact: true }).fill('10');
    await page.getByLabel('Дуудлага, чатын гүйцэтгэл', { exact: true }).fill('42');
    await page.getByLabel('Удирдлагын үнэлгээ', { exact: true }).selectOption('5');
    await page.getByLabel('Өдөрт дуудлагын зорилт', { exact: true }).fill('20');
    await page.getByRole('button', { name: 'Хадгалах', exact: true }).click();
    await expect.poll(() => state.kpiWrites.length).toBe(1);
    expect(state.kpiWrites[0]).toMatchObject({ manager: 'Номин', plans: { contract_amount: 900000000, cash_collected: 300000000, new_meetings: 10 }, manual: { calls_chats: 42 },
        daily: { calls: 20, meetings: null }, review: { management: 5 } });
    // Өдөр тутмын идэвх: CRM дуудлага, болсон уулзалт, нийт мөр.
    const activity = page.getByRole('region', { name: 'Өдөр тутмын идэвх' });
    const own = activity.getByRole('region', { name: 'Номин идэвх' });
    await expect(own.getByRole('rowheader', { name: 'Нийт', exact: true })).toBeVisible();
    await activity.getByRole('button', { name: 'Өдөр', exact: true }).click();
    await expect(activity.getByRole('button', { name: 'Өдөр', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(own.getByRole('row').nth(1)).toContainText('2');
    mkdirSync('output/workday', { recursive: true });
    await page.screenshot({ path: 'output/workday/desktop-kpi-card.png', fullPage: true });
    expect(state.errors).toEqual([]);
});
