/**
 * «Өдрийн тайлан» — төслийн багийн өдөр бүрийн тайлан (Mandala Garden, Elysium-ийн загвар): утасны
 * шугам бүрийн ирсэн дуудлага, чат, уулзалтыг менежерээр нь хүснэгтлээд уулзалтын жагсаалт, тэмдэглэл,
 * «Тайлан хийж гүйцэтгэсэн»-ийг нэмнэ. Client-safe, pure (DB-гүй): сервер `daily-report-load.ts`.
 *
 * Эх сурвалж — ТААМАГЛАХГҮЙ:
 *  • Уулзалт = property_viewings `completed` (устгаагүй), уулзалтын УБ өдрөөр, `sales_manager_name`-ээр
 *    (менежерийн KPI-тай ижил дүрэм). Төрөл: Шинэ / Давтан / Захиалагч · шинэ / Захиалагч · бусад (`meeting_type`;
 *    «Захиалагч»-ийг 2026-12-08-нд задалсан — хуучин `existing_buyer` «бусад»), төрөлгүй хуучин мөр «Ангилаагүй».
 *    Тэмдэглэл нь уулзалтын `agent_notes` + `customer_feedback`. Гараар засахгүй.
 *  • Утасны шугамын дуудлага, чат = менежерүүдийн өдөр бүр оруулсан тоо (`daily_report_counts`).
 *    CallPro-гийн экспорт менежерээр задрахгүй, хотын дугаарын ихэнх дуудлага лид болдоггүй тул CRM-ийн
 *    лидийн дуудлагаас (lead_activities) гаргахгүй. Оруулаагүй нүд хоосон (`null`) — 0 биш.
 *    Ээлжийн менежер төслийн бүх менежерийн тоог оруулж болно (2026-10-19): нүд бүр хэн оруулсныг
 *    (`authors`), өөрчлөлт бүр түүхийг (`daily_report_changes`, хуучин → шинэ) хадгална.
 *  • Шинэ лид = тухайн УБ өдөр бүртгэгдсэн (`created_at`), устгаагүй лид, ОДООГИЙН хариуцагчаар
 *    (`sales_manager_name`; хариуцагчгүй бол «Оноогдоогүй»), эх үүсвэрээр (`source`). Зөвхөн тоо —
 *    нэр, утас гаргахгүй (эзэмшигчийн шийдвэр 2026-10-22). Гараар засахгүй. Эзэмшигч мөн өдөр түр
 *    нуусан (`NEW_LEADS_SECTION_ENABLED`): loader лид уншихгүй, `leads: null` → хэсэг гарахгүй.
 *  • Утсаар бүртгэсэн лид (`source = phone`) = утсаар ярьсан дуудлага, гэхдээ аль шугамаар ирсэн нь
 *    тодорхойгүй тул дуудлагын тоонд АВТОМАТААР НЭМЭХГҮЙ: менежерийн бүх шугамын оруулсан дуудлагатай
 *    харьцуулж, оруулаагүй эсвэл бага бол анхааруулна (`phoneLeadChecks`, эзэмшигчийн шийдвэр 2026-10-22).
 *    Эзэмшигч мөн өдөр түр унтраасан (`PHONE_LEAD_CHECK_ENABLED`).
 *  • Загвар (шугам, ангилал, чатын суваг, менежерийн дараалал/товчлол) нь төсөл бүрийн тохиргоо.
 */
import { z } from 'zod';
import { formatStaffPhone } from '@/lib/admin/staff-profile';
import { SOURCES, sourceLabel } from '@/lib/leads/labels';
import { daySpan } from '@/lib/sales/activity';
import { ubDateStr } from '@/lib/utils/date';
import { MEETING_TYPE_META, MEETING_TYPES, WEEKDAYS_MN, type MeetingType } from '@/lib/viewings/labels';

/** «Шинэ лид» хэсэг (хүснэгт, дүгнэлт, хуулах текст, AI) — эзэмшигч 2026-10-22 түр нуусан; асаахад true. */
export const NEW_LEADS_SECTION_ENABLED = false;

export const CALL_CATEGORIES = ['new', 'repeat', 'other'] as const;
export type CallCategory = (typeof CALL_CATEGORIES)[number];
export const CALL_CATEGORY_LABEL: Record<CallCategory, string> = { new: 'Шинэ', repeat: 'Захиалагч, давтан', other: 'Бусад' };

/** Нэг нүдний дээд утга (оруулах алдаанаас сэргийлнэ; DB-ийн CHECK-тэй ижил). */
export const DAILY_COUNT_MAX = 10_000;
export const DAILY_LIMITS = { lines: 6, chats: 4, managers: 30, note: 1000, generalNote: 2000 } as const;
/** Огнооны мужаар нэгтгэх хамгийн урт хугацаа (өдөр). */
export const DAILY_RANGE_MAX_DAYS = 92;
/** `call.<шугам>.<ангилал|total>` эсвэл `chat.<суваг>` — DB-ийн CHECK-тэй ижил. */
export const DAILY_METRIC_PATTERN = /^(call\.[a-z0-9]{1,16}\.(total|new|repeat|other)|chat\.[a-z0-9]{1,16})$/;
/** Хариуцагчгүй уулзалтын баганы түлхүүр. */
export const UNASSIGNED = '';

const KeySchema = z.string().regex(/^[a-z0-9]{1,16}$/, 'Түлхүүр буруу байна');
const LabelSchema = z.string().trim().min(1, 'Нэр хоосон байна').max(40, 'Нэр 40 тэмдэгтээс ихгүй');

export const DailyReportConfigSchema = z.object({
    /** Тайлангийн гарчиг («Мандала Гарден баг»); хоосон бол «<төсөл> баг». */
    title: z.string().trim().max(80).nullish().transform(value => value || null),
    lines: z.array(z.object({
        key: KeySchema,
        /** Утасны дугаар/нэр: «7575-8000», «****-7711». */
        label: LabelSchema,
        /** Хоосон = зөвхөн нийт тоо; эс бөгөөс ангиллаар (Шинэ / Захиалагч, давтан / Бусад). */
        categories: z.array(z.enum(CALL_CATEGORIES)).max(CALL_CATEGORIES.length).default([]),
    }).strict()).max(DAILY_LIMITS.lines).default([]),
    chats: z.array(z.object({ key: KeySchema, label: LabelSchema }).strict()).max(DAILY_LIMITS.chats).default([]),
    /** Баганын дараалал, товчлол. null = идэвхтэй бүх менежер нэрийн дарааллаар. */
    managers: z.array(z.object({
        name: z.string().trim().min(1).max(120),
        short: z.string().trim().min(1, 'Товчлол хоосон байна').max(6, 'Товчлол 6 тэмдэгтээс ихгүй'),
    }).strict()).max(DAILY_LIMITS.managers).nullish().transform(value => value ?? null),
    /** Хугацааны нэгтгэлийг нэг менежерээр шүүх сонголт (төсөл бүрийн тохиргоо; анхдагч: унтраалттай). */
    managerFilter: z.boolean().optional(),
}).strict().superRefine((config, ctx) => {
    const duplicate = (values: string[]) => values.find((value, index) => values.indexOf(value) !== index);
    if (duplicate(config.lines.map(line => line.key))) ctx.addIssue({ code: 'custom', message: 'Шугамын түлхүүр давхардсан байна' });
    if (duplicate(config.chats.map(chat => chat.key))) ctx.addIssue({ code: 'custom', message: 'Чатын сувгийн түлхүүр давхардсан байна' });
    if (config.lines.some(line => duplicate(line.categories))) ctx.addIssue({ code: 'custom', message: 'Ангилал давхардсан байна' });
    if (config.managers && duplicate(config.managers.map(manager => manager.name))) ctx.addIssue({ code: 'custom', message: 'Менежер давхардсан байна' });
    if (config.managers && duplicate(config.managers.map(manager => manager.short.toLowerCase()))) ctx.addIssue({ code: 'custom', message: 'Менежерийн товчлол давхардсан байна' });
});
export type DailyReportConfig = z.output<typeof DailyReportConfigSchema>;
export type DailyReportLine = DailyReportConfig['lines'][number];

/** Тохиргоо хадгалаагүй төслийн эхлэл: төслийн/менежерийн утас, хоёр чат, бүх менежер. */
export const DEFAULT_DAILY_REPORT_CONFIG: DailyReportConfig = {
    title: null,
    lines: [
        { key: 'l1', label: 'Төслийн утас', categories: [] },
        { key: 'personal', label: 'Менежерийн дуудлага', categories: [] },
    ],
    chats: [{ key: 'page', label: 'Пэйж FB' }, { key: 'personal', label: 'Хувь чат' }],
    managers: null,
};

/** Хадгалсан тохиргоо → загвар. Мөргүй бол анхдагч; эвдэрсэн бол анхдагч + `invalid`. */
export function readDailyReportConfig(raw: unknown, shopName = ''): { config: DailyReportConfig; saved: boolean; invalid: boolean } {
    const fallback = /elysium|элизиум/i.test(shopName) ? {
        ...DEFAULT_DAILY_REPORT_CONFIG,
        // l1 түлхүүр хэвээр: өмнө нь оруулсан төслийн утасны тоог хадгална.
        lines: DEFAULT_DAILY_REPORT_CONFIG.lines.map(line => line.key === 'l1' ? { ...line, label: 'Төслийн утас · 77862222' } : line),
    } : DEFAULT_DAILY_REPORT_CONFIG;
    if (raw === null || raw === undefined) return { config: fallback, saved: false, invalid: false };
    const parsed = DailyReportConfigSchema.safeParse(raw);
    return parsed.success
        ? { config: parsed.data, saved: true, invalid: false }
        : { config: fallback, saved: true, invalid: true };
}

export const callMetric = (line: string, category: CallCategory | 'total') => `call.${line}.${category}`;
export const chatMetric = (key: string) => `chat.${key}`;

/** Шугамын мөрүүд: ангилалгүй бол нэг «нийт» мөр. */
export function lineMetrics(line: Pick<DailyReportLine, 'key' | 'categories'>): string[] {
    return line.categories.length ? line.categories.map(category => callMetric(line.key, category)) : [callMetric(line.key, 'total')];
}
/** Загварт байгаа (оруулж болох) бүх үзүүлэлт. */
export function configMetrics(config: DailyReportConfig): Set<string> {
    return new Set([...config.lines.flatMap(lineMetrics), ...config.chats.map(chat => chatMetric(chat.key))]);
}

/** Тохиргооны шинэ шугам/сувгийн түлхүүр (хадгалсан тоо нь түлхүүрээр холбогдох тул нэр солиход хэвээр). */
export function nextConfigKey(existing: readonly string[], prefix: 'l' | 'c'): string {
    for (let index = 1; ; index += 1) if (!existing.includes(`${prefix}${index}`)) return `${prefix}${index}`;
}

/* ------------------------------------------------------------------ */
/* Менежерийн нэр                                                     */
/* ------------------------------------------------------------------ */

/** Бүртгэлийн нэр («Чанцалдулам.Раднаа», «Р.Чанцалдулам», «Khongoroo») → [өөрийн нэр, эцгийн нэр]. */
function nameParts(name: string): [string, string | null] {
    const parts = name.split('.').map(part => part.trim()).filter(Boolean);
    if (parts.length < 2) return [name.trim(), null];
    // «Р.Чанцалдулам» — эхэнд эцгийн нэрийн үсэг; «Чанцалдулам.Раднаа» — эхэнд өөрийн нэр.
    return parts[0].length <= 2 ? [parts.slice(1).join(' '), parts[0]] : [parts[0], parts.slice(1).join(' ')];
}
/** Тайлангийн толгойн нэр: «Р. Чанцалдулам». */
export function formalManagerName(name: string): string {
    const [given, father] = nameParts(name);
    return father ? `${father.charAt(0).toLocaleUpperCase('mn')}. ${given}` : given;
}
/** Баганын анхдагч товчлол: өөрийн нэрийн эхний 3 үсэг («Чан»). */
export function defaultShortName(name: string, length = 3): string {
    const [given] = nameParts(name);
    const short = given.slice(0, length);
    return short.charAt(0).toLocaleUpperCase('mn') + short.slice(1);
}

export interface DailyReportManager {
    /** Бүртгэлийн канон нэр; хариуцагчгүй уулзалтын баганад ''. */
    name: string;
    short: string;
    /** «Р. Чанцалдулам». */
    title: string;
    /** Холбосон акаунтын бүртгэлд хадгалсан хувийн утас. */
    phone: string | null;
    inRoster: boolean;
    active: boolean;
}
export interface DailyRosterEntry {
    name: string;
    is_active: boolean;
    phone?: string | null;
    /** Холбосон акаунт — зөвхөн серверт (`authors.other`-ийг тооцоход); тайлангийн JSON-д гаргахгүй. */
    user_id?: string | null;
}

/** Давхардсан товчлолыг уртасгаж ялгана (Хон / Хонг). */
function withUniqueShorts(managers: Array<Omit<DailyReportManager, 'short'> & { short?: string }>): DailyReportManager[] {
    const used = new Set<string>();
    return managers.map(manager => {
        let short = manager.short || defaultShortName(manager.name);
        for (let length = 4; used.has(short.toLowerCase()) && length <= manager.name.length; length += 1) short = defaultShortName(manager.name, length);
        for (let index = 2; used.has(short.toLowerCase()); index += 1) short = `${defaultShortName(manager.name)}${index}`;
        used.add(short.toLowerCase());
        return { ...manager, short };
    });
}

/**
 * Тайлангийн багана: тохиргооны менежерүүд (эсвэл идэвхтэй бүх менежер), дээр нь тухайн өдрийн өгөгдөлд
 * гарсан бусад нэр (идэвхгүй, бүртгэлгүй), хариуцагчгүй уулзалт/лид байвал «Оноогдоогүй». Нийт дүн багануудын
 * нийлбэртэй үргэлж таарна.
 */
export function resolveReportManagers(config: DailyReportConfig, roster: readonly DailyRosterEntry[], dataNames: readonly string[] = []): DailyReportManager[] {
    const byName = new Map(roster.map(entry => [entry.name, entry]));
    const base = config.managers
        ? config.managers.map(manager => ({ name: manager.name, short: manager.short }))
        : roster.filter(entry => entry.is_active).map(entry => ({ name: entry.name, short: undefined }))
            .sort((a, b) => a.name.localeCompare(b.name, 'mn'));
    const names = new Set(base.map(manager => manager.name));
    const extras = [...new Set(dataNames.filter(name => name !== UNASSIGNED && !names.has(name)))].sort((a, b) => a.localeCompare(b, 'mn'));
    const columns = withUniqueShorts([...base, ...extras.map(name => ({ name, short: undefined }))].map(manager => ({
        name: manager.name,
        short: manager.short,
        title: formalManagerName(manager.name),
        phone: byName.get(manager.name)?.phone ?? null,
        inRoster: byName.has(manager.name),
        active: !!byName.get(manager.name)?.is_active,
    })));
    if (dataNames.includes(UNASSIGNED)) columns.push({ name: UNASSIGNED, short: '—', title: 'Оноогдоогүй', phone: null, inRoster: false, active: false });
    return columns;
}

/* ------------------------------------------------------------------ */
/* Тайлан                                                             */
/* ------------------------------------------------------------------ */

export const DailyReportNotesSchema = z.object({
    /** Шугам бүрийн тайлбар («Төслийн ерөнхий мэдээлэл авсан»). */
    lines: z.record(z.string().regex(/^[a-z0-9]{1,16}$/), z.string().trim().max(DAILY_LIMITS.note)).optional(),
    chats: z.string().trim().max(DAILY_LIMITS.note).optional(),
    general: z.string().trim().max(DAILY_LIMITS.generalNote).optional(),
}).strict();
export type DailyReportNotes = z.output<typeof DailyReportNotesSchema>;

export function readDailyReportNotes(raw: unknown): DailyReportNotes {
    const parsed = DailyReportNotesSchema.safeParse(raw ?? {});
    return parsed.success ? parsed.data : {};
}

export interface DailyCountRow {
    /** Тухайн нүдний өдөр (`foldLegacyCounts` өдөр бүрээр нэгтгэнэ; нэг өдрийн уншлагад заавал биш). */
    report_date?: string;
    manager_name: string;
    metric: string;
    value: number;
    /** Сүүлд оруулсан акаунт (тайланд гаргахгүй, зөвхөн `other`-ийг тооцно). */
    updated_by?: string | null;
    /** Оруулсан хүний нэр (бүртгэлийн албан нэр, эсвэл хуучин мөрөнд профайлын нэр). */
    updated_by_name?: string | null;
    updated_at?: string | null;
    /** Хуучин загварын нүднүүдээс нийлүүлсэн (`foldLegacyCounts`): DB-д энэ үзүүлэлт хоосон. */
    derived?: boolean;
}
/** Нүдийг хэн, хэзээ оруулсан; `other` = тухайн баганын менежерийн өөрийн акаунт биш. */
export interface DailyCellAuthor { by: string | null; at: string | null; other: boolean }
export interface DailyMeetingRow {
    id: string;
    manager: string | null;
    type: string | null;
    /** `leadDisplayName`-ээр гаргасан нэр. */
    customer: string;
    property: string | null;
    notes: string | null;
    feedback: string | null;
    scheduled_at: string;
}

/** Тухайн өдөр бүртгэгдсэн (устгаагүй) лид — зөвхөн тоолоход; нэр, утасгүй. */
export interface DailyLeadRow {
    /** Одоогийн хариуцагч (`sales_manager_name`); хариуцагчгүй бол null. */
    manager: string | null;
    source: string | null;
}

export interface DailyGridRow {
    key: string;
    label: string;
    /** Менежер (баганын нэр) → тоо; оруулаагүй бол null. */
    values: Record<string, number | null>;
    /** Дуудлага, чатын мөрөнд: менежер → оруулсан хүн (оруулсан нүдэнд л). Уулзалтад байхгүй. */
    authors?: Record<string, DailyCellAuthor>;
    /** Хуучин загварын нүднүүдээс нийлүүлсэн нүд (менежер → true): DB-д хоосон тул засахад `expected` нь null. */
    derived?: Record<string, true>;
    total: number;
}
export interface DailyGridSection { rows: DailyGridRow[]; total: number; byManager: Record<string, number> }
export interface DailyLineSection extends DailyGridSection { key: string; label: string; categories: CallCategory[]; note: string }
export type MeetingKind = MeetingType | 'unclassified';
export interface DailyMeetingItem {
    id: string;
    /** Баганын товчлол. */
    manager: string;
    /** Канон нэр; хариуцагчгүй бол ''. */
    managerName: string;
    text: string;
    /** Мужийн тайланд уулзалтын УБ өдөр; нэг өдрийн тайланд null. */
    day: string | null;
}
/** «Товлосон» хэвээр (үр дүн бүртгээгүй) тухайн өдрийн уулзалт. */
export interface DailyPendingMeeting {
    id: string;
    /** Канон нэр; хариуцагчгүй бол ''. */
    manager: string;
    short: string;
    customer: string;
    /** scheduled_at (ISO). */
    time: string;
    type: MeetingKind;
    /** Менежер «Болсон»/«Ирээгүй» тэмдэглэж болох эсэх: лидтэй, лид нь хариуцагчтай (claim pool биш). */
    assigned: boolean;
}
export interface DailyMeetingGroup { type: MeetingKind; label: string; heading: string; count: number; items: DailyMeetingItem[] }

export interface DailyReport {
    /** Эхлэх өдөр (нэг өдрийн тайланд тухайн өдөр). */
    date: string;
    /** Дуусах өдөр (оруулсан); нэг өдрийн тайланд `date`-тэй тэнцүү. */
    to: string;
    /** Нэгтгэсэн өдрийн тоо (нэг өдөрт 1). */
    days: number;
    weekday: string;
    title: string;
    managers: DailyReportManager[];
    lines: DailyLineSection[];
    chats: DailyGridSection & { note: string };
    meetings: DailyGridSection & { groups: DailyMeetingGroup[]; pending: number; pendingItems: DailyPendingMeeting[] };
    /** Шинэ лид: эх үүсвэрийн мөр (лидгүй бол нэг «Нийт» мөр), одоогийн хариуцагчийн баганаар; хэсэг унтраалттай бол null. */
    leads: DailyGridSection | null;
    /** Тухайн өдөр (мужид: аль нэг өдөр) тоо оруулсан менежерүүд (0-ийг оруулсан ч тооцно). */
    filled: string[];
    /** Загварын менежерээс тоо оруулаагүй нь (идэвхтэй, бүртгэлтэй). */
    missing: string[];
    generalNote: string;
    completed: { by: string | null; at: string } | null;
    /** Мужид: баталгаажуулсан өдрийн тоо; нэг өдрийн тайланд null. */
    completedDays: number | null;
}

export interface BuildDailyReportInput {
    date: string;
    /** Огнооны муж: дуусах өдөр (оруулсан). Орхивол нэг өдрийн тайлан; тоог дуудагч нэгтгэж өгнө (`sumDailyCounts`). */
    to?: string;
    /** Мужид баталгаажуулсан өдрийн тоо. */
    completedDays?: number;
    title: string;
    config: DailyReportConfig;
    roster: readonly DailyRosterEntry[];
    counts: readonly DailyCountRow[];
    meetings: readonly DailyMeetingRow[];
    /** «Товлосон» хэвээр (үр дүн бүртгээгүй) тухайн өдрийн уулзалтууд. */
    pendingMeetings: readonly (Pick<DailyMeetingRow, 'id' | 'manager' | 'type' | 'customer' | 'scheduled_at'> & { assigned?: boolean })[];
    /** Тухайн өдөр (мужид: хугацаанд) бүртгэгдсэн, устгаагүй лидүүд; null = «Шинэ лид» хэсэг унтраалттай. */
    leads: readonly DailyLeadRow[] | null;
    notes: DailyReportNotes;
    completed: { by: string | null; at: string } | null;
    /** Хувийн горим: зөвхөн энэ менежерийн багана. */
    only: string | null;
}

/**
 * Загвар өөрчлөгдөхөөс өмнө оруулсан тоог одоогийн загварын нүдэнд өдөр × менежер бүрээр нэгтгэнэ (эзэмшигч 2026-11-03:
 * хуучин тоо алга болохгүй): ангилалгүй болсон шугам — тухайн өдөр `call.<шугам>.total` оруулаагүй бол хуучин
 * ангиллуудын нийлбэр; ганц сувагтай чат — тухайн өдөр сувгаа оруулаагүй бол загвараас хасагдсан сувгуудын нийлбэр.
 * Нийлүүлсэн мөр `derived` (сүүлд оруулсан хүнийх); өдөр бүр өөрийн нүд нь давамгайлна. DB-ийн мөрийг өөрчлөхгүй.
 */
export function foldLegacyCounts<T extends DailyCountRow>(rows: readonly T[], config: DailyReportConfig): T[] {
    const totalLines = new Set(config.lines.filter(line => !line.categories.length).map(line => line.key));
    const chats = new Set(config.chats.map(chat => chatMetric(chat.key)));
    const onlyChat = config.chats.length === 1 ? chatMetric(config.chats[0].key) : null;
    const targetOf = (metric: string): string | null => {
        const call = /^call\.([a-z0-9]{1,16})\.(new|repeat|other)$/.exec(metric);
        if (call) return totalLines.has(call[1]) ? callMetric(call[1], 'total') : null;
        return onlyChat && /^chat\.[a-z0-9]{1,16}$/.test(metric) && !chats.has(metric) ? onlyChat : null;
    };
    const cell = (row: DailyCountRow, metric: string) => `${row.report_date ?? ''}\u0000${row.manager_name}\u0000${metric}`;
    const entered = new Set(rows.map(row => cell(row, row.metric)));
    const folded = new Map<string, T>();
    const out: T[] = [];
    for (const row of rows) {
        const target = targetOf(row.metric);
        if (!target) { out.push(row); continue; }
        const key = cell(row, target);
        if (entered.has(key)) continue;
        const current = folded.get(key);
        if (!current) {
            const next = { ...row, metric: target, derived: true };
            folded.set(key, next);
            out.push(next);
            continue;
        }
        current.value += row.value;
        if ((row.updated_at ?? '') > (current.updated_at ?? '')) {
            Object.assign(current, { updated_by: row.updated_by, updated_by_name: row.updated_by_name, updated_at: row.updated_at });
        }
    }
    return out;
}

/** Мужийн өдөр бүрийн тоог менежер × үзүүлэлтээр нэгтгэнэ. */
export function sumDailyCounts(rows: readonly DailyCountRow[]): DailyCountRow[] {
    const sums = new Map<string, DailyCountRow>();
    for (const row of rows) {
        const key = `${row.manager_name}\u0000${row.metric}`;
        const current = sums.get(key);
        if (current) current.value += row.value;
        else sums.set(key, { manager_name: row.manager_name, metric: row.metric, value: row.value });
    }
    return [...sums.values()];
}

/** Мужийн тайлангийн нэмэлт тэмдэглэл: өдөр бүрийн тэмдэглэл огноотойгоо, огнооны дарааллаар. */
export function joinDailyGeneralNotes(notes: ReadonlyArray<{ date: string; general: string | null | undefined }>): string {
    return [...notes].sort((a, b) => a.date.localeCompare(b.date))
        .map(note => ({ date: note.date, text: (note.general ?? '').trim() }))
        .filter(note => note.text)
        .map(note => `${reportDateLabel(note.date)}: ${note.text}`)
        .join('\n')
        .slice(0, DAILY_LIMITS.generalNote * 4);
}

const MEETING_KINDS: MeetingKind[] = [...MEETING_TYPES, 'unclassified'];
const meetingKind = (type: string | null): MeetingKind => (type && (MEETING_TYPES as string[]).includes(type) ? type as MeetingType : 'unclassified');
const meetingLabel = (kind: MeetingKind) => (kind === 'unclassified' ? 'Ангилаагүй' : MEETING_TYPE_META[kind].short);
const MEETING_HEADING: Record<MeetingKind, string> = {
    new_customer: 'Шинэ уулзалт', repeat_customer: 'Давтан уулзалт', existing_buyer_new: 'Захиалагч · шинэ', existing_buyer: 'Захиалагч · бусад',
    unclassified: 'Ангилаагүй',
};
const clean = (value: string | null | undefined, max = 300) => {
    const text = (value ?? '').replace(/\s+/g, ' ').trim();
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/** Уулзалтын жагсаалтын мөр: «Загдсүрэн — Aus-с ирсэн…; 10-50 хувь». */
export function meetingItemText(meeting: Pick<DailyMeetingRow, 'customer' | 'property' | 'notes' | 'feedback'>): string {
    const details = [meeting.property, meeting.notes, meeting.feedback].map(value => clean(value)).filter(Boolean);
    const unique = details.filter((value, index) => details.indexOf(value) === index);
    return unique.length ? `${clean(meeting.customer, 120)} — ${unique.join('; ')}` : clean(meeting.customer, 120);
}

type GridInput = { key: string; label: string; values: Record<string, number | null>; authors?: Record<string, DailyCellAuthor>; derived?: Record<string, true> };
function gridSection(rows: GridInput[], managers: readonly DailyReportManager[]): DailyGridSection {
    const byManager: Record<string, number> = Object.fromEntries(managers.map(manager => [manager.name, 0]));
    const full = rows.map(row => {
        const values: Record<string, number | null> = {};
        let total = 0;
        for (const manager of managers) {
            const value = row.values[manager.name] ?? null;
            values[manager.name] = value;
            total += value ?? 0;
            byManager[manager.name] += value ?? 0;
        }
        return { ...row, values, total };
    });
    return { rows: full, total: full.reduce((sum, row) => sum + row.total, 0), byManager };
}

export function buildDailyReport(input: BuildDailyReportInput): DailyReport {
    const { config, only } = input;
    const to = input.to && input.to > input.date ? input.to : input.date;
    const ranged = to !== input.date;
    const counts = input.counts.filter(row => !only || row.manager_name === only);
    const meetings = input.meetings.filter(row => !only || row.manager === only).filter(row => row.id);
    const leads = (input.leads ?? []).filter(row => !only || row.manager === only);
    const managers = only
        ? resolveReportManagers({ ...config, managers: [{ name: only, short: config.managers?.find(manager => manager.name === only)?.short ?? defaultShortName(only) }] }, input.roster)
        : resolveReportManagers(config, input.roster, [
            ...counts.map(row => row.manager_name), ...meetings.map(row => row.manager ?? UNASSIGNED), ...leads.map(row => row.manager ?? UNASSIGNED),
        ]);

    const cell = new Map<string, DailyCountRow>();
    for (const row of counts) cell.set(`${row.manager_name}\u0000${row.metric}`, row);
    const valuesFor = (metric: string) => Object.fromEntries(managers.map(manager => [manager.name, cell.get(`${manager.name}\u0000${metric}`)?.value ?? null]));
    // Баганын менежерийн өөрийн акаунт; холбоогүй менежерийн нүдийг акаунттай хүн оруулсан бол «өөр хүн».
    const account = new Map(input.roster.map(entry => [entry.name, entry.user_id ?? null]));
    const authorsFor = (metric: string) => {
        const authors: Record<string, DailyCellAuthor> = {};
        for (const manager of managers) {
            const row = cell.get(`${manager.name}\u0000${metric}`);
            if (!row) continue;
            authors[manager.name] = {
                by: row.updated_by_name?.trim() || null,
                at: row.updated_at ?? null,
                other: !!row.updated_by && row.updated_by !== account.get(manager.name),
            };
        }
        return authors;
    };
    const derivedFor = (metric: string) => {
        const derived = Object.fromEntries(managers.filter(manager => cell.get(`${manager.name}\u0000${metric}`)?.derived).map(manager => [manager.name, true as const]));
        return Object.keys(derived).length ? { derived } : {};
    };
    // Мужид нүд олон өдрийн нийлбэр тул нэг оруулсан хүнгүй.
    const countRow = (key: string, label: string): GridInput => ({ key, label, values: valuesFor(key), ...(ranged ? {} : { authors: authorsFor(key), ...derivedFor(key) }) });

    const lines: DailyLineSection[] = config.lines.map(line => {
        const rows = line.categories.length
            ? line.categories.map(category => countRow(callMetric(line.key, category), CALL_CATEGORY_LABEL[category]))
            : [countRow(callMetric(line.key, 'total'), 'Нийт')];
        return { key: line.key, label: line.label, categories: line.categories, ...gridSection(rows, managers), note: clean(input.notes.lines?.[line.key], DAILY_LIMITS.note) };
    });
    const chats = gridSection(config.chats.map(chat => countRow(chatMetric(chat.key), chat.label)), managers);

    const sorted = [...meetings].sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at) || a.id.localeCompare(b.id));
    const byKind = new Map<MeetingKind, DailyMeetingRow[]>(MEETING_KINDS.map(kind => [kind, []]));
    for (const meeting of sorted) byKind.get(meetingKind(meeting.type))!.push(meeting);
    const shownKinds = MEETING_KINDS.filter(kind => kind !== 'unclassified' || byKind.get(kind)!.length > 0);
    const meetingGrid = gridSection(shownKinds.map(kind => {
        const values: Record<string, number | null> = {};
        for (const meeting of byKind.get(kind)!) {
            const name = meeting.manager ?? UNASSIGNED;
            values[name] = (values[name] ?? 0) + 1;
        }
        return { key: kind, label: meetingLabel(kind), values };
    }), managers);
    const shortOf = new Map(managers.map(manager => [manager.name, manager.short]));
    const groups = shownKinds.map(kind => ({
        type: kind,
        label: meetingLabel(kind),
        heading: MEETING_HEADING[kind],
        count: byKind.get(kind)!.length,
        items: byKind.get(kind)!.map(meeting => ({
            id: meeting.id,
            manager: shortOf.get(meeting.manager ?? UNASSIGNED) ?? '',
            managerName: meeting.manager ?? UNASSIGNED,
            text: meetingItemText(meeting),
            day: ranged ? ubDateStr(new Date(meeting.scheduled_at)) : null,
        })),
    }));
    const pendingItems: DailyPendingMeeting[] = input.pendingMeetings
        .filter(row => row.id && (!only || row.manager === only))
        .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at) || a.id.localeCompare(b.id))
        .map(row => {
            const name = row.manager ?? UNASSIGNED;
            return {
                id: row.id, manager: name, short: shortOf.get(name) ?? (name ? defaultShortName(name) : '—'),
                customer: clean(row.customer, 120), time: row.scheduled_at, type: meetingKind(row.type), assigned: row.assigned ?? true,
            };
        });

    // Шинэ лид: эх үүсвэрийн толь бичгийн дарааллаар, лидтэй мөр л; лидгүй өдөр нэг «Нийт» мөр (0).
    const bySource = new Map<string, Record<string, number | null>>();
    for (const lead of leads) {
        const source = lead.source?.trim() || 'other';
        const values = bySource.get(source) ?? {};
        const name = lead.manager ?? UNASSIGNED;
        values[name] = (values[name] ?? 0) + 1;
        bySource.set(source, values);
    }
    const sourceOrder = (source: string) => {
        const index = (SOURCES as string[]).indexOf(source);
        return index < 0 ? SOURCES.length : index;
    };
    const leadGrid = input.leads === null ? null : gridSection(bySource.size
        ? [...bySource].sort(([a], [b]) => sourceOrder(a) - sourceOrder(b) || a.localeCompare(b))
            .map(([source, values]) => ({ key: source, label: sourceLabel(source), values }))
        : [{ key: 'total', label: 'Нийт', values: {} }], managers);

    const filled = [...new Set(counts.map(row => row.manager_name))].filter(name => managers.some(manager => manager.name === name));
    const expectsCounts = config.lines.length + config.chats.length > 0;
    const missing = expectsCounts
        ? managers.filter(manager => manager.inRoster && manager.active && !filled.includes(manager.name)).map(manager => manager.name)
        : [];

    return {
        date: input.date,
        to,
        days: daySpan(input.date, to),
        weekday: ranged ? `${daySpan(input.date, to)} өдөр` : WEEKDAYS_MN[new Date(`${input.date}T00:00:00Z`).getUTCDay()],
        title: input.title,
        managers,
        lines,
        chats: { ...chats, note: clean(input.notes.chats, DAILY_LIMITS.note) },
        meetings: { ...meetingGrid, groups, pending: pendingItems.length, pendingItems },
        leads: leadGrid,
        filled,
        missing,
        // Мөр шилжилтийг хадгална (бусад тайлбар нэг мөрөнд). Мужийн тэмдэглэл өдөр бүрээр нийлсэн тул урт байж болно.
        generalNote: (input.notes.general ?? '').trim().slice(0, ranged ? DAILY_LIMITS.generalNote * 4 : DAILY_LIMITS.generalNote),
        completed: ranged ? null : input.completed,
        completedDays: ranged ? input.completedDays ?? 0 : null,
    };
}

/**
 * Бэлэн тайланг нэг менежерээр нарийсгана (дэлгэц, хуулсан текст, зураг, хэвлэх): зөвхөн түүний мөр, уулзалт,
 * нийт дүн нь түүний дүн. Багийн тэмдэглэл, баталгаажуулалт хэвээр. Тайланд байхгүй нэр бол тайланг өөрчлөхгүй.
 */
export function filterDailyReportManager(report: DailyReport, name: string): DailyReport {
    const manager = report.managers.find(item => item.name === name);
    if (!manager) return report;
    const narrow = <T extends DailyGridSection>(section: T): T => {
        const rows = section.rows.map(row => {
            const value = row.values[name] ?? null;
            const pick = <V,>(map: Record<string, V> | undefined) => (map && name in map ? { [name]: map[name] } : undefined);
            const authors = pick(row.authors), derived = pick(row.derived);
            return { key: row.key, label: row.label, values: { [name]: value }, ...(authors ? { authors } : {}), ...(derived ? { derived } : {}), total: value ?? 0 };
        });
        const total = rows.reduce((sum, row) => sum + row.total, 0);
        return { ...section, rows, total, byManager: { [name]: total } };
    };
    const meetings = narrow(report.meetings);
    const pendingItems = report.meetings.pendingItems.filter(item => item.manager === name);
    return {
        ...report,
        managers: [manager],
        lines: report.lines.map(narrow),
        chats: narrow(report.chats),
        meetings: {
            ...meetings,
            groups: report.meetings.groups.map(group => {
                const items = group.items.filter(item => item.managerName === name);
                return { ...group, items, count: items.length };
            }),
            pending: pendingItems.length,
            pendingItems,
        },
        leads: report.leads && narrow(report.leads),
        filled: report.filled.filter(item => item === name),
        missing: report.missing.filter(item => item === name),
    };
}

/** «Утас» эх үүсвэртэй лид — утсаар ярьсан дуудлага. */
export const PHONE_LEAD_SOURCE = 'phone';
/** Утасны лид ↔ дуудлагын шалгалт (хүснэгт, анхааруулга, AI) — эзэмшигч 2026-10-22 түр унтраасан; асаахад true. */
export const PHONE_LEAD_CHECK_ENABLED = false;

/** Менежерийн утсаар бүртгэсэн лид ба бүх шугамд оруулсан дуудлага. */
export interface DailyPhoneLeadCheck {
    manager: string;
    /** Бүх шугамын оруулсан дуудлагын нийлбэр; нэг ч нүд оруулаагүй бол null. */
    calls: number | null;
    /** Утсаар бүртгэсэн шинэ лид. */
    leads: number;
    /** Утсаар лид бүртгэсэн ч дуудлага оруулаагүй эсвэл түүнээс бага. */
    short: boolean;
}

/**
 * Утсаар бүртгэсэн лид дуудлагын тоонд орсон эсэх: утасны лидтэй өдөр л менежер бүрээр (хариуцагчгүйг
 * эс тооцно). `valueOf` — засаж буй ноорогтой нүд (байхгүй бол хадгалсан утга); тоог өөрчлөхгүй.
 */
export function phoneLeadChecks(
    report: Pick<DailyReport, 'managers' | 'lines' | 'leads'>,
    valueOf: (manager: string, row: DailyGridRow) => number | null = (manager, row) => row.values[manager] ?? null,
): DailyPhoneLeadCheck[] {
    const phone = report.leads?.rows.find(row => row.key === PHONE_LEAD_SOURCE);
    if (!phone?.total) return [];
    const callRows = report.lines.flatMap(line => line.rows);
    return report.managers.filter(manager => manager.name !== UNASSIGNED).map(manager => {
        let calls: number | null = null;
        for (const row of callRows) {
            const value = valueOf(manager.name, row);
            if (value !== null) calls = (calls ?? 0) + value;
        }
        const leads = phone.values[manager.name] ?? 0;
        return { manager: manager.name, calls, leads, short: leads > 0 && (calls === null || calls < leads) };
    });
}

/* ------------------------------------------------------------------ */
/* Текст (мессенжер/группт хуулах)                                     */
/* ------------------------------------------------------------------ */

export const reportDateLabel = (date: string) => date.replaceAll('-', '.');
/** «2026.10.21» эсвэл мужид «2026.10.15 – 2026.10.21». */
export const reportPeriodLabel = (report: Pick<DailyReport, 'date' | 'to'>) => (report.to === report.date
    ? reportDateLabel(report.date)
    : `${reportDateLabel(report.date)} – ${reportDateLabel(report.to)}`);

/** «Зу 7, Ба 4, Оноогдоогүй 2» — тоотой баганууд (хариуцагчгүй багана нэрээрээ, «—» биш). */
function perManager(values: Record<string, number | null>, managers: readonly DailyReportManager[]): string {
    return managers.filter(manager => (values[manager.name] ?? 0) > 0)
        .map(manager => `${manager.name === UNASSIGNED ? manager.title : manager.short} ${values[manager.name]}`).join(', ');
}
const detail = (values: Record<string, number | null>, managers: readonly DailyReportManager[]) => {
    const text = perManager(values, managers);
    return text ? ` (${text})` : '';
};
/**
 * Мессенжерийн бүлэгт хуулах текст — цаасан тайлангийн дарааллаар; 0 тоотой задаргааны мөр орохгүй. Шугам, чатын
 * тайлбар орохгүй: тайлан хүснэгт хэлбэртэй болж үгээр бичсэн хэсгийг хассан (эзэмшигч 2026-11-03).
 */
export function formatDailyReportText(report: DailyReport): string {
    const out: string[] = [];
    const { managers } = report;
    out.push(`${report.title.toLocaleUpperCase('mn')} — ${reportPeriodLabel(report)}${report.days > 1 ? ` (${report.days} өдөр)` : ''}`);
    const named = managers.filter(manager => manager.inRoster);
    if (named.length) out.push(`Менежер: ${named.map(manager => `${manager.title}${manager.phone ? ` (${formatStaffPhone(manager.phone)})` : ''}`).join(', ')}`);

    for (const line of report.lines) {
        out.push('', `${line.label}: Нийт ${line.total} дуудлага ирсэн${detail(line.byManager, managers)}.`);
        if (line.categories.length) for (const row of line.rows) if (row.total > 0) out.push(`  ${row.label}: ${row.total}${detail(row.values, managers)}`);
    }
    if (report.chats.rows.length) {
        out.push('', `Менежерийн чат: Нийт ${report.chats.total} чат харилцаа үүсгэсэн.`);
        for (const row of report.chats.rows) if (row.total > 0) out.push(`  ${row.label}: ${row.total}${detail(row.values, managers)}`);
    }
    if (report.leads) {
        out.push('', `Шинэ лид: Нийт ${report.leads.total} лид бүртгэгдсэн${detail(report.leads.byManager, managers)}.`);
        for (const row of report.leads.rows) if (row.total > 0) out.push(`  ${row.label}: ${row.total}${detail(row.values, managers)}`);
    }

    out.push('', `Уулзалт: ${report.meetings.total}${detail(report.meetings.byManager, managers)}`);
    for (const group of report.meetings.groups) {
        out.push(`${group.heading} - ${group.count}`);
        group.items.forEach((item, index) => out.push(`${index + 1}. ${item.day ? `${reportDateLabel(item.day).slice(5)} ` : ''}${item.text}`));
    }
    if (report.meetings.pending > 0) out.push(`(Үр дүнгээ бүртгээгүй товлосон уулзалт: ${report.meetings.pending})`);
    if (report.generalNote) out.push('', report.generalNote);
    if (report.completed?.by) out.push('', `Тайлан хийж гүйцэтгэсэн: ${report.completed.by}`);
    if (report.completedDays !== null) out.push('', `Баталгаажсан өдөр: ${report.completedDays}/${report.days}`);
    return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* Хадгалах хүсэлт                                                    */
/* ------------------------------------------------------------------ */

const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && value >= '2024-01-01';
}, 'Огноо буруу байна');
export const DailyReportDateSchema = DateSchema;

const CountValueSchema = z.number().int().min(0).max(DAILY_COUNT_MAX);
/** RPC-ийн нэг хадгалалтын тэмдэглэлийн дээд тоо (`save_daily_report`-ийн хязгаар). */
export const DAILY_NOTES_PER_SAVE = 20;

export const SaveDailyReportSchema = z.object({
    date: DateSchema,
    /** value = null бол тухайн нүдийг цэвэрлэнэ. */
    cells: z.array(z.object({
        manager: z.string().trim().min(1).max(120),
        metric: z.string().regex(DAILY_METRIC_PATTERN, 'Үзүүлэлт буруу байна'),
        value: CountValueSchema.nullable(),
        /** Клиентийн харсан хадгалсан утга (null = хоосон); энэ хооронд өөр хүн өөрчилсөн бол 409. */
        expected: CountValueSchema.nullable().optional(),
    }).strict()).max(600).default([]),
    /** Зөвхөн илгээсэн түлхүүрийг өөрчилнө; '' = цэвэрлэх. */
    notes: DailyReportNotesSchema.optional(),
    /** Илгээсэн түлхүүрүүдийн клиентийн харсан хадгалсан текст (зөрвөл 409). */
    notesExpected: DailyReportNotesSchema.optional(),
    /** true = «Тайлан хийж гүйцэтгэсэн» таны нэрээр; false = баталгаажуулалтыг цуцлах. */
    complete: z.boolean().optional(),
}).strict().superRefine((input, ctx) => {
    const keys = input.cells.map(cell => `${cell.manager}\u0000${cell.metric}`);
    if (keys.some((key, index) => keys.indexOf(key) !== index)) ctx.addIssue({ code: 'custom', message: 'Нэг нүдийг давхар илгээсэн байна' });
    if (input.notes && flattenDailyNotes(input.notes).length > DAILY_NOTES_PER_SAVE) ctx.addIssue({ code: 'custom', message: 'Тэмдэглэл хэт олон байна' });
});
export type SaveDailyReportInput = z.output<typeof SaveDailyReportSchema>;

/** Тэмдэглэлийн түлхүүр: `line.<шугам>`, `chats`, `general` (DB-ийн `note_key`). */
export type DailyNoteKey = `line.${string}` | 'chats' | 'general';
export interface DailyNoteEntry { key: DailyNoteKey; value: string; expected?: string }

/** Хэсэгчилсэн тэмдэглэл → RPC-ийн мөрүүд; `expected` нь зөвхөн тухайн түлхүүр `expected`-д байвал. */
export function flattenDailyNotes(notes: DailyReportNotes, expected?: DailyReportNotes): DailyNoteEntry[] {
    const entry = (key: DailyNoteKey, value: string, seen: string | undefined): DailyNoteEntry => (seen === undefined ? { key, value } : { key, value, expected: seen });
    const out: DailyNoteEntry[] = Object.entries(notes.lines ?? {}).map(([line, value]) => entry(`line.${line}`, value, expected?.lines?.[line]));
    if (notes.chats !== undefined) out.push(entry('chats', notes.chats, expected?.chats));
    if (notes.general !== undefined) out.push(entry('general', notes.general, expected?.general));
    return out;
}
/** Хадгалсан тэмдэглэлийн тухайн түлхүүрийн текст (байхгүй бол ''). */
export function dailyNoteText(notes: DailyReportNotes, key: string): string {
    if (key === 'chats') return notes.chats ?? '';
    if (key === 'general') return notes.general ?? '';
    return key.startsWith('line.') ? notes.lines?.[key.slice(5)] ?? '' : '';
}
/** Нэг түлхүүрийн тэмдэглэл (сэргээхэд). */
export function dailyNotePatch(key: string, value: string): DailyReportNotes {
    if (key === 'chats') return { chats: value };
    if (key === 'general') return { general: value };
    return { lines: { [key.slice(5)]: value } };
}

/** Хадгалах үед өөр хүн өөрчилсөн нүд/тэмдэглэл (`current` = одоогийн утга). */
export type DailyReportConflict =
    | { kind: 'count'; manager: string; metric: string; current: number | null }
    | { kind: 'note'; key: string; current: string | null };

/* ------------------------------------------------------------------ */
/* Өөрчлөлтийн түүх                                                   */
/* ------------------------------------------------------------------ */

export const DAILY_CHANGE_KINDS = ['count', 'note', 'complete', 'meeting'] as const;
export type DailyReportChangeKind = (typeof DAILY_CHANGE_KINDS)[number];

/** `daily_report_changes`-ийн мөр (акаунтын id-гүй). */
export interface DailyReportChangeRow {
    id: number;
    kind: string;
    manager_name: string | null;
    metric: string | null;
    note_key: string | null;
    old_value: number | null;
    new_value: number | null;
    old_text: string | null;
    new_text: string | null;
    restored_from: number | null;
    meta: Record<string, unknown> | null;
    changed_by_name: string | null;
    changed_at: string;
}

export interface DailyReportChange {
    id: number;
    kind: DailyReportChangeKind;
    manager: string | null;
    /** «Р. Чанцалдулам». */
    managerTitle: string | null;
    metric: string | null;
    /** «7786-2222 · Шинэ», «Чат · Пэйж FB», «Тэмдэглэл · 7786-2222», «Баталгаажуулалт», «Уулзалт». */
    label: string;
    old: number | null;
    new: number | null;
    oldText: string | null;
    newText: string | null;
    /** Уулзалтын үйлдэл (`record`, `complete`, `no_show`, `reassign`). */
    action: string | null;
    by: string | null;
    at: string;
    restoredFrom: number | null;
    /** Энэ өөрчлөлтийг буцааж болох эсэх (тухайн нүдний сүүлийн өөрчлөлт, утга нь хэвээр, засах эрхтэй). */
    restorable: boolean;
}

/** Үзүүлэлтийн нэр; загвараас хасагдсан бол түлхүүрээрээ. */
export function dailyMetricLabel(config: DailyReportConfig, metric: string): string {
    const call = /^call\.([a-z0-9]{1,16})\.(total|new|repeat|other)$/.exec(metric);
    if (call) {
        const line = config.lines.find(item => item.key === call[1]);
        if (!line) return metric;
        return call[2] === 'total' ? line.label : `${line.label} · ${CALL_CATEGORY_LABEL[call[2] as CallCategory]}`;
    }
    const chat = /^chat\.([a-z0-9]{1,16})$/.exec(metric);
    const channel = chat && config.chats.find(item => item.key === chat[1]);
    return channel ? `Чат · ${channel.label}` : metric;
}
/** Тэмдэглэлийн нэр; загвараас хасагдсан шугам бол түлхүүрээрээ. */
export function dailyNoteLabel(config: DailyReportConfig, key: string): string {
    if (key === 'chats') return 'Тэмдэглэл · Чат';
    if (key === 'general') return 'Тэмдэглэл · Ерөнхий';
    const line = key.startsWith('line.') ? config.lines.find(item => item.key === key.slice(5)) : null;
    return `Тэмдэглэл · ${line ? line.label : key}`;
}

/**
 * Түүхийн мөрүүд (шинэ нь эхэнд). Сэргээх: тоо/тэмдэглэл, тухайн нүдний хамгийн сүүлийн өөрчлөлт,
 * шинэ утга нь одоо хадгалагдсантай ижил, хэрэглэгч тухайн нүдийг засах эрхтэй (тоог нь загварт байх).
 */
export function buildDailyReportChanges(rows: readonly DailyReportChangeRow[], context: {
    config: DailyReportConfig;
    /** Тухайн өдрийн одоогийн тоонууд. */
    counts: readonly Pick<DailyCountRow, 'manager_name' | 'metric' | 'value'>[];
    notes: DailyReportNotes;
    /** Тоог нь засаж болох менежерүүд. */
    editable: ReadonlySet<string>;
    canEditNotes: boolean;
}): DailyReportChange[] {
    const current = new Map(context.counts.map(row => [`${row.manager_name}\u0000${row.metric}`, row.value]));
    const metrics = configMetrics(context.config);
    const seen = new Set<string>();
    const sorted = [...rows].sort((a, b) => b.changed_at.localeCompare(a.changed_at) || b.id - a.id);
    return sorted.filter(row => (DAILY_CHANGE_KINDS as readonly string[]).includes(row.kind)).map(row => {
        const kind = row.kind as DailyReportChangeKind;
        const label = kind === 'count' ? dailyMetricLabel(context.config, row.metric ?? '')
            : kind === 'note' ? dailyNoteLabel(context.config, row.note_key ?? '')
                : kind === 'complete' ? 'Баталгаажуулалт' : 'Уулзалт';
        let restorable = false;
        if (kind === 'count' && row.manager_name && row.metric) {
            const cell = `count\u0000${row.manager_name}\u0000${row.metric}`;
            restorable = !seen.has(cell) && context.editable.has(row.manager_name)
                && (current.get(`${row.manager_name}\u0000${row.metric}`) ?? null) === row.new_value
                && (row.old_value === null || metrics.has(row.metric));
            seen.add(cell);
        } else if (kind === 'note' && row.note_key) {
            const cell = `note\u0000${row.note_key}`;
            restorable = !seen.has(cell) && context.canEditNotes && dailyNoteText(context.notes, row.note_key) === (row.new_text ?? '');
            seen.add(cell);
        }
        const manager = row.manager_name || null;
        return {
            id: row.id, kind, manager, managerTitle: manager ? formalManagerName(manager) : null, metric: row.metric, label,
            old: row.old_value, new: row.new_value, oldText: row.old_text, newText: row.new_text,
            action: kind === 'meeting' && typeof row.meta?.action === 'string' ? row.meta.action : null,
            by: row.changed_by_name, at: row.changed_at, restoredFrom: row.restored_from, restorable,
        };
    });
}
