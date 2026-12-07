import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUserId, supabaseAdmin } from '@/lib/auth/supabase-auth';
import { getAdminUser } from '@/lib/admin/auth';
import { loadUserAccess } from '@/lib/admin/user-access';
import { safeErrorResponse } from '@/lib/utils/safe-error';

/**
 * GET /api/admin/users/access?userId= — хэрэглэгчийн «Бодит эрх»: дүрийн модулиуд, төсөл бүрийн
 * өгөгдлийн хүрээ, менежерийн бүртгэлийн холбоос, өдрийн тайлан бэлтгэх эсэх, шалтгаан. Зөвхөн super_admin.
 */
export async function GET(request: NextRequest) {
    try {
        if (!await getUserId()) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        const admin = await getAdminUser();
        if (!admin || admin.role !== 'super_admin') return NextResponse.json({ error: 'Super admin эрх шаардлагатай' }, { status: 403 });
        const userId = z.uuid().safeParse(request.nextUrl.searchParams.get('userId'));
        if (!userId.success) return NextResponse.json({ error: 'Хэрэглэгч буруу байна' }, { status: 400 });
        const access = await loadUserAccess(supabaseAdmin(), userId.data);
        if (!access) return NextResponse.json({ error: 'Хэрэглэгч олдсонгүй' }, { status: 404 });
        return NextResponse.json({ access }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        return safeErrorResponse(error, 'Хэрэглэгчийн эрхийг уншихад алдаа гарлаа');
    }
}
