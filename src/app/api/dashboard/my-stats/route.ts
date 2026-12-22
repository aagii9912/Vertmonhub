import { applyLeadScope, ProjectScopeError, resolveSalesProjectScope } from '@/lib/sales/project-scope';
import { NextRequest, NextResponse } from 'next/server';
import { ubParts } from '@/lib/utils/date';
import { getUserShop, getUserId } from '@/lib/auth/supabase-auth';
import { resolvePermissions } from '@/lib/auth/require-permission';
import { supabaseAdmin } from '@/lib/supabase';
import { getStartOfPeriod } from '@/lib/utils/date';
import { checkRateLimit, createRateLimitResponse, getClientIdentifier } from '@/lib/utils/rate-limiter';
import { safeErrorResponse } from '@/lib/utils/safe-error';
import { resolveManagerIdentity, isPersonalMode } from '@/lib/sales/manager-identity';
import { isAnonymousLead } from '@/lib/leads/labels';
import {
    getMonthlyActualsByManager,
    quarterOfMonth,
    sumQuarter,
    sumYear,
} from '@/lib/sales/targets';
import { loadPlanPerformance } from '@/lib/sales/plan-performance-load';
import { sumPlanValues, type PlanPerformance } from '@/lib/sales/plan-performance';
import { monthlySalesAttainment } from '@/lib/sales/monthly';
import { logger } from '@/lib/utils/logger';
import {
    groupLeadsByStatus,
    countActiveLeads,
    countLeadsCreatedSince,
    countViewingsBetween,
    buildTaskList,
    capTaskList,
    type LeadLite,
    type ViewingLite,
    type PersonalTaskLite,
} from '@/lib/dashboard/my-stats';

/**
 * GET /api/dashboard/my-stats?period=today|week|month&manager=<нэр>
 *
 * «Миний самбар» — менежерийн хувийн дашбоардын бүх өгөгдөл НЭГ дуудалтаар:
 * KPI (лид/уулзалт/гэрээ/борлуулалт), зорилтын гүйцэтгэл, хийх ажлууд,
 * сүүлийн лидүүд, ойрын уулзалтууд, 12 сарын орлогын тренд.
 *
 * • Attribution: leads/property_viewings.sales_manager_name,
 *   property_contracts.sales_manager (нэрээр), manager_monthly_sales view.
 * • ?manager= зөвхөн админ/reports-эрхтэй (өөрөө personal биш) хэрэглэгчид
 *   ажиллана — эс бөгөөс чимээгүйхэн өөрийнх рүү буцна (мэдээлэл алдагдахгүй).
 * • Миграци ороогүй орчинд (sales_manager_name / deleted_at багана байхгүй)
 *   тухайн хэсэг хоосон буцна — 500 өгөхгүй (runExcludingDeleted-ийн жишиг).
 */

type Period = 'today' | 'week' | 'month';

interface QueryResult {
    data: unknown[] | null;
    error: { message?: string } | null;
}

/** Best-effort мөр татагч: deleted_at байхгүй бол шүүлтгүй дахин оролдоно, бусад алдаанд хоосон буцна. */
async function safeManagerRows(
    section: string,
    missing: string[],
    run: (opts: { excludeDeleted: boolean }) => PromiseLike<QueryResult>,
): Promise<Record<string, unknown>[]> {
    let res = await run({ excludeDeleted: true });
    if (res.error && /deleted_at/i.test(res.error.message || '')) {
        res = await run({ excludeDeleted: false });
    }
    if (res.error) {
        missing.push(section);
        return [];
    }
    return (res.data || []) as Record<string, unknown>[];
}

function emptyPayload(period: Period, name: string | null, onboarding: boolean) {
    return {
        manager: { name, isSelf: true, inRoster: false, hasAccount: false },
        onboarding,
        period,
        kpis: {
            activeLeads: 0,
            newLeads: 0,
            leadsByStatus: {} as Record<string, number>,
            viewingsToday: 0,
            viewingsThisWeek: 0,
            activeContracts: 0,
            overdueContracts: 0,
            salesThisMonth: 0,
            salesThisYear: 0,
            contractCountThisYear: 0,
        },
        target: null,
        tasks: [],
        recentLeads: [],
        upcomingViewings: [],
        revenueTrend: Array(12).fill(0),
    };
}

/**
 * Багийн сар / улирал / оны төлөвлөгөө ба гүйцэтгэл — `loadPlanPerformance`-ийн «Нийт» гэрээний дүн. Төлөвлөгөө огт
 * тохируулаагүй бол null. Улирлын гүйцэтгэл = улирлын өнгөрсөн, энэ сарын нийлбэр (ирээдүйн сар орохгүй), төлөвлөгөө нь
 * улирлын бүх сарынх; оны гүйцэтгэл он эхнээс, төлөвлөгөө бүтэн жилийн (`ytdTarget`, `ytdPct` — он эхнээс).
 */
function planPeriods(plan: PlanPerformance, monthIdx: number, quarter: number) {
    const cells = plan.months.map((row) => row.total.metrics.contract);
    if (!cells.some((cell) => (cell?.plan ?? 0) > 0)) return null;
    const month = cells[monthIdx];
    const quarterCells = cells.slice((quarter - 1) * 3, quarter * 3);
    const quarterPlan = quarterCells.every((cell) => cell?.plan !== null && cell?.plan !== undefined)
        ? quarterCells.reduce((sum, cell) => sum + Math.round((cell!.plan ?? 0) * 100), 0) / 100 : null;
    const quarterActual = sumPlanValues(quarterCells.filter((_, index) => (quarter - 1) * 3 + index <= monthIdx)
        .map((cell) => ({ value: cell?.actual ?? null, lowerBound: !!cell?.lowerBound })));
    const ytd = plan.ytd.total.metrics.contract;
    return {
        month: { target: month?.plan ?? null, actual: month?.actual ?? null, lowerBound: !!month?.lowerBound, pct: month?.pct ?? null },
        quarter: { target: quarterPlan, actual: quarterActual.value, lowerBound: quarterActual.lowerBound, pct: monthlySalesAttainment(quarterActual.value, quarterPlan) },
        year: {
            target: ytd?.yearPlan ?? null, actual: ytd?.actual ?? null, lowerBound: !!ytd?.lowerBound, pct: ytd?.yearPct ?? null,
            ytdTarget: ytd?.plan ?? null, ytdPct: ytd?.pct ?? null,
        },
    };
}

export async function GET(request: NextRequest) {
    try {
        const authShop = await getUserShop();

        const identifier = authShop?.id || getClientIdentifier(request) || 'anonymous';
        const rateLimitResult = await checkRateLimit(`my-stats:${identifier}`, {
            windowMs: 60000,
            maxRequests: 30,
        });
        if (!rateLimitResult.allowed) {
            return createRateLimitResponse(rateLimitResult.resetAt);
        }

        const { searchParams } = new URL(request.url);
        const period = (searchParams.get('period') || 'today') as Period;
        const managerParam = searchParams.get('manager');

        const uid = await getUserId();
        if (!authShop || !uid) {
            return NextResponse.json(emptyPayload(period, null, true));
        }

        const db = supabaseAdmin();
        const scope = await resolveSalesProjectScope(db, authShop.id);
        const [perms, identity] = await Promise.all([
            resolvePermissions(),
            resolveManagerIdentity(db, authShop.id, uid),
        ]);
        if (!perms) return NextResponse.json({ error: 'Нэвтрэх шаардлагатай' }, { status: 401 });

        const role = perms?.role || 'viewer';
        const modules = perms?.permissions.modules || [];
        const isAdmin = role === 'admin' || role === 'super_admin';
        const isPersonalUser = isPersonalMode(role, perms.permissions.dataScope, identity.isManager);
        const canViewOthers = !isPersonalUser && (role === 'super_admin' || modules.includes('reports'));

        const targetName =
            managerParam && canViewOthers ? managerParam : identity.managerName;
        if (!targetName) {
            return NextResponse.json(emptyPayload(period, null, true));
        }
        const isSelf = targetName === identity.managerName;

        const now = new Date();
        const dayStart = getStartOfPeriod('today');
        const dayEnd = new Date(dayStart);
        dayEnd.setDate(dayEnd.getDate() + 1);
        const weekEnd = new Date(dayStart);
        weekEnd.setDate(weekEnd.getDate() + 7);
        const periodStart = getStartOfPeriod(period);
        const ubNow = ubParts(now); // УБ-ийн он/сар (сервер UTC)
        const year = ubNow.year;
        const monthIdx = ubNow.month - 1;
        const quarter = quarterOfMonth(monthIdx + 1);

        const missing: string[] = [];
        const [leadRowsRaw, viewingRowsRaw, contractRows, plan, byManager, personalTaskRows] = await Promise.all([
            // Миний лидүүд (сүүлийн 500 — KPI/таск/жагсаалт бүгд эндээс)
            safeManagerRows('leads', missing, ({ excludeDeleted }) => {
                let q = db
                    .from('leads')
                    .select('id, customer_name, customer_phone, status, source, created_at, next_followup_at, last_contact_at, budget_max')
                    .eq('shop_id', authShop.id)
                    .eq('sales_manager_name', targetName)
                    .order('created_at', { ascending: false })
                    .limit(500);
                if (excludeDeleted) q = q.is('deleted_at', null);
                return applyLeadScope(q, scope);
            }),
            // Миний уулзалтууд (өнөөдрөөс эхлэн — өнөөдрийн таск + 7 хоногийн KPI + ойрын жагсаалт)
            safeManagerRows('viewings', missing, ({ excludeDeleted }) => {
                let q = db
                    .from('property_viewings')
                    .select(scope.projectIds === null ? 'id, scheduled_at, status, agent_notes, properties(name), leads(customer_name, customer_phone)' : 'id,scheduled_at,status,agent_notes,properties(name),leads!inner(customer_name,customer_phone,project_id,sales_manager_name)')
                    .eq('shop_id', authShop.id)
                    .eq('sales_manager_name', targetName)
                    .gte('scheduled_at', dayStart.toISOString())
                    .order('scheduled_at', { ascending: true })
                    .limit(100);
                if (excludeDeleted) q = q.is('deleted_at', null);
                return applyLeadScope(q, scope, 'leads.project_id', 'leads.sales_manager_name');
            }),
            // Миний гэрээнүүд (идэвхтэй/хугацаа хэтэрсэн KPI)
            safeManagerRows('contracts', missing, ({ excludeDeleted }) => {
                let q = db
                    .from('property_contracts')
                    .select('id, contract_status, overdue_days')
                    .eq('shop_id', authShop.id)
                    .eq('sales_manager', targetName)
                    .limit(1000);
                if (excludeDeleted) q = q.is('deleted_at', null);
                return q;
            }),
            // Багийн төлөвлөгөө ба гүйцэтгэл төслийн хэмжээнд (Director, «Төлөвлөгөөний биелэлт»-тэй нэг ачаалагч).
            loadPlanPerformance(db, { shopId: authShop.id, year, canReadFinance: false, now }).catch((error: unknown) => {
                logger.warn('[my-stats] plan performance unavailable', { message: error instanceof Error ? error.message : String(error) });
                missing.push('targets');
                return null;
            }),
            getMonthlyActualsByManager(db, authShop.id, year, () => { missing.push('sales'); }),
            // Хувийн ажлууд (user_tasks) — зөвхөн ӨӨРИЙН самбарт «Хийх ажлууд»-д
            // нэгтгэгдэнэ; миграци ороогүй орчинд хоосон (safeManagerRows)
            isSelf
                ? safeManagerRows('tasks', missing, () =>
                      db
                          .from('user_tasks')
                          .select('id, title, note, due_at')
                          .eq('shop_id', authShop.id)
                          .eq('user_id', uid)
                          .eq('status', 'pending')
                          .is('deleted_at', null)
                          .not('due_at', 'is', null)
                          .lt('due_at', dayEnd.toISOString())
                          .order('due_at', { ascending: true })
                          .limit(50),
                  )
                : Promise.resolve([] as Record<string, unknown>[]),
        ]);

        const leads = leadRowsRaw as unknown as LeadLite[];
        const viewings: ViewingLite[] = viewingRowsRaw.map((v) => {
            const row = v as Record<string, unknown>;
            const property = row.properties as { name?: string } | null;
            const lead = row.leads as { customer_name?: string; customer_phone?: string | null } | null;
            return {
                id: String(row.id),
                scheduled_at: String(row.scheduled_at),
                status: (row.status as string) || null,
                property_name: property?.name || null,
                customer_name: lead?.customer_name || null,
                customer_phone: lead?.customer_phone || null,
                anonymous_lead: !!lead && isAnonymousLead(lead),
            };
        });

        // Борлуулалт (manager_monthly_sales view — гэрээний нэрээр)
        const mine = byManager.get(targetName);
        const salesThisMonth = mine?.actuals[monthIdx] || 0;
        const salesThisYear = mine ? sumYear(mine.actuals) : 0;
        const contractCountThisYear = mine ? mine.counts.reduce((a, b) => a + b, 0) : 0;
        const revenueTrend = mine ? mine.actuals : Array(12).fill(0);

        // Зорилт: багийн төлөвлөгөө vs төслийн төлөвлөгөөнд хамаарах гүйцэтгэл (менежерээр шүүхгүй, гар нүд давамгайлна,
        // огноогүй гэрээтэй бол «+», тодорхойгүй бол null) + миний хувь нэмэр (роостер/нэрээр).
        const teamPeriods = plan ? planPeriods(plan, monthIdx, quarter) : null;
        const target = teamPeriods ? {
            year,
            month: monthIdx + 1,
            quarter,
            periods: teamPeriods,
            mine: {
                month: salesThisMonth,
                quarter: mine ? sumQuarter(mine.actuals, quarter) : 0,
                year: salesThisYear,
            },
        } : null;

        const contracts = contractRows as { contract_status?: string; overdue_days?: number }[];
        const activeContracts = contracts.filter((c) => c.contract_status === 'active').length;
        const overdueContracts = contracts.filter(
            (c) => c.contract_status === 'active' && Number(c.overdue_days) > 0,
        ).length;

        const targetRoster =
            identity.roster.find((r) => r.name === targetName) || (isSelf ? identity.rosterEntry : null);

        const tasks = buildTaskList(leads, viewings, now, personalTaskRows as unknown as PersonalTaskLite[]);

        return NextResponse.json({
            missing,
            manager: {
                name: targetName,
                isSelf,
                inRoster: !!targetRoster,
                hasAccount: !!targetRoster?.user_id,
            },
            onboarding: false,
            period,
            kpis: {
                activeLeads: countActiveLeads(leads),
                newLeads: countLeadsCreatedSince(leads, periodStart),
                leadsByStatus: groupLeadsByStatus(leads),
                viewingsToday: countViewingsBetween(viewings, dayStart, dayEnd),
                viewingsThisWeek: countViewingsBetween(viewings, dayStart, weekEnd),
                activeContracts,
                overdueContracts,
                salesThisMonth,
                salesThisYear,
                contractCountThisYear,
            },
            target,
            tasks: capTaskList(tasks, 12),
            taskTotals: { all: tasks.length, overdue: tasks.filter((t) => t.overdue).length },
            recentLeads: leads.slice(0, 5),
            upcomingViewings: viewings
                .filter((v) => (!v.status || v.status === 'scheduled') && new Date(v.scheduled_at) >= now)
                .slice(0, 5),
            revenueTrend,
        });
    } catch (error) {
        if (error instanceof ProjectScopeError) return NextResponse.json({ error: error.message }, { status: error.status });
        return safeErrorResponse(error, 'Хувийн дашбоардын мэдээлэл унших алдаа');
    }
}
