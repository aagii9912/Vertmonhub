import { NextRequest, NextResponse } from 'next/server';
import { safeEqual } from '@/lib/crypto/safe-equal';
import { supabaseAdmin } from '@/lib/supabase';
import { insertLeadOnce } from '@/lib/services/LeadService';
import { MandalaSiteLeadSchema, mandalaSiteLeadColumns } from '@/lib/leads/mandala-site';
import { logger } from '@/lib/utils/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `MANDALA_SITE_LEAD_PROJECT_ID` тохируулаагүй үед яг энэ нэртэй ганц төслийг ашиглана. */
const MANDALA_SITE_PROJECT_NAME = 'Mandala Garden';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const json = (body: object, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/**
 * Mandala Garden сайтын (landing page builder) маягтыг тохируулсан төсөлд лид болгон бүртгэнэ — сервер хооронд.
 * `requestId` = сайтын хүсэлтийн ID тул дахин илгээлт (сайтын retry) шинэ лид үүсгэхгүй, лидийн мөрийг өөрчлөхгүй.
 * Менежер оноохгүй — «Хариуцагчгүй» дараалалд орно (Lead Ads, Syncly-тэй адил).
 * Баримт: docs/features/MANDALA-SITE-LEAD-INTAKE-2026-12-02.md.
 */
export async function POST(request: NextRequest) {
    const secret = process.env.MANDALA_SITE_LEAD_SECRET;
    const projectId = process.env.MANDALA_SITE_LEAD_PROJECT_ID?.trim();
    if (!secret) {
        logger.error('Mandala site lead intake is not configured');
        return json({ error: 'Service unavailable' }, 503);
    }

    const authorization = request.headers.get('authorization');
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
    // Түлхүүргүй / буруу түлхүүртэй хүсэлтийн биеийг уншихгүй.
    if (!safeEqual(token, secret)) return json({ error: 'Unauthorized' }, 401);

    const parsed = MandalaSiteLeadSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
        return json({ error: 'Буруу өгөгдөл', details: parsed.error.flatten() }, 400);
    }

    try {
        const db = supabaseAdmin();
        // Төсөл: тохируулсан ID, эсвэл «Mandala Garden» нэртэй ганц төсөл (олон / байхгүй бол 503 — сайт дахин илгээнэ).
        const { data: projects, error: projectError } = projectId
            ? await db.from('projects').select('id, shop_id').eq('id', projectId).limit(2)
            : await db.from('projects').select('id, shop_id').ilike('name', MANDALA_SITE_PROJECT_NAME).limit(2);
        const project = !projectError && projects?.length === 1 ? projects[0] : null;
        if (!project) {
            logger.error('Mandala site lead project is unavailable', { error: projectError, matches: projects?.length ?? 0 });
            return json({ error: 'Service unavailable' }, 503);
        }

        const lead = parsed.data;
        const result = await insertLeadOnce(db, {
            shop_id: project.shop_id,
            project_id: project.id,
            client_request_id: lead.requestId,
            ...mandalaSiteLeadColumns(lead),
        }, { select: 'id, project_id' });
        if (result.ok) return json({ ok: true, leadId: result.lead.id, duplicate: result.duplicate });
        if (result.conflict) return json({ error: 'Request ID conflict' }, 409);
        throw result.error;
    } catch (error) {
        logger.error('Mandala site lead intake failed', { error });
        return json({ error: 'Хүсэлт бүртгэхэд алдаа гарлаа' }, 500);
    }
}
