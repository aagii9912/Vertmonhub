import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { safeErrorResponse } from '@/lib/utils/safe-error';

/**
 * Дүрийн мөр, модулийн эрх, admin audit-ыг нэг transaction-д хадгалж,
 * хадгалагдсан дүрийг role_permissions-тэй нь буцаана (migration 20261004120000).
 * `modules: null` бол одоогийн эрхийг хэвээр үлдээнэ.
 */
export function saveRole(input: { roleId: string | null; fields: Record<string, unknown>; modules: string[] | null; actorId: string; levels?: Record<string, string | null> | null }) {
    return supabaseAdmin().rpc('save_role', {
        p_role_id: input.roleId,
        p_fields: input.fields,
        p_modules: input.modules,
        p_actor: input.actorId,
        // Зөвхөн түвшин өөрчлөх үед илгээнэ — migration 20261207120000-аас өмнөх функц ч хуучин хадгалалтад ажиллана.
        ...(input.levels ? { p_levels: input.levels } : {}),
    });
}

/** Дүрүүдийг эрхтэй нь уншина; `level` багана алга (migration хэрэглэгдээгүй) бол түвшингүйгээр. */
export async function listRoles() {
    const read = (columns: string) => supabaseAdmin().from('roles').select(`*, role_permissions(${columns})`)
        .order('is_system', { ascending: false }).order('created_at', { ascending: true });
    const result = await read('id, module, level');
    if (result.error && ['42703', 'PGRST204'].includes(result.error.code || '')) return { ...(await read('id, module')), levelsAvailable: false };
    return { ...result, levelsAvailable: !result.error };
}

export function roleSaveErrorResponse(error: { code?: string }, fallbackMessage: string): NextResponse {
    if (error.code === '23505') return NextResponse.json({ error: 'Ийм нэртэй дүр аль хэдийн байна' }, { status: 409 });
    if (error.code === 'P0002') return NextResponse.json({ error: 'Дүр олдсонгүй' }, { status: 404 });
    if (error.code === '23514') return NextResponse.json({ error: 'Түвшин эсвэл өгөгдлийн хүрээний утга буруу байна' }, { status: 400 });
    // PGRST202 / 42703: save_role migration хараахан хийгдээгүй.
    return safeErrorResponse(error, fallbackMessage, error.code === 'PGRST202' || error.code === '42703' ? 503 : 500);
}
