import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminUser } from '@/lib/admin/auth';
import { logAdminAudit } from '@/lib/admin/audit';
import { supabaseAdmin } from '@/lib/supabase';
import { safeErrorResponse } from '@/lib/utils/safe-error';

const updateSchema = z.object({
    name: z.string().trim().min(1).max(160).optional(),
    location: z.string().trim().max(200).nullable().optional(),
    district: z.string().trim().max(120).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    status: z.enum(['active', 'planned', 'on_hold', 'completed']).optional(),
    /** Display switch: a model is shown together with its register area (migration 20261127150000). */
    model_with_area: z.boolean().optional(),
    /** Reports switch: barter contracts are left out of sales figures (migration 20261201120000). */
    barter_excluded_from_sales: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0);

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const admin = await getAdminUser();
        if (!admin) return NextResponse.json({ error: 'Super admin эрх шаардлагатай' }, { status: 403 });
        const { id } = await params;
        if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: 'Төслийн ID буруу байна' }, { status: 400 });
        const parsed = updateSchema.safeParse(await request.json());
        if (!parsed.success) return NextResponse.json({ error: 'Төслийн мэдээлэл буруу байна' }, { status: 400 });

        const db = supabaseAdmin();
        const { data: existing, error: readError } = await db.from('projects')
            .select('id, shop_id').eq('id', id).maybeSingle();
        if (readError) return safeErrorResponse(readError, 'Төсөл уншихад алдаа гарлаа');
        if (!existing) return NextResponse.json({ error: 'Төсөл олдсонгүй' }, { status: 404 });

        if (parsed.data.name) {
            const { data: duplicate, error: duplicateError } = await db.from('projects')
                .select('id').eq('shop_id', existing.shop_id).eq('name', parsed.data.name).neq('id', id).maybeSingle();
            if (duplicateError) return safeErrorResponse(duplicateError, 'Төслийн нэр шалгахад алдаа гарлаа');
            if (duplicate) return NextResponse.json({ error: 'Ийм нэртэй төсөл энэ байгууллагад байна' }, { status: 409 });
        }

        const { data: project, error } = await db.from('projects')
            .update(parsed.data).eq('id', id).select('*, shops(name)').single();
        if (error) {
            if (parsed.data.barter_excluded_from_sales !== undefined && (error.code === '42703' || error.code === 'PGRST204')) {
                return NextResponse.json({ error: '«Бартер гэрээг борлуулалтад тооцохгүй» тохиргоо хараахан суулгагдаагүй байна (migration 20261201120000)' }, { status: 503 });
            }
            if (parsed.data.model_with_area !== undefined && (error.code === '42703' || error.code === 'PGRST204')) {
                return NextResponse.json({ error: '«Загварыг м²-тай харуулах» тохиргоо хараахан суулгагдаагүй байна (migration 20261127150000)' }, { status: 503 });
            }
            return safeErrorResponse(error, 'Төсөл шинэчлэхэд алдаа гарлаа');
        }
        await logAdminAudit({ actorId: admin.id, action: 'project.update', targetId: id, meta: { shop_id: existing.shop_id, ...(parsed.data.model_with_area === undefined ? {} : { model_with_area: parsed.data.model_with_area }),
            ...(parsed.data.barter_excluded_from_sales === undefined ? {} : { barter_excluded_from_sales: parsed.data.barter_excluded_from_sales }) } });
        return NextResponse.json({ project });
    } catch (error) {
        return safeErrorResponse(error, 'Төсөл шинэчлэхэд алдаа гарлаа');
    }
}
