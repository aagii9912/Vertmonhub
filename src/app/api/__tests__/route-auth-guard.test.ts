import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Wave 3 (docs/archive/REVIEW-2026-09-11.md): API route бүр өөрөө auth шалгадаг байх ёстой —
 * middleware /api/*-г хамгаалдаггүй. 2026-09 review-д `analyze-messages` шиг auth-гүй,
 * service-role route олдсон тул статик хамгаалалт: route.ts бүрт дор хаяж нэг auth/gate
 * дуудлага байх ёстой (нийтийн/гарын үсэгтэй route-уудыг ил allow-list-ээр).
 *
 * Шинэ нийтийн route нэмбэл ЗААВАЛ энд бүртгэж, шалтгааныг нь бичнэ.
 */
const API_ROOT = path.join(process.cwd(), 'src', 'app', 'api');

/** Нийтэд нээлттэй (эсвэл өөрийн гарын үсэг/токеноор хамгаалагдсан) route-ууд. */
const PUBLIC_ROUTES: Record<string, string> = {
    'auth/login': 'нэвтрэх урсгал; Meta integration endpoints require marketing permission',
    'health': 'health probe (нууц мэдээлэлгүй)',
    'push/vapid': 'VAPID public key',
    'admin/import/templates': 'Excel загвар татах (өгөгдөлгүй)',
    'webhook': 'Meta X-Hub-Signature-256 гарын үсэг (verifyWebhookSignature); DM + Lead Ads leadgen',
    'meta/data-deletion': 'Meta signed_request HMAC',
    'leads': 'гадаад landing page-ийн лид intake (Turnstile + origin + rate limit)',
    'integrations/elysium/leads': 'сервер хоорондын intake: ELYSIUM_LEAD_SYNC_SECRET Bearer token (safeEqual)',
    'integrations/mandala/leads': 'сервер хоорондын intake (Mandala Garden сайт): MANDALA_SITE_LEAD_SECRET Bearer token (safeEqual)',
    'integrations/syncly/leads': 'сервер хоорондын intake (Syncly AI чат): SYNCLY_LEAD_PROJECTS-д жагсаасан төсөл бүрийн Bearer token (safeEqual)',
    'integrations/orshin/inventory': 'сервер хоорондын уншилт (3D үзүүлэн): ORSHIN_INVENTORY_SECRET Bearer token (safeEqual); үнэ, хувийн мэдээлэлгүй',
    'feedback': 'нийтийн feedback widget',
};

const GATE = /\b(withRoute(?:<[^()]*?>)?|requireModule|requireAnyModule|requireModuleWrite|requireModuleDelete|requireWrite|requireDelete|resolvePermissions|getUserShop|getUserId|getAuthUser|resolveApiUser|prepareAssistantRequest|getAdminUser|requireAdmin|isAuthorizedCron|verifyWebhookSignature|assertShopAccess)\s*\(/;

function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const p = path.join(dir, name);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (name === 'route.ts') out.push(p);
    }
    return out;
}

function isPublic(rel: string): boolean {
    return Object.keys(PUBLIC_ROUTES).some((pub) => rel === pub || rel.startsWith(pub + '/'));
}

describe('API route auth guard', () => {
    const routes = walk(API_ROOT).map((p) => ({
        abs: p,
        rel: path.relative(API_ROOT, path.dirname(p)).split(path.sep).join('/'),
    }));

    it('finds the API routes', () => {
        expect(routes.length).toBeGreaterThan(50);
    });

    it('every non-public route.ts calls an auth gate', () => {
        const unguarded = routes
            .filter((r) => !isPublic(r.rel))
            .filter((r) => !GATE.test(readFileSync(r.abs, 'utf8')))
            .map((r) => r.rel);
        expect(unguarded, `auth gate-гүй route: ${unguarded.join(', ')}`).toEqual([]);
    });

    it('public allow-list entries still exist (устгасан бол жагсаалтаас хас)', () => {
        const rels = new Set(routes.map((r) => r.rel));
        const stale = Object.keys(PUBLIC_ROUTES).filter((pub) => ![...rels].some((r) => r === pub || r.startsWith(pub + '/')));
        expect(stale).toEqual([]);
    });
});
