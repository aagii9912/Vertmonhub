/**
 * Role-Based Access Control (RBAC)
 * 
 * Dynamic role system — DB-с зөвшөөрлүүд татна.
 * Static mapping fallback болж ажиллана.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// ============================================
// Types
// ============================================

export type UserRole = string; // Dynamic — any role name

export interface RolePermissions {
    /** Allowed dashboard modules */
    modules: string[];
    /** Can create/edit data */
    canWrite: boolean;
    /** Can delete data */
    canDelete: boolean;
    /** Can access admin panel */
    canAccessAdmin: boolean;
    /** Display name */
    displayName: string;
    /** Mongolian display name */
    displayNameMN: string;
    /**
     * Модуль тус бүрийн түвшний ДАРАЛТ (`role_permissions.level`, 2026-12-07). Энд байхгүй модульд
     * дүрийн `canWrite` / `canDelete` туг үйлчилнэ. Шалгахдаа `canWriteModule` / `canDeleteModule`.
     */
    levels?: Record<string, ModuleLevel>;
    /** Өгөгдлийн хүрээ (`roles.data_scope`): null/undefined = хуучин дүрэм (`lib/sales/manager-identity.ts`). */
    dataScope?: DataScope | null;
}

export type ModuleLevel = 'read' | 'write' | 'delete';
export const MODULE_LEVELS: readonly ModuleLevel[] = ['read', 'write', 'delete'];
export const MODULE_LEVEL_LABELS: Record<ModuleLevel, string> = { read: 'Харах', write: 'Засах', delete: 'Устгах' };
/** own = зөвхөн өөрт оноосон лид (бүртгэлтэй төсөлдөө); project = төслийн бүх өгөгдөл. */
export type DataScope = 'own' | 'project';
export const DATA_SCOPES: readonly DataScope[] = ['own', 'project'];
export const DATA_SCOPE_LABELS: Record<DataScope, string> = { own: 'Зөвхөн өөрийн', project: 'Төслийн бүх' };

type LevelInput = Pick<RolePermissions, 'modules' | 'canWrite' | 'canDelete' | 'levels'>;

/** Модульд бичих эрх: модулийн grant + (түвшний даралт ?? дүрийн бичих туг). super_admin-ыг дуудагч шалгана. */
export function canWriteModule(permissions: LevelInput | null | undefined, module: string): boolean {
    if (!permissions?.modules.includes(module)) return false;
    const level = permissions.levels?.[module];
    return level ? level !== 'read' : permissions.canWrite;
}

/** Модульд устгах эрх: модулийн grant + (түвшний даралт ?? дүрийн устгах туг). */
export function canDeleteModule(permissions: LevelInput | null | undefined, module: string): boolean {
    if (!permissions?.modules.includes(module)) return false;
    const level = permissions.levels?.[module];
    return level ? level === 'delete' : permissions.canDelete;
}

type AccessUser = { role?: string | null; permissions?: LevelInput | null } | null | undefined;
/** UI: хэрэглэгч модульд бичиж чадах эсэх (super_admin үргэлж). Сервер `requireModuleWrite`-аар дахин шалгана. */
export const userCanWrite = (user: AccessUser, module: string): boolean => user?.role === 'super_admin' || canWriteModule(user?.permissions, module);
/** UI: хэрэглэгч модульд устгаж чадах эсэх (super_admin үргэлж). */
export const userCanDelete = (user: AccessUser, module: string): boolean => user?.role === 'super_admin' || canDeleteModule(user?.permissions, module);

/** Модулийн бодит түвшин (grant байхгүй бол null). */
export function moduleLevel(permissions: LevelInput, module: string): ModuleLevel | null {
    if (!permissions.modules.includes(module)) return null;
    return canDeleteModule(permissions, module) ? 'delete' : canWriteModule(permissions, module) ? 'write' : 'read';
}

const isModuleLevel = (value: unknown): value is ModuleLevel => MODULE_LEVELS.includes(value as ModuleLevel);
const isDataScope = (value: unknown): value is DataScope => DATA_SCOPES.includes(value as DataScope);
/** `role_permissions.level` багана алга (migration 20261207120000 хэрэглэгдээгүй). */
const MISSING_COLUMN = ['42703', 'PGRST204'];

// ============================================
// Module Definitions — 14 modules
// ============================================

export const ALL_MODULES = [
    'dashboard',
    'properties',
    'leads',
    'viewings',
    'contracts',
    'customers',
    'customer-service',
    'finance',
    'erp-imports',
    'inbox',
    'reports',
    'reports-leads',
    'daily-report',
    'marketing-roi',
    'ai-assistant',
    'ai-settings',
    'settings',
] as const;

export type DashboardModule = typeof ALL_MODULES[number];

/** Module display names for admin UI */
export const MODULE_LABELS: Record<string, { en: string; mn: string }> = {
    'dashboard': { en: 'Dashboard', mn: 'Хянах самбар' },
    'properties': { en: 'Properties', mn: 'Үл хөдлөх' },
    'leads': { en: 'Leads', mn: 'Лийд' },
    'viewings': { en: 'Meetings', mn: 'Уулзалт' },
    'contracts': { en: 'Contracts', mn: 'Гэрээ' },
    'customers': { en: 'Customers', mn: 'Харилцагч' },
    'customer-service': { en: 'Feedback & Complaints', mn: 'Санал гомдол' },
    'erp-imports': { en: 'ERP imports', mn: 'ERP импорт' },
    'finance': { en: 'Cash flow in reports', mn: 'Мөнгөн урсгал (тайлан)' },
    'inbox': { en: 'Inbox', mn: 'Мессэж' },
    'reports': { en: 'Reports', mn: 'Аналитик' },
    'reports-leads': { en: 'Leads Report', mn: 'Лийд тайлан' },
    // Тусгай үүрэг: хуудасгүй. Менежерийн бүртгэлд байхгүй хүн ч төслийн өдрийн тайланг бэлтгэнэ.
    'daily-report': { en: 'Prepare the daily report', mn: 'Өдрийн тайлан бэлтгэх' },
    'marketing-roi': { en: 'Marketing ROI', mn: 'Маркетинг ROI' },
    'ai-assistant': { en: 'AI Orchestrator', mn: 'AI Orchestrator' },
    'ai-settings': { en: 'AI Settings', mn: 'AI Тохируулга' },
    'settings': { en: 'Settings', mn: 'Тохиргоо' },
};

// ============================================
// Static Fallback — used when DB not available
// ============================================

export const ROLE_PERMISSIONS: Record<string, RolePermissions> = {
    super_admin: {
        modules: [...ALL_MODULES],
        canWrite: true,
        canDelete: true,
        canAccessAdmin: true,
        displayName: 'Super Admin',
        displayNameMN: 'Супер Админ',
    },
    admin: {
        modules: [...ALL_MODULES],
        canWrite: true,
        canDelete: true,
        canAccessAdmin: true,
        displayName: 'Admin',
        displayNameMN: 'Админ',
    },
    sales_manager: {
        modules: [
            'dashboard', 'properties', 'leads', 'viewings', 'contracts',
            'customers', 'customer-service', 'inbox', 'erp-imports', 'reports', 'reports-leads', 'ai-assistant',
        ],
        canWrite: true,
        canDelete: false,
        canAccessAdmin: false,
        displayName: 'Sales Manager',
        displayNameMN: 'Борлуулалтын менежер',
    },
    marketing: {
        modules: [
            'dashboard', 'marketing-roi', 'reports', 'reports-leads',
            'ai-assistant', 'ai-settings', 'leads', 'customers',
        ],
        canWrite: true,
        canDelete: false,
        canAccessAdmin: false,
        displayName: 'Marketing',
        displayNameMN: 'Маркетинг',
    },
    finance_manager: {
        modules: [
            'dashboard', 'finance', 'erp-imports', 'contracts', 'reports',
        ],
        canWrite: true,
        canDelete: true,
        canAccessAdmin: false,
        displayName: 'Finance Manager',
        displayNameMN: 'Санхүүгийн менежер',
    },
    accountant: {
        modules: [
            'dashboard', 'finance', 'erp-imports', 'contracts', 'reports',
        ],
        canWrite: true,
        canDelete: false,
        canAccessAdmin: false,
        displayName: 'Accountant',
        displayNameMN: 'Нягтлан бодогч',
    },
    viewer: {
        modules: ['dashboard', 'reports'],
        canWrite: false,
        canDelete: false,
        canAccessAdmin: false,
        displayName: 'Viewer',
        displayNameMN: 'Зөвхөн харагч',
    },
};

// ============================================
// Dynamic Permission Fetching
// ============================================

/** Cache for role permissions (per role name) */
const permissionsCache = new Map<string, { data: RolePermissions; expiry: number }>();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

/**
 * Fetch role permissions from database
 * Strict server checks use current DB grants; legacy callers retain static fallback.
 * @param roleName - The role name to fetch permissions for 
 * @param supabaseClient - Optional authenticated Supabase client (from AuthContext)
 */
export async function fetchRolePermissions(roleName: string, supabaseClient?: SupabaseClient, strict = false): Promise<RolePermissions> {
    // Check cache first
    const cached = supabaseClient ? undefined : permissionsCache.get(roleName);
    if (cached && cached.expiry > Date.now()) {
        return cached.data;
    }

    try {
        let supabase = supabaseClient;

        if (!supabase) {
            const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
            const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

            if (!supabaseUrl || !supabaseKey) {
                return getStaticPermissions(roleName);
            }

            supabase = createClient(supabaseUrl, supabaseKey);
        }

        // Fetch role details + permissions in one go.
        // Missing role definitions must not restore static grants on server checks.
        let { data: role, error: roleError } = await supabase
            .from('roles')
            .select('*, role_permissions(module, level)')
            .eq('name', roleName)
            .maybeSingle();
        // Migration хэрэглэгдээгүй орчинд түвшингүйгээр (хуучин дүрмээр) уншина.
        if (roleError && MISSING_COLUMN.includes(roleError.code || '')) {
            ({ data: role, error: roleError } = await supabase
                .from('roles')
                .select('*, role_permissions(module)')
                .eq('name', roleName)
                .maybeSingle());
        }

        if (roleError) {
            if (strict) throw roleError;
            return getStaticPermissions(roleName);
        }
        if (!role) {
            if (strict && roleName !== 'super_admin') throw new Error('Role not found');
            return getStaticPermissions(roleName);
        }

        const grants: Array<{ module: string; level?: string | null }> = role.role_permissions || [];
        const levels: Record<string, ModuleLevel> = {};
        for (const grant of grants) if (isModuleLevel(grant.level)) levels[grant.module] = grant.level;
        const permissions: RolePermissions = {
            modules: grants.map(rp => rp.module),
            levels,
            dataScope: isDataScope(role.data_scope) ? role.data_scope : null,
            canWrite: role.can_write ?? false,
            canDelete: role.can_delete ?? false,
            canAccessAdmin: role.can_access_admin ?? false,
            displayName: role.display_name || roleName,
            displayNameMN: role.display_name_mn || roleName,
        };

        // Cache result
        if (!supabaseClient) permissionsCache.set(roleName, { data: permissions, expiry: Date.now() + CACHE_TTL });

        return permissions;
    } catch (error) {
        if (strict) throw error;
        return getStaticPermissions(roleName);
    }
}

/** Get static permissions or minimal fallback */
function getStaticPermissions(roleName: string): RolePermissions {
    if (ROLE_PERMISSIONS[roleName]) {
        return ROLE_PERMISSIONS[roleName];
    }
    // Unknown role — minimal access
    return {
        modules: ['dashboard'],
        canWrite: false,
        canDelete: false,
        canAccessAdmin: false,
        displayName: roleName,
        displayNameMN: roleName,
    };
}

/** Clear permissions cache (e.g., after admin updates roles) */
export function clearPermissionsCache(roleName?: string) {
    if (roleName) {
        permissionsCache.delete(roleName);
    } else {
        permissionsCache.clear();
    }
}

// ============================================
// Helper Functions (support both static & dynamic)
// ============================================

/** Check if a role can access a specific module (static check) */
export function canAccessModule(role: string, module: string): boolean {
    if (role === 'super_admin') return true; // Super admin bypasses all checks
    const perms = ROLE_PERMISSIONS[role];
    if (!perms) return false;
    return perms.modules.includes(module);
}

/** Check if a role can access a module using dynamic permissions */
export function canAccessModuleDynamic(permissions: RolePermissions, module: string): boolean {
    return permissions.modules.includes(module);
}

/** Check if a role has write permissions */
export function canWrite(role: string): boolean {
    return ROLE_PERMISSIONS[role]?.canWrite ?? false;
}

/** Check if a role has delete permissions */
export function canDelete(role: string): boolean {
    return ROLE_PERMISSIONS[role]?.canDelete ?? false;
}

/** Check if a role can access admin panel */
export function canAccessAdmin(role: string): boolean {
    return ROLE_PERMISSIONS[role]?.canAccessAdmin ?? false;
}

/** Get display name for a role */
export function getRoleDisplayName(role: string, locale: 'en' | 'mn' = 'mn'): string {
    const perms = ROLE_PERMISSIONS[role];
    if (!perms) return role;
    return locale === 'mn' ? perms.displayNameMN : perms.displayName;
}

/** Get allowed modules for a role */
export function getAllowedModules(role: string): string[] {
    return ROLE_PERMISSIONS[role]?.modules ?? ['dashboard'];
}

/** Validate if a string is a known system role */
export function isValidRole(role: string): boolean {
    return ['super_admin', 'admin', 'sales_manager', 'marketing', 'viewer'].includes(role);
}

/** Check if role exists in static mapping (for backwards compat) */
export function isSystemRole(role: string): boolean {
    return ROLE_PERMISSIONS[role] !== undefined;
}
