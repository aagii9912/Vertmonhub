/**
 * Syncly (Messenger / Instagram AI чат) → лид. `/api/integrations/syncly/leads`-ийн цэвэр дүрэм:
 * төслийн түлхүүрийн тохиргоо, хүсэлтийн хэлбэр, лидийн багана ба тэмдэглэлийн формат.
 *
 * Syncly нь сонирхогчтой чатаар ярьж утас, шаардлагыг нь (өрөө, төсөв, төлбөрийн хэлбэр) авдаг.
 * Утас авмагц тэр хүнийг энд лид болгон илгээнэ; менежер Hub дээрээ үргэлжлүүлнэ.
 * Баримт: docs/features/SYNCLY-LEAD-INTAKE-2026-11-29.md.
 */
import { z } from 'zod';
import type { LeadSource } from '@/types/property';

/** Лидийн түүхэнд харагдах системийн нэр. */
export const SYNCLY_ACTOR_NAME = 'Syncly холболт';
export const SYNCLY_NOTE_TITLE = 'Syncly AI чатаар ирсэн сонирхогч.';
export const SYNCLY_UPDATE_TITLE = 'Syncly: сонирхогчийн мэдээлэл шинэчлэгдлээ.';
const NOTE_LIMIT = 2000;
/** Нууц түлхүүрийн доод урт — богино түлхүүрийг тохиргооны алдаа гэж үзнэ (`openssl rand -base64 48` = 64). */
const MIN_SECRET_LENGTH = 32;

export class SynclyConfigError extends Error {}

/**
 * `SYNCLY_LEAD_PROJECTS`: `{ "<projects.id>": "<нууц түлхүүр>" }` JSON object. Зөвхөн энд жагсаасан
 * төслүүд Syncly-ээс лид хүлээн авна — төсөл бүр өөрийн түлхүүртэй тул нэг төслийн түлхүүр
 * нөгөө төсөлд лид бичиж чадахгүй. Тохируулаагүй бол null; буруу хэлбэртэй бол throw.
 */
export function synclyProjectSecrets(raw: string | undefined = process.env.SYNCLY_LEAD_PROJECTS): Map<string, string> | null {
    const value = raw?.trim();
    if (!value) return null;
    try {
        const parsed = z.record(z.uuid(), z.string().min(MIN_SECRET_LENGTH)).parse(JSON.parse(value));
        const entries = Object.entries(parsed).map(([projectId, secret]) => [projectId.toLowerCase(), secret] as const);
        if (entries.length === 0) return null;
        return new Map(entries);
    } catch {
        throw new SynclyConfigError('SYNCLY_LEAD_PROJECTS is malformed');
    }
}

const short = (max: number) => z.string().trim().max(max);

export const SynclyLeadSchema = z.object({
    /** Syncly-ийн харилцагчийн UUID — `client_request_id`. Нэг хүн = нэг лид. */
    requestId: z.uuid(),
    projectId: z.uuid(),
    name: short(255).nullish(),
    phone: z.string().trim().min(6).max(50),
    channel: z.enum(['messenger', 'instagram']).nullish(),
    requirements: z.object({
        purpose: z.enum(['buy', 'rent', 'invest']).nullish(),
        propertyType: short(80).nullish(),
        districts: z.array(short(60)).max(8).nullish(),
        rooms: z.number().int().min(1).max(30).nullish(),
        areaMin: z.number().positive().max(100_000).nullish(),
        budgetMin: z.number().positive().max(1_000_000_000_000).nullish(),
        budgetMax: z.number().positive().max(1_000_000_000_000).nullish(),
        paymentMethod: z.enum(['cash', 'mortgage', 'installment', 'barter', 'undecided']).nullish(),
        timeline: short(120).nullish(),
        note: short(500).nullish(),
    }).nullish(),
    /** Асуусан заруудын нэр. */
    interests: z.array(short(200)).max(10).nullish(),
    /** Харилцагчийн яг бичсэн сүүлийн асуултууд. */
    questions: z.array(short(500)).max(10).nullish(),
    /** Syncly Inbox дахь ярианы холбоос (зөвхөн https). */
    conversationUrl: z.url({ protocol: /^https$/ }).max(500).nullish(),
});

export type SynclyLead = z.infer<typeof SynclyLeadSchema>;

const PURPOSE_LABEL = { buy: 'Худалдаж авах', rent: 'Түрээслэх', invest: 'Хөрөнгө оруулалт' } as const;
const PAYMENT_LABEL = {
    cash: 'Бэлнээр', mortgage: 'Ипотек / банкны зээл', installment: 'Хуваан төлөх', barter: 'Бартер', undecided: 'Шийдээгүй',
} as const;

/** 245000000 → «245 сая», 1500000000 → «1.5 тэрбум». */
function money(amount: number): string {
    const trim = (n: number) => String(Math.round(n * 10) / 10);
    if (amount >= 1_000_000_000) return `${trim(amount / 1_000_000_000)} тэрбум`;
    if (amount >= 1_000_000) return `${trim(amount / 1_000_000)} сая`;
    return `${amount.toLocaleString('en-US')}₮`;
}

function budgetLine(min: number | null | undefined, max: number | null | undefined): string | null {
    if (min && max) return min === max ? money(max) : `${money(min)} – ${money(max)}`;
    if (max) return `${money(max)} хүртэл`;
    if (min) return `${money(min)}-аас дээш`;
    return null;
}

/** Syncly-ийн чөлөөт бичвэрийн төрлийг `property_type` enum-д буулгана; танигдаагүй бол null (тэмдэглэлд үлдэнэ). */
export function synclyPropertyType(raw: string | null | undefined): 'apartment' | 'house' | 'office' | 'land' | 'commercial' | null {
    const value = raw?.trim().toLowerCase() ?? '';
    if (!value) return null;
    if (/орон\s*сууц|байр|apartment/.test(value)) return 'apartment';
    if (/хаус|амины|house/.test(value)) return 'house';
    if (/оффис|office/.test(value)) return 'office';
    if (/газар|зуслан|land/.test(value)) return 'land';
    if (/үйлчилгээ|худалдаа|commercial/.test(value)) return 'commercial';
    return null;
}

/**
 * Шаардлагын мөрүүд («Шошго: утга»). Лидийн `notes` ба давтан илгээлтийн түүхийн бичлэг хоёулаа
 * эндээс гарна — багананд багтахгүй зүйл (зорилго, төлбөрийн хэлбэр, хугацаа, асуултууд) алдагдахгүй.
 */
export function synclyLeadLines(lead: SynclyLead): string[] {
    const r = lead.requirements ?? {};
    const lines: (string | null)[] = [
        r.purpose ? `Зорилго: ${PURPOSE_LABEL[r.purpose]}` : null,
        r.propertyType ? `Төрөл: ${r.propertyType}` : null,
        r.rooms ? `Өрөө: ${r.rooms}` : null,
        r.areaMin ? `Талбай: ${r.areaMin} м²-аас` : null,
        r.districts?.length ? `Байршил: ${r.districts.join(', ')}` : null,
        ((budget) => (budget ? `Төсөв: ${budget}` : null))(budgetLine(r.budgetMin, r.budgetMax)),
        r.paymentMethod ? `Төлбөр: ${PAYMENT_LABEL[r.paymentMethod]}` : null,
        r.timeline ? `Хугацаа: ${r.timeline}` : null,
        r.note ? `Нэмэлт: ${r.note}` : null,
        lead.interests?.length ? `Сонирхсон зар: ${lead.interests.join('; ')}` : null,
        lead.questions?.length ? `Асуусан: ${lead.questions.map((q) => `«${q}»`).join(' ')}` : null,
        lead.conversationUrl ? `Яриа: ${lead.conversationUrl}` : null,
    ];
    return lines.filter((line): line is string => Boolean(line));
}

function withTitle(title: string, lead: SynclyLead): string {
    return [title, ...synclyLeadLines(lead)].join('\n').slice(0, NOTE_LIMIT);
}

export const synclyLeadNotes = (lead: SynclyLead): string => withTitle(SYNCLY_NOTE_TITLE, lead);
export const synclyUpdateNote = (lead: SynclyLead): string => withTitle(SYNCLY_UPDATE_TITLE, lead);

/** Шинэ лидийн баганууд (shop_id, project_id, client_request_id-г route нэмнэ). */
export function synclyLeadColumns(lead: SynclyLead) {
    const r = lead.requirements ?? {};
    const source: LeadSource = lead.channel === 'instagram' ? 'instagram' : 'messenger';
    return {
        // Нэргүй бол null (нэргүй лид); insertLeadOnce нэрийг normalizeLeadName-ээр цэвэрлэнэ.
        customer_name: lead.name ?? null,
        customer_phone: lead.phone,
        source,
        preferred_rooms: r.rooms ?? null,
        preferred_type: synclyPropertyType(r.propertyType),
        preferred_district: r.districts?.length ? r.districts.join(', ').slice(0, 100) : null,
        preferred_size_min: r.areaMin ?? null,
        budget_min: r.budgetMin ?? null,
        budget_max: r.budgetMax ?? null,
        notes: synclyLeadNotes(lead),
    };
}
