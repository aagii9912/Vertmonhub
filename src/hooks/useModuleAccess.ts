'use client';

import { useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { canAccessModule, canAccessModuleDynamic, canDeleteModule, canWriteModule } from '@/lib/rbac';

/**
 * Навигацийн эрхийн шалгалт — sidebar, ⌘K, дээд мөрийн «+ Шинэ» нэг дүрмээр.
 * Модульгүй ('') зүйл хүн бүрт; DB-ээс ирсэн эрх байвал түүгээр, үгүй бол дүрийн анхдагчаар.
 * Энэ нь зөвхөн UI-г нуудаг — сервер бүх хүсэлтийг дахин шалгана.
 */
export function useModuleAccess() {
    const { user } = useAuth();
    const role = user?.role || 'viewer';
    const permissions = user?.permissions;
    const can = useCallback(
        (module: string) => {
            if (!module) return true;
            return permissions ? canAccessModuleDynamic(permissions, module) : canAccessModule(role, module);
        },
        [role, permissions],
    );
    // Бичих / устгах эрх: тухайн модулийн түвшин (серверийн requireModuleWrite / requireModuleDelete-тэй ижил дүрэм).
    const canWrite = useCallback(
        (module: string) => role === 'super_admin' || canWriteModule(permissions, module),
        [role, permissions],
    );
    const canDelete = useCallback(
        (module: string) => role === 'super_admin' || canDeleteModule(permissions, module),
        [role, permissions],
    );
    return { can, canWrite, canDelete, isSuperAdmin: role === 'super_admin' };
}
