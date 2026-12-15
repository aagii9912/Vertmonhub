/**
 * Мөнгөн урсгал (орсон мөнгө, кассын тайлан) харах эрх: super_admin эсвэл `finance` модультай дүр. Төлөвлөгөөний
 * биелэлт, үйл ажиллагааны тайлан, Лхагвын тайлан, «Орлого импорт» нэг дүрэм. Клиентэд аюулгүй.
 */
export function hasFinanceAccess(permissions: { role?: string | null; permissions?: { modules: readonly string[] } | null } | null | undefined): boolean {
    return permissions?.role === 'super_admin' || !!permissions?.permissions?.modules.includes('finance');
}
