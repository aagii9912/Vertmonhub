import { ubDateStr, ubParts } from '@/lib/utils/date';
import type { Tone } from '@/lib/leads/labels';

export type MeetingType = 'new_customer' | 'repeat_customer' | 'existing_buyer_new' | 'existing_buyer';
export type ViewingStatus = 'scheduled' | 'completed' | 'cancelled' | 'no_show';

/**
 * `short` — өдрийн тайлангийн (багийн загвар) нэр: Шинэ / Давтан / Захиалагч · шинэ / Захиалагч · бусад. Энэ дараалал
 * маягт, тайлангийн баганын дараалал. «Захиалагч»-ийг «Чат» шиг «Шинэ» / «Бусад» болгон задлав (Mandala Garden-ий хүсэлт,
 * эзэмшигчийн шийдвэр 2026-12-08: менежер уулзалт бүртгэхдээ сонгоно). Хуучин уулзалт `existing_buyer` хэвээр тул
 * «Захиалагч · бусад»-д тоологдоно — мөрийг дахин бичихгүй. Утгын жагсаалтыг DB шалгадаг (migration 20261208120000).
 */
export const MEETING_TYPE_META: Record<MeetingType, { label: string; short: string; tone: Tone }> = {
    new_customer:       { label: 'Шинэ харилцагч',    short: 'Шинэ',              tone: 'info' },
    repeat_customer:    { label: 'Давтан',             short: 'Давтан',            tone: 'info' },
    existing_buyer_new: { label: 'Захиалагч · шинэ',  short: 'Захиалагч · шинэ',  tone: 'success' },
    existing_buyer:     { label: 'Захиалагч · бусад', short: 'Захиалагч · бусад', tone: 'success' },
};
export const MEETING_TYPES = Object.keys(MEETING_TYPE_META) as MeetingType[];
/** «Захиалагч» бүл (шинэ + бусад): төрлөөр нэгтгэдэг тайлан хоёуланг нэг «Захиалагч» гэж тоолно. */
export const BUYER_MEETING_TYPES: readonly MeetingType[] = ['existing_buyer_new', 'existing_buyer'];
export const isBuyerMeeting = (type: string | null | undefined): boolean => !!type && (BUYER_MEETING_TYPES as readonly string[]).includes(type);

export const VIEWING_STATUS_META: Record<ViewingStatus, { label: string; tone: Tone }> = {
    scheduled: { label: 'Товлосон',  tone: 'pending' },
    completed: { label: 'Болсон',    tone: 'success' },
    cancelled: { label: 'Цуцалсан',  tone: 'neutral' },
    no_show:   { label: 'Ирээгүй',   tone: 'danger' },
};

export function meetingTypeLabel(t: string | null | undefined): string {
    return (t && MEETING_TYPE_META[t as MeetingType]?.label) || '—';
}
export function viewingStatusLabel(s: string | null | undefined): string {
    return (s && VIEWING_STATUS_META[s as ViewingStatus]?.label) || s || '—';
}
export function viewingStatusTone(s: string | null | undefined): Tone {
    return (s && VIEWING_STATUS_META[s as ViewingStatus]?.tone) || 'neutral';
}

export const WEEKDAYS_MN = ['Ням', 'Даваа', 'Мягмар', 'Лхагва', 'Пүрэв', 'Баасан', 'Бямба'];

/** «Өнөөдөр · Даваа, 9-р сарын 8» / «Маргааш · …» / «Мягмар, 9-р сарын 9» */
export function dayHeading(d: Date, now = new Date()): string {
    const date = ubDateStr(d);
    const { year, month, day } = ubParts(d);
    const diff = Math.round((Date.parse(date) - Date.parse(ubDateStr(now))) / 86_400_000);
    const base = `${WEEKDAYS_MN[new Date(`${date}T00:00:00Z`).getUTCDay()]}, ${month}-р сарын ${day}`;
    if (diff === 0) return `Өнөөдөр · ${base}`;
    if (diff === 1) return `Маргааш · ${base}`;
    if (diff === -1) return `Өчигдөр · ${base}`;
    return year === ubParts(now).year ? base : `${year} · ${base}`;
}
