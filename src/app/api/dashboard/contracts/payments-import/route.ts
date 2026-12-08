import { NextResponse } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase';
import { withRoute } from '@/lib/api/route';
import { ERP_LIMITS } from '@/lib/erp/import';
import { commitReceiptImport, previewReceiptImport } from '@/lib/services/ContractReceiptImportService';

export const runtime = 'nodejs';
export const maxDuration = 60;
const noCache = { 'Cache-Control': 'no-store' };

const rowNumber = z.coerce.number().int().positive().max(1_000_000);
const FormSchema = z.object({
    action: z.enum(['preview', 'commit']),
    planHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    // Мөрийн дугаар → гараар сонгосон гэрээ («Тохироогүй» мөр). Гэрээ shop-ийнх эсэхийг төлөвлөгөө шалгана.
    assignments: z.record(z.string().regex(/^\d{1,7}$/), z.string().uuid()).optional(),
    skip: z.array(rowNumber).max(5000).optional(),
});
const field = (form: FormData, name: string) => {
    const value = form.get(name);
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};
const json = (value: string | undefined): unknown => {
    if (value === undefined) return undefined;
    try { return JSON.parse(value); } catch { return null; }
};

// ============================================
// POST /api/dashboard/contracts/payments-import (multipart)
// «Орлого импорт»: банкны орлогын хуулга (.xlsx/.csv) → гэрээний орлого.
// file + action: 'preview' (юу ч бичихгүй) | 'commit' (planHash, assignments, skip).
// Хаалт гэрээний «Төлбөр бүртгэх» POST /api/dashboard/contracts/[id]/payments-тэй ижил: `contracts` бичих эрх + getUserShop.
// ============================================
export const POST = withRoute({ module: 'contracts', access: 'write', error: 'Орлого импорт амжилтгүй. Дахин оролдоно уу.' }, async ({ request, shop }) => {
    if (Number(request.headers.get('content-length')) > ERP_LIMITS.bytes + 65536) {
        return NextResponse.json({ error: 'Файл 4 MB-аас ихгүй байна' }, { status: 413 });
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!form || !(file instanceof File)) return NextResponse.json({ error: '4 MB хүртэл .xlsx эсвэл .csv файл сонгоно уу' }, { status: 400 });
    const parsed = FormSchema.safeParse({
        action: field(form, 'action'), planHash: field(form, 'planHash'),
        assignments: json(field(form, 'assignments')), skip: json(field(form, 'skip')),
    });
    if (!parsed.success) return NextResponse.json({ error: 'Импортын хүсэлт буруу байна' }, { status: 400 });
    const input = parsed.data;

    const context = { db: supabaseAdmin(), shopId: shop.id };
    const upload = { name: file.name, buffer: await file.arrayBuffer() };
    const assignments = new Map(Object.entries(input.assignments ?? {}).map(([row, contractId]) => [Number(row), contractId]));
    let result;
    if (input.action === 'preview') {
        result = await previewReceiptImport(context, upload, { assignments });
    } else {
        if (!input.planHash) return NextResponse.json({ error: 'Эхлээд файлаа шалгана уу' }, { status: 400 });
        result = await commitReceiptImport(context, upload, { assignments, planHash: input.planHash, skip: new Set(input.skip ?? []) });
    }
    return NextResponse.json(result.body, { status: result.status, headers: noCache });
});
