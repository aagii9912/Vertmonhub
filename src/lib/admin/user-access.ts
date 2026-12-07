import type { SupabaseClient } from '@supabase/supabase-js';
import { ALL_MODULES, MODULE_LABELS, fetchRolePermissions, moduleLevel, canWriteModule, type DataScope, type RolePermissions } from '@/lib/rbac';
import {
    DAILY_REPORT_MODULE, dataScopeRule, dailyReportViewerRule, matchRosterEntry, reportViewerRule, type RosterEntry,
} from '@/lib/sales/manager-identity';

/**
 * Админы «Бодит эрх» (2026-12-07): нэг хэрэглэгчийн эрх гурван газраас нийлдэг — дүрийн модуль ба
 * бичих/устгах туг, төслийн гишүүнчлэл, менежерийн бүртгэлийн холбоос. Энэ нь тэдгээрийг төсөл бүрээр
 * нэгтгэж «юу хийж чадах, чадахгүй бол яагаад»-ыг харуулна. Зөвхөн уншина, дүрэм өөрчлөхгүй:
 * дүрмүүд нь route-уудын хэрэглэдэг pure функцууд (`reportViewerRule`, `matchRosterEntry`,
 * `dailyReportViewerRule`) ба `resolveSalesProjectScope`-ийн шийдвэрийн дараалал.
 */
export type AccessLevel = 'none' | 'read' | 'write' | 'delete';
export type LeadScope = 'all' | 'own' | 'blocked';

export interface UserAccessProject {
    shopId: string;
    name: string;
    isOwner: boolean;
    /** Менежерийн бүртгэлийн мөр (акаунтаар, эсвэл дансгүй мөрийн нэрээр таарсан). */
    roster: { name: string; active: boolean; linked: boolean; registered: boolean } | null;
    /** Лид, уулзалт, тайлангийн өгөгдлийн хүрээ. */
    leadScope: LeadScope;
    /** Тайланд бусад менежерийг харах эсэх. */
    teamReports: boolean;
    dailyReport: { view: boolean; prepare: boolean; reason: string };
    /** Засах шаардлагатай зүйлс (хоосон бол асуудалгүй). */
    issues: string[];
}

export interface UserAccess {
    role: string;
    roleLabel: string;
    /** Дүр DB-д олдоогүй / уншигдаагүй: сервер бүх хандалтыг хаана. */
    roleMissing: boolean;
    canWrite: boolean;
    canDelete: boolean;
    /** Дүрийн өгөгдлийн хүрээний тохиргоо (null = хуучин дүрэм). */
    dataScope: DataScope | null;
    modules: Array<{ module: string; label: string; level: AccessLevel }>;
    projects: UserAccessProject[];
    issues: string[];
}

export interface UserAccessInput {
    userId: string;
    fullName: string | null;
    role: string;
    /** null = дүрийн эрх уншигдаагүй (strict: хандалтгүй). */
    permissions: RolePermissions | null;
    projects: Array<{ shopId: string; name: string; isOwner: boolean; roster: RosterEntry[]; registeredManagers: readonly string[] }>;
}

/** PURE: хэрэглэгчийн бодит эрхийг төсөл бүрээр. */
export function buildUserAccess(input: UserAccessInput): UserAccess {
    const { role, userId } = input;
    const superAdmin = role === 'super_admin';
    const permissions: RolePermissions = input.permissions
        ?? { modules: [], canWrite: false, canDelete: false, canAccessAdmin: false, displayName: role, displayNameMN: role };
    const granted = new Set(superAdmin ? ALL_MODULES : permissions.modules);
    const canWrite = superAdmin || permissions.canWrite;
    const canDelete = superAdmin || permissions.canDelete;
    const effective = { modules: [...granted], canWrite, canDelete, levels: superAdmin ? undefined : permissions.levels };
    const dataScope = permissions.dataScope ?? null;
    const scope = dataScopeRule(role, dataScope);
    const has = (module: string) => granted.has(module);
    const issues: string[] = [];
    if (!input.permissions && !superAdmin) issues.push(`«${role}» дүр олдсонгүй эсвэл эрх нь уншигдсангүй — систем бүх хандалтыг хаана. Админ → Эрх хэсэгт дүрийг шалгана уу.`);
    if (!input.projects.length) issues.push('Нэг ч төсөлд хандах эрхгүй. Админ → Хэрэглэгчид → «Төслүүд»-ээр төсөл нэмнэ үү.');
    if (input.permissions && !superAdmin && !has('dashboard')) issues.push('Дүрд «Хянах самбар» модуль алга — нэвтрээд нүүр хуудас, өдрийн тайланг нээж чадахгүй.');

    const projects = input.projects.map((project): UserAccessProject => {
        const entry = matchRosterEntry(project.roster, userId, input.fullName);
        const linked = !!entry && entry.user_id === userId;
        const registered = !!entry && project.registeredManagers.includes(entry.name);
        const ambiguous = project.roster.filter(row => row.user_id === userId).length > 1;
        const hasActiveLink = project.roster.some(row => row.user_id === userId && row.is_active);
        const base = reportViewerRule({ role, modules: [...granted], isManager: !!entry?.is_active, dataScope });
        const projectIssues: string[] = [];

        // `resolveSalesProjectScope`-ийн дараалал.
        let leadScope: LeadScope;
        if (scope.isAdmin || (!scope.managerRole && !scope.rosterPersonal)) leadScope = 'all';
        else if (!scope.managerRole && !entry?.is_active && !hasActiveLink) leadScope = 'all';
        else if (!entry?.is_active || !linked) leadScope = 'blocked';
        else leadScope = registered ? 'own' : 'blocked';

        if (ambiguous) projectIssues.push('Акаунт нь бүртгэлийн хэд хэдэн мөртэй холбогдсон. Борлуулалтын төлөвлөгөө хэсэгт нэгийг нь үлдээнэ үү.');
        if (leadScope === 'blocked' && !ambiguous) {
            if (!entry) projectIssues.push('Дүр нь «зөвхөн өөрийн» хүрээтэй ч энэ төслийн менежерийн бүртгэлд алга — лид харж, үүсгэж чадахгүй. «Төслүүд»-ийг дахин хадгалах, эсвэл Борлуулалтын төлөвлөгөө → «Акаунт холбох».');
            else if (!linked) projectIssues.push(`Бүртгэлийн «${entry.name}» мөр нэрээр таарсан ч акаунттай холбогдоогүй — лид харахгүй. Борлуулалтын төлөвлөгөө → «Акаунт холбох».`);
            else if (!entry.is_active) projectIssues.push(`Бүртгэлийн «${entry.name}» мөр идэвхгүй — лид харахгүй. Борлуулалтын төлөвлөгөө хэсэгт идэвхжүүлнэ үү.`);
            else projectIssues.push(`«${entry.name}» энэ төсөлд менежерээр бүртгэгдээгүй — лид харахгүй. Борлуулалтын төлөвлөгөө хэсэгт төслийг нь онооно уу.`);
        }

        const ownManager = base.personal && entry?.is_active && linked && registered ? entry.name : null;
        const daily = dailyReportViewerRule(base, { ownManager, modules: [...granted] });
        const dailyOpen = has('dashboard');
        const view = dailyOpen && daily.canViewTeam;
        const dailyWrite = superAdmin || canWriteModule(effective, 'dashboard');
        const prepare = view && dailyWrite;
        let reason: string;
        if (!dailyOpen) reason = '«Хянах самбар» модуль алга';
        else if (!daily.canViewTeam) reason = base.personal
            ? 'Төсөлдөө бүртгэлтэй, акаунтаараа холбогдсон идэвхтэй менежер биш. Дүрд нь «Өдрийн тайлан бэлтгэх» эрх өгч болно.'
            : 'Дүрд «Өдрийн тайлан бэлтгэх» эсвэл «Аналитик» эрх алга';
        else if (!dailyWrite) reason = 'Харна. Тоо оруулахад «Хянах самбар» модулийн бичих эрх хэрэгтэй';
        else if (superAdmin) reason = 'Супер админ';
        else if (daily.ownManager) reason = 'Төсөлдөө бүртгэлтэй менежер (ээлжийн менежер)';
        else if (daily.preparer) reason = '«Өдрийн тайлан бэлтгэх» эрхээр';
        else reason = 'Багийн тайлан харах эрхээр («Аналитик»)';

        return {
            shopId: project.shopId, name: project.name, isOwner: project.isOwner,
            roster: entry ? { name: entry.name, active: entry.is_active, linked, registered } : null,
            leadScope,
            teamReports: base.canViewTeam,
            dailyReport: { view, prepare, reason },
            issues: projectIssues,
        };
    });

    return {
        role,
        roleLabel: superAdmin && !input.permissions ? 'Супер Админ' : permissions.displayNameMN || role,
        roleMissing: !input.permissions && !superAdmin,
        canWrite, canDelete, dataScope,
        modules: ALL_MODULES.map(module => ({ module, label: MODULE_LABELS[module]?.mn || module, level: moduleLevel(effective, module) ?? 'none' })),
        projects,
        issues,
    };
}

export { DAILY_REPORT_MODULE };

/** Хэрэглэгчийн бодит эрхийг DB-ээс уншиж бүтээнэ; хэрэглэгч олдоогүй бол null. DB алдаа шидэгдэнэ. */
export async function loadUserAccess(db: SupabaseClient, userId: string): Promise<UserAccess | null> {
    const [roleResult, profileResult, shopsResult, membersResult] = await Promise.all([
        db.from('user_roles').select('role').eq('user_id', userId).maybeSingle(),
        db.from('user_profiles').select('full_name').eq('id', userId).maybeSingle(),
        db.from('shops').select('id, name, user_id').order('name'),
        db.from('shop_members').select('shop_id').eq('user_id', userId),
    ]);
    for (const result of [roleResult, profileResult, shopsResult, membersResult]) if (result.error) throw result.error;
    if (!roleResult.data && !profileResult.data) return null;
    const role = (roleResult.data?.role as string | undefined) || 'viewer';
    const permissions = await fetchRolePermissions(role, db, true).catch(() => null);

    const member = new Set((membersResult.data || []).map(row => row.shop_id as string));
    const shops = (shopsResult.data || []).filter(shop => shop.user_id === userId || member.has(shop.id as string));
    const shopIds = shops.map(shop => shop.id as string);
    const [rosterResult, linksResult] = shopIds.length ? await Promise.all([
        db.from('sales_managers').select('shop_id, name, user_id, is_active').in('shop_id', shopIds).order('name').limit(5000),
        db.from('sales_manager_projects').select('shop_id, manager_name').in('shop_id', shopIds).limit(5000),
    ]) : [{ data: [], error: null }, { data: [], error: null }];
    if (rosterResult.error) throw rosterResult.error;
    if (linksResult.error) throw linksResult.error;

    return buildUserAccess({
        userId,
        fullName: (profileResult.data?.full_name as string | null) || null,
        role, permissions,
        projects: shops.map(shop => ({
            shopId: shop.id as string,
            name: (shop.name as string) || 'Төсөл',
            isOwner: shop.user_id === userId,
            roster: (rosterResult.data || []).filter(row => row.shop_id === shop.id)
                .map(row => ({ name: row.name as string, user_id: (row.user_id as string | null) ?? null, is_active: !!row.is_active })),
            registeredManagers: (linksResult.data || []).filter(row => row.shop_id === shop.id).map(row => row.manager_name as string),
        })),
    });
}
