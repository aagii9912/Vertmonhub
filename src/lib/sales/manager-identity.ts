import type { SupabaseClient } from '@supabase/supabase-js';
import type { DataScope } from '@/lib/rbac';

/**
 * Нэвтэрсэн хэрэглэгч ↔ борлуулалтын менежерийн харгалзааг НЭГ дүрмээр тодорхойлох модуль.
 *
 * • Канон нэр: sales_managers бүртгэлийн name (property_contracts.sales_manager,
 *   leads/property_viewings.sales_manager_name-тэй нэрээрээ холбогддог).
 * • Таарц: эхлээд sales_managers.user_id (данс линк), дараа нь
 *   user_profiles.full_name (нэрийн таарц). user_id линк давамгайлна —
 *   нэр өөрчлөгдсөн ч холбоос хадгалагдана.
 * • Нэрийг ЗААВАЛ серверээс (user_profiles) уншина — client user_metadata-тай
 *   зөрөх эрсдэлээс сэргийлнэ.
 */

export interface RosterEntry {
    name: string;
    user_id: string | null;
    is_active: boolean;
}

export interface ManagerIdentity {
    /** Канон менежерийн нэр (roster name → full_name fallback). Таарц олдоогүй бол null. */
    managerName: string | null;
    /** Идэвхтэй roster гишүүн мөн эсэх (roster хоосон үед false — permissive fallback ЭНД байхгүй). */
    isManager: boolean;
    /** Таарсан бүртгэлийн мөр (байхгүй бол null). */
    rosterEntry: RosterEntry | null;
    /** user_profiles.full_name (байхгүй бол null). */
    fullName: string | null;
    /** Тухайн shop-ийн бүх roster (давхар query-гээс сэргийлж дамжуулна). */
    roster: RosterEntry[];
    /** Roster огт бөглөгдөөгүй эсэх (багийн зорилтын "бүгдэд харуулах" fallback-д: my-stats, kpi-report). */
    rosterEmpty: boolean;
}

/** Бичилт хийхэд зөвхөн тухайн shop-ийн идэвхтэй бүртгэлийн канон нэрийг зөвшөөрнө. */
export async function resolveActiveManagerName(
    db: SupabaseClient,
    shopId: string,
    name: unknown,
): Promise<{ ok: true; managerName: string } | { ok: false; error: string; status: number }> {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 120) {
        return { ok: false, error: 'Борлуулалтын менежерийн нэрийг зөв оруулна уу', status: 400 };
    }
    const { data, error } = await db.from('sales_managers').select('name')
        .eq('shop_id', shopId).eq('is_active', true).eq('name', name.trim()).maybeSingle();
    if (error) return { ok: false, error: 'Менежерийн бүртгэл шалгахад алдаа гарлаа', status: 500 };
    if (!data) return { ok: false, error: 'Тухайн байгууллагын идэвхтэй борлуулалтын менежерийг сонгоно уу', status: 400 };
    return { ok: true, managerName: data.name };
}

/**
 * PURE: roster-оос хэрэглэгчид таарах бүртгэлийг олно.
 * user_id таарц нэрийн таарцаас давамгайлна.
 */
export function matchRosterEntry(
    roster: RosterEntry[],
    userId: string,
    fullName: string | null,
): RosterEntry | null {
    const byUserId = roster.filter((r) => !!r.user_id && r.user_id === userId);
    if (byUserId.length) return byUserId.length === 1 ? byUserId[0] : null;
    if (fullName) {
        // Нэрийн legacy таарц өөр акаунтад холбосон менежерийг орлож болохгүй.
        const byName = roster.find((r) => r.name === fullName && !r.user_id);
        if (byName) return byName;
    }
    return null;
}

/**
 * PURE: дүрийн «өгөгдлийн хүрээ»-ний НЭГ дүрэм (`roles.data_scope`, 2026-12-07) — лидийн хүрээ
 * (`resolveSalesProjectScope`), тайлангийн хувийн/багийн харагдац, `/dashboard` горим бүгд үүгээр.
 * • admin / super_admin — үргэлж хязгааргүй.
 * • `own` — дүрийн нэрээс үл хамааран борлуулалтын менежерийн дүрэм (өөрт оноосон лид, хувийн тайлан).
 * • `project` — төслийн бүх өгөгдөл; менежерийн бүртгэлд таарсан ч хувийн горимд орохгүй.
 * • тохируулаагүй (null) — хуучин дүрэм: `sales_manager` дүр ЭСВЭЛ идэвхтэй бүртгэлд таарсан бол хувийн.
 */
export function dataScopeRule(role: string | null | undefined, dataScope?: DataScope | null) {
    const isAdmin = role === 'admin' || role === 'super_admin';
    const managerRole = !isAdmin && (dataScope === 'own' || (dataScope == null && role === 'sales_manager'));
    return { isAdmin, managerRole, rosterPersonal: !isAdmin && dataScope == null };
}

/** PURE: хувийн горим (зөвхөн өөрийн өгөгдөл) эсэх. `isManager` = идэвхтэй бүртгэлд таарсан. */
export function isPersonalMode(role: string | null | undefined, dataScope: DataScope | null | undefined, isManager: boolean): boolean {
    const rule = dataScopeRule(role, dataScope);
    return rule.managerRole || (rule.rosterPersonal && isManager);
}

/**
 * Дүрийн `data_scope`-ыг уншина (дуудагч эрхээ дамжуулаагүй үед). Багана алга (migration хэрэглэгдээгүй)
 * эсвэл дүр олдоогүй бол null = хуучин дүрэм; бусад DB алдаа шидэгдэнэ (хүрээг таамаглаж тэлэхгүй).
 */
export async function loadRoleDataScope(db: SupabaseClient, role: string | null | undefined): Promise<DataScope | null> {
    if (!role || role === 'admin' || role === 'super_admin') return null;
    const { data, error } = await db.from('roles').select('data_scope').eq('name', role).maybeSingle();
    if (error) {
        if (['42703', 'PGRST204'].includes(error.code || '')) return null;
        throw error;
    }
    const value = (data as { data_scope?: unknown } | null)?.data_scope;
    return value === 'own' || value === 'project' ? value : null;
}

/**
 * PURE: тайлан харах эрхийн НЭГ дүрэм (dashboard/mode-тэй ижил).
 * • personal — `isPersonalMode` (өгөгдлийн хүрээний дүрэм) → зөвхөн өөрийн өгөгдөл.
 * • canViewTeam — personal биш бөгөөд super_admin эсвэл `reports` модультай → бусад менежерийг харна.
 * Админ модулийн эрхийг тойрохгүй (admin нь `reports`-гүй бол багийн тайлан харахгүй).
 */
export function reportViewerRule(input: { role: string | null | undefined; modules?: readonly string[] | null; isManager: boolean; dataScope?: DataScope | null }) {
    const role = input.role || 'viewer';
    const isAdmin = role === 'admin' || role === 'super_admin';
    const personal = isPersonalMode(role, input.dataScope, input.isManager);
    const canViewTeam = !personal && (role === 'super_admin' || (input.modules ?? []).includes('reports'));
    return { role, isAdmin, personal, canViewTeam };
}

/** «Өдрийн тайлан бэлтгэх» тусгай үүргийн RBAC түлхүүр (`lib/rbac.ts`). */
export const DAILY_REPORT_MODULE = 'daily-report';

/**
 * PURE: «Өдрийн тайлан»-гийн харагдацын НЭГ дүрэм (route, AI, админы «Бодит эрх»).
 * • `ownManager` — төсөлдөө бүртгэлтэй, акаунтаараа холбогдсон идэвхтэй менежер: багийн тайланг харна.
 * • `preparer` — дүр нь «Өдрийн тайлан бэлтгэх» эрхтэй (2026-12-07): менежерийн бүртгэлээс үл хамааран
 *   төслийн тайланг багийн харагдацаар харж бэлтгэнэ. Бусад тайлан, лидийн эрхийг өөрчлөхгүй.
 */
export function dailyReportViewerRule(
    base: { personal: boolean; canViewTeam: boolean },
    input: { ownManager: string | null; modules?: readonly string[] | null },
) {
    const preparer = !input.ownManager && (input.modules ?? []).includes(DAILY_REPORT_MODULE);
    return {
        personal: base.personal && !preparer,
        canViewTeam: base.canViewTeam || !!input.ownManager || preparer,
        ownManager: input.ownManager,
        preparer,
    };
}

export interface ReportViewer extends ReturnType<typeof reportViewerRule> {
    userId: string | null;
    /** Канон нэр (бүртгэлийн нэр → профайлын нэр). Хувийн тайланд бүртгэлийн мөр (identity.rosterEntry)-ийг шалгана. */
    managerName: string | null;
    identity: ManagerIdentity | null;
}

/**
 * Тайлангийн route/AI tool-д хэрэглэгч хэний өгөгдлийг харахыг тодорхойлно
 * (sales-kpi, manager-activity, get_manager_activity). Эрх (role, modules)-ийг дуудагч серверээс өгнө.
 */
export async function resolveReportViewer(
    db: SupabaseClient,
    shopId: string,
    input: { userId: string | null; role: string | null | undefined; modules?: readonly string[] | null; /** Өгөөгүй бол дүрээс уншина. */ dataScope?: DataScope | null },
): Promise<ReportViewer> {
    const [identity, dataScope] = await Promise.all([
        input.userId ? resolveManagerIdentity(db, shopId, input.userId) : null,
        input.dataScope !== undefined ? input.dataScope : loadRoleDataScope(db, input.role),
    ]);
    return {
        ...reportViewerRule({ role: input.role, modules: input.modules, isManager: !!identity?.isManager, dataScope }),
        userId: input.userId,
        managerName: identity?.managerName ?? null,
        identity,
    };
}

/**
 * Нэвтэрсэн хэрэглэгчийн менежерийн identity-г тодорхойлно
 * (user_profiles.full_name + sales_managers roster).
 * sales_managers хүснэгт байхгүй (миграци ороогүй) орчинд ч алдаа өгөхгүй.
 */
export async function resolveManagerIdentity(
    supabase: SupabaseClient,
    shopId: string,
    userId: string,
): Promise<ManagerIdentity> {
    const [profileRes, rosterRes] = await Promise.all([
        supabase.from('user_profiles').select('full_name').eq('id', userId).maybeSingle(),
        supabase
            .from('sales_managers')
            .select('name, user_id, is_active')
            .eq('shop_id', shopId),
    ]);

    const fullName: string | null = profileRes.data?.full_name || null;
    const roster: RosterEntry[] = (rosterRes.error ? [] : rosterRes.data || []).map((r) => ({
        name: r.name,
        user_id: r.user_id ?? null,
        is_active: !!r.is_active,
    }));

    const rosterEntry = matchRosterEntry(roster, userId, fullName);
    const ambiguousAccount = roster.filter((r) => r.user_id === userId).length > 1;

    return {
        managerName: rosterRes.error || ambiguousAccount ? null : rosterEntry?.name
            || (roster.some((r) => r.name === fullName) ? null : fullName),
        isManager: !!rosterEntry?.is_active,
        rosterEntry,
        fullName,
        roster,
        rosterEmpty: roster.length === 0,
    };
}
