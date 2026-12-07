import { NextResponse } from 'next/server';
import { getUserShop, getUserId } from '@/lib/auth/supabase-auth';
import { resolvePermissions } from '@/lib/auth/require-permission';
import { supabaseAdmin } from '@/lib/supabase';
import { resolveManagerIdentity, isPersonalMode } from '@/lib/sales/manager-identity';
import { safeErrorResponse } from '@/lib/utils/safe-error';

/**
 * GET /api/dashboard/mode
 * Дашбоардын горимыг СЕРВЕР талд шийднэ (client role-таамаглал биш):
 * • personal — sales_manager role-той ЭСВЭЛ sales_managers бүртгэлд идэвхтэй
 *   таарсан (админ биш) хэрэглэгч → «Миний самбар».
 * • org — бусад бүгд (админ, marketing, viewer...) → нэгдсэн самбар.
 *   marketingHome — `marketing` дүртэй (админ биш) хэрэглэгчийн нүүр нь маркетингийн самбар
 *   (контент төлөвлөгөө, хуудас, төсөв; лид/гэрээгээр хэмжихгүй). canViewMarketing — marketing-roi
 *   эрхтэй бусад хэрэглэгч (захирал) самбар дээр «Борлуулалт / Маркетинг» сэлгэнэ.
 *   `mode` өөрчлөгдөхгүй (тайлангийн менежер сонгох дүрэм хэвээр).
 * Анхаар: roster хоосон үед багийн зорилтын (my-stats, kpi-report) «бүгдэд харуулах» fallback-ийг ЭНД
 * хэрэглэхгүй — эс бөгөөс бүх role personal болчихно.
 *
 * managerName — user_profiles/roster-оос гарсан КАНОН нэр; attribution
 * тамгалахад (уулзалт г.м) мөн үүнийг ашиглана.
 */
export async function GET() {
    try {
        const [authShop, uid] = await Promise.all([getUserShop(), getUserId()]);
        if (!authShop || !uid) {
            return NextResponse.json({
                mode: 'org',
                managerName: null,
                isManager: false,
                canViewTeam: false,
                marketingHome: false,
                canViewMarketing: false,
            });
        }

        const [perms, identity] = await Promise.all([
            resolvePermissions(),
            resolveManagerIdentity(supabaseAdmin(), authShop.id, uid),
        ]);
        if (!perms) return NextResponse.json({ error: 'Нэвтрэх шаардлагатай' }, { status: 401 });

        const role = perms?.role || 'viewer';
        const modules = perms?.permissions.modules || [];
        const isAdmin = role === 'admin' || role === 'super_admin';
        const personal = isPersonalMode(role, perms.permissions.dataScope, identity.isManager);
        const canViewTeam = !personal && (role === 'super_admin' || modules.includes('reports'));
        const canViewMarketing = !personal && (role === 'super_admin' || modules.includes('marketing-roi'));
        const marketingHome = canViewMarketing && !isAdmin && role === 'marketing';

        return NextResponse.json({
            mode: personal ? 'personal' : 'org',
            managerName: identity.managerName,
            isManager: personal,
            canViewTeam,
            marketingHome,
            canViewMarketing,
        });
    } catch (error) {
        return safeErrorResponse(error, 'Дашбоардын горим унших алдаа');
    }
}
