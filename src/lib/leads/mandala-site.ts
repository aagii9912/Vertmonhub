/**
 * Mandala Garden сайт (mandalagarden.mn, landing page builder) → лид. `/api/integrations/mandala/leads`-ийн
 * цэвэр дүрэм: хүсэлтийн хэлбэр, лидийн багана ба тэмдэглэлийн формат.
 *
 * Сайт хүсэлтээ өөрийн DB-д хадгалаад шууд энд дамжуулна; амжилтгүй бол өөрөө дахин илгээнэ.
 * `requestId` = сайтын `leads.id` тул дахин илгээлт шинэ лид үүсгэхгүй.
 * Баримт: docs/features/MANDALA-SITE-LEAD-INTAKE-2026-12-02.md.
 */
import { z } from 'zod';
import { isMetaUtmSource, landingLeadSource } from './landing-attribution';
import { parseElysiumAttribution, type ElysiumAttribution } from './elysium';

/** Лидийн түүхэнд харагдах системийн нэр. */
export const MANDALA_SITE_ACTOR_NAME = 'Mandala сайт';
export const MANDALA_SITE_NOTE_TITLE = 'Mandala Garden сайтын маягтаар ирсэн хүсэлт.';
/** `landing_page` түлхүүрийн угтвар: `mandala/<slug>` (Elysium-ийн `event/<slug>`-тэй давхцахгүй). */
export const MANDALA_SITE_PAGE_PREFIX = 'mandala/';
const NOTE_LIMIT = 2000;

const short = (max: number) => z.string().trim().max(max);

export const MandalaSiteLeadSchema = z.object({
    /** Сайтын `leads.id` — `client_request_id`. */
    requestId: z.uuid(),
    name: short(255).nullish(),
    phone: z.string().trim().min(6).max(50),
    email: z.email().max(255).nullish(),
    /** Маягтын нэмэлт мэдээлэл (улс, хот, мессеж…) — тэмдэглэлд. */
    message: short(2000).nullish(),
    /** Сонгосон сонирхол («2 Өрөө, 3 Өрөө»). */
    interest: short(200).nullish(),
    /** Маягт илгээсэн хуудас. */
    page: z.object({
        slug: short(80).nullish(),
        title: short(255).nullish(),
        url: short(500).nullish(),
    }).nullish(),
    /** Линкийн UTM, Meta ID, fbclid, referrer-ийн домэйн — талбар бүрийг тусад нь шалгана (лид татгалзахгүй). */
    attribution: z.unknown().optional(),
});

export type MandalaSiteLead = z.infer<typeof MandalaSiteLeadSchema>;

const SLUG = /^[a-z0-9]([a-z0-9-]{0,78}[a-z0-9])?$/;

/** Хуудасны `landing_page` түлхүүр ба нэр; slug буруу бол null (лид татгалзахгүй). */
export function mandalaLandingPage(page: MandalaSiteLead['page']): { key: string; name: string } | null {
    const slug = page?.slug?.trim().toLowerCase();
    if (!slug || !SLUG.test(slug)) return null;
    return { key: `${MANDALA_SITE_PAGE_PREFIX}${slug}`, name: page?.title?.trim() || slug };
}

/** Тэмдэглэл: гарчиг, хуудас, сонирхол, маягтын нэмэлт мэдээлэл. */
export function mandalaSiteLeadNotes(lead: MandalaSiteLead): string {
    const page = mandalaLandingPage(lead.page);
    return [
        MANDALA_SITE_NOTE_TITLE,
        page ? `Хуудас: ${page.name} (/${page.key.slice(MANDALA_SITE_PAGE_PREFIX.length)})` : null,
        lead.interest ? `Сонирхол: ${lead.interest}` : null,
        lead.message || null,
    ].filter(Boolean).join('\n').slice(0, NOTE_LIMIT);
}

/** Шинэ лидийн баганууд (shop_id, project_id, client_request_id-г route нэмнэ). */
export function mandalaSiteLeadColumns(lead: MandalaSiteLead) {
    const a: ElysiumAttribution = parseElysiumAttribution(lead.attribution);
    const page = mandalaLandingPage(lead.page);
    const signals = {
        utm_source: a.utmSource ?? null,
        utm_medium: a.utmMedium ?? null,
        utm_campaign: a.utmCampaign ?? null,
        utm_content: a.utmContent ?? null,
        utm_term: a.utmTerm ?? null,
        fbclid: a.fbclid ?? null,
        facebook_campaign_id: a.utmId && isMetaUtmSource(a.utmSource) ? a.utmId : null,
        facebook_adset_id: a.adsetId ?? null,
        facebook_ad_id: a.adId ?? null,
        referrer_host: a.referrerHost ?? null,
        landing_page_purpose: null,
    };
    let pageUrl: string | null = null;
    if (page && lead.page?.url) {
        try {
            const url = new URL(lead.page.url);
            if (url.protocol === 'https:' || url.protocol === 'http:') pageUrl = `${url.origin}${url.pathname}`;
        } catch {
            pageUrl = null;
        }
    }
    return {
        // Нэргүй бол null (нэргүй лид); insertLeadOnce нэрийг normalizeLeadName-ээр цэвэрлэнэ.
        customer_name: lead.name || null,
        customer_phone: lead.phone,
        customer_email: lead.email || null,
        ...signals,
        source: landingLeadSource(signals).source,
        landing_page: page?.key ?? null,
        landing_page_name: page?.name ?? null,
        landing_page_url: pageUrl,
        notes: mandalaSiteLeadNotes(lead),
    };
}
