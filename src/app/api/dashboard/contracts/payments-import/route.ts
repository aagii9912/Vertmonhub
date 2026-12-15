import { NextResponse } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase';
import { getUserId } from '@/lib/auth/supabase-auth';
import { resolvePermissions } from '@/lib/auth/require-permission';
import { withRoute } from '@/lib/api/route';
import { ERP_LIMITS } from '@/lib/erp/import';
import { dateSchema } from '@/lib/marketing/performance';
import { hasFinanceAccess } from '@/lib/finance/access';
import { resolveSalesProjectScope } from '@/lib/sales/project-scope';
import { resolveManagerIdentity } from '@/lib/sales/manager-identity';
import { commitReceiptImport, deleteCashReport, listCashReports, previewReceiptImport } from '@/lib/services/ContractReceiptImportService';

export const runtime = 'nodejs';
export const maxDuration = 60;
const noCache = { 'Cache-Control': 'no-store' };

const flag = z.preprocess(value => value === 'true' || value === '1' || value === true, z.boolean());
const FormSchema = z.object({
    action: z.enum(['preview', 'commit']),
    planHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    requestId: z.string().uuid().optional(),
    // Мөрийн дугаар → гараар сонгосон гэрээ (null = «Гэрээгүй»). Гэрээ shop-ийнх эсэхийг төлөвлөгөө ба RPC шалгана.
    assignments: z.record(z.string().regex(/^\d{1,7}$/), z.string().uuid().nullable()).optional(),
    periodFrom: dateSchema.optional(),
    periodTo: dateSchema.optional(),
    reviewed: flag,
});
const field = (form: FormData, name: string) => {
    const value = form.get(name);
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};
const json = (value: string | undefined): unknown => {
    if (value === undefined) return undefined;
    try { return JSON.parse(value); } catch { return null; }
};

/**
 * Хаалт (гэрээний бичих/устгах эрхийн дараа): мөнгөн урсгал тул санхүүгийн эрх, төслийн хүрээгүй (удирдлагын) хэрэглэгч.
 * Урьдчилан харахад ч мөнгөн дүн, РД харагдах тул бүх үйлдэлд ижил.
 */
async function gate(shopId: string): Promise<NextResponse | { userId: string }> {
    const [permissions, userId] = await Promise.all([resolvePermissions(), getUserId()]);
    if (!userId) return NextResponse.json({ error: 'Нэвтрэх шаардлагатай' }, { status: 401 });
    if (!hasFinanceAccess(permissions)) return NextResponse.json({ error: 'Мөнгөн урсгалын тайлан оруулахад санхүүгийн эрх шаардлагатай' }, { status: 403 });
    const scope = await resolveSalesProjectScope(supabaseAdmin(), shopId);
    if (scope.projectIds !== null) return NextResponse.json({ error: 'Орлого импорт удирдлагад зориулагдсан' }, { status: 403 });
    return { userId };
}

// ============================================
// GET /api/dashboard/contracts/payments-import — оруулсан «Касс, харилцахын тайлан» файлууд (мөргүй).
// ============================================
export const GET = withRoute({ module: 'contracts', access: 'write', error: 'Орлогын тайлангийн түүх уншиж чадсангүй' }, async ({ shop }) => {
    const allowed = await gate(shop.id);
    if (allowed instanceof NextResponse) return allowed;
    const result = await listCashReports({ db: supabaseAdmin(), shopId: shop.id });
    return NextResponse.json(result.body, { status: result.status, headers: noCache });
});

// ============================================
// POST /api/dashboard/contracts/payments-import (multipart)
// «Орлого импорт»: ERP-ийн «Касс, харилцахын тайлан» (.xlsx/.csv) → мөнгөн урсгалын эх. Гэрээний төлсөн дүнд бичихгүй.
// file + action: 'preview' (юу ч бичихгүй; periodFrom/periodTo, assignments) | 'commit' (+ planHash, requestId, reviewed).
// ============================================
export const POST = withRoute({ module: 'contracts', access: 'write', error: 'Орлого импорт амжилтгүй. Дахин оролдоно уу.' }, async ({ request, shop }) => {
    const allowed = await gate(shop.id);
    if (allowed instanceof NextResponse) return allowed;
    if (Number(request.headers.get('content-length')) > ERP_LIMITS.bytes + 65536) {
        return NextResponse.json({ error: 'Файл 4 MB-аас ихгүй байна' }, { status: 413 });
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!form || !(file instanceof File)) return NextResponse.json({ error: '4 MB хүртэл .xlsx эсвэл .csv файл сонгоно уу' }, { status: 400 });
    const parsed = FormSchema.safeParse({
        action: field(form, 'action'), planHash: field(form, 'planHash'), requestId: field(form, 'requestId'),
        assignments: json(field(form, 'assignments')), periodFrom: field(form, 'periodFrom'), periodTo: field(form, 'periodTo'),
        reviewed: field(form, 'reviewed'),
    });
    if (!parsed.success) return NextResponse.json({ error: 'Импортын хүсэлт буруу байна' }, { status: 400 });
    const input = parsed.data;
    if (!!input.periodFrom !== !!input.periodTo) return NextResponse.json({ error: 'Хугацааны эхлэх, дуусах өдрийг хоёуланг нь оруулна уу' }, { status: 400 });

    const db = supabaseAdmin();
    const context = { db, shopId: shop.id };
    const upload = { name: file.name, buffer: await file.arrayBuffer() };
    const assignments = new Map(Object.entries(input.assignments ?? {}).map(([row, contractId]) => [Number(row), contractId]));
    const period = input.periodFrom && input.periodTo ? { from: input.periodFrom, to: input.periodTo } : null;
    let result;
    if (input.action === 'preview') {
        result = await previewReceiptImport(context, upload, { assignments, period });
    } else {
        if (!input.planHash || !input.requestId) return NextResponse.json({ error: 'Эхлээд файлаа шалгана уу' }, { status: 400 });
        const identity = await resolveManagerIdentity(db, shop.id, allowed.userId);
        result = await commitReceiptImport(context, upload, {
            assignments, period, planHash: input.planHash, requestId: input.requestId, reviewed: input.reviewed,
            actorId: allowed.userId, actorName: identity.managerName ?? identity.fullName ?? null,
        });
    }
    return NextResponse.json(result.body, { status: result.status, headers: noCache });
});

// ============================================
// DELETE /api/dashboard/contracts/payments-import?id= — буруу оруулсан файлыг буцаана (аудиттай; өмнөх файл дахин давамгайлна).
// ============================================
export const DELETE = withRoute({ module: 'contracts', access: 'delete', error: 'Файлыг буцааж чадсангүй. Дахин оролдоно уу.' }, async ({ request, shop }) => {
    const allowed = await gate(shop.id);
    if (allowed instanceof NextResponse) return allowed;
    const id = z.string().uuid().safeParse(request.nextUrl.searchParams.get('id'));
    if (!id.success) return NextResponse.json({ error: 'Файлын дугаар буруу байна' }, { status: 400 });
    const result = await deleteCashReport({ db: supabaseAdmin(), shopId: shop.id }, id.data, allowed.userId);
    return NextResponse.json(result.body, { status: result.status, headers: noCache });
});
