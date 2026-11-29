import { NextRequest, NextResponse } from 'next/server';
import { safeEqual } from '@/lib/crypto/safe-equal';
import { supabaseAdmin } from '@/lib/supabase';
import { insertLeadOnce } from '@/lib/services/LeadService';
import { logLeadActivity } from '@/lib/leads/activities';
import {
    SYNCLY_ACTOR_NAME, SynclyConfigError, SynclyLeadSchema, synclyLeadColumns, synclyProjectSecrets, synclyUpdateNote,
} from '@/lib/leads/syncly';
import { logger } from '@/lib/utils/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const json = (body: object, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/**
 * Syncly (Messenger / Instagram AI чат) утас авсан сонирхогчоо энд лид болгон илгээнэ — сервер хооронд.
 *
 * Зөвхөн `SYNCLY_LEAD_PROJECTS`-д жагсаасан төслүүд хүлээн авна; төсөл бүр өөрийн Bearer түлхүүртэй.
 * `requestId` = Syncly-ийн харилцагчийн UUID тул нэг хүн нэг л лид болно: дахин илгээхэд лидийн
 * мөрийг ӨӨРЧЛӨХГҮЙ (менежерийн засвар, төлөв, хариуцагч хэвээр), шинэчлэгдсэн мэдээллийг түүхэнд бичнэ.
 * Баримт: docs/features/SYNCLY-LEAD-INTAKE-2026-11-29.md.
 */
export async function POST(request: NextRequest) {
    let secrets: Map<string, string> | null;
    try {
        secrets = synclyProjectSecrets();
    } catch (error) {
        if (!(error instanceof SynclyConfigError)) throw error;
        logger.error('Syncly lead intake is misconfigured');
        return json({ error: 'Service unavailable' }, 503);
    }
    if (!secrets) {
        logger.error('Syncly lead intake is not configured');
        return json({ error: 'Service unavailable' }, 503);
    }

    const authorization = request.headers.get('authorization');
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
    // Түлхүүргүй хүсэлтийн биеийг уншихгүй.
    if (!token) return json({ error: 'Unauthorized' }, 401);

    const parsed = SynclyLeadSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
        // Буруу хэлбэртэй биеийг зөвхөн аль нэг төслийн хүчинтэй түлхүүртэй илгээгчид тайлбарлана.
        const knownSender = [...secrets.values()].some((secret) => safeEqual(token, secret));
        return knownSender
            ? json({ error: 'Буруу өгөгдөл', details: parsed.error.flatten() }, 400)
            : json({ error: 'Unauthorized' }, 401);
    }

    // Түлхүүрийг ТӨСЛӨӨР нь шалгана: нэг төслийн түлхүүр нөгөө төсөлд лид бичиж чадахгүй. Жагсаалтад
    // байхгүй төсөл ба буруу түлхүүр хоёулаа 401 — аль төсөл холбогдсоныг гаднаас таах боломжгүй.
    const projectId = parsed.data.projectId.toLowerCase();
    const expected = secrets.get(projectId);
    if (!expected || !safeEqual(token, expected)) return json({ error: 'Unauthorized' }, 401);

    try {
        const db = supabaseAdmin();
        const { data: project, error: projectError } = await db
            .from('projects')
            .select('id, shop_id')
            .eq('id', projectId)
            .maybeSingle();
        if (projectError || !project) {
            logger.error('Syncly lead project is unavailable', { error: projectError });
            return json({ error: 'Service unavailable' }, 503);
        }

        const lead = parsed.data;
        const result = await insertLeadOnce(db, {
            shop_id: project.shop_id,
            project_id: project.id,
            client_request_id: lead.requestId,
            ...synclyLeadColumns(lead),
        }, { select: 'id, project_id' });

        if (result.ok) {
            const leadId = result.lead.id as string;
            if (result.duplicate) {
                // Syncly зөвхөн мэдээлэл өөрчлөгдөхөд дахин илгээдэг (шинэ шаардлага, шинэ асуулт).
                await logLeadActivity(db, {
                    shopId: project.shop_id,
                    leadId,
                    type: 'system',
                    content: synclyUpdateNote(lead),
                    meta: { integration: 'syncly' },
                    createdByName: SYNCLY_ACTOR_NAME,
                });
            }
            return json({ ok: true, leadId, duplicate: result.duplicate });
        }
        if (result.conflict) return json({ error: 'Request ID conflict' }, 409);
        throw result.error;
    } catch (error) {
        logger.error('Syncly lead intake failed', { error });
        return json({ error: 'Хүсэлт бүртгэхэд алдаа гарлаа' }, 500);
    }
}
