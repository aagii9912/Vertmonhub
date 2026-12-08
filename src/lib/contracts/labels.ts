/**
 * Гэрээ ба төлбөрийн нэр томьёо — НЭГ эх сурвалж (UI ба Excel экспорт).
 */
import type { Tone } from '@/lib/leads/labels';

export const CONTRACT_STATUS_META: Record<string, { label: string; tone: Tone }> = {
    active: { label: 'Идэвхтэй', tone: 'info' },
    closed: { label: 'Хаагдсан', tone: 'success' },
    cancelled: { label: 'Цуцалсан', tone: 'danger' },
    transferred: { label: 'Тоот шилжсэн', tone: 'neutral' },
};
/**
 * ERP-ийн HUB гэрээний жагсаалтын «Төлөв» багана (Гэрээ үүссэн / Гэрээ хаасан / Цуцлагдсан / Тоот шилжсэн).
 * Апп-ын товч нэр (CONTRACT_STATUS_META) өөр — HUB загварын хүснэгт, экспортод энэ үгсийг хэрэглэнэ.
 */
export const HUB_STATUS_LABEL = {
    active: 'Гэрээ үүссэн',
    closed: 'Гэрээ хаасан',
    cancelled: 'Цуцлагдсан',
    transferred: 'Тоот шилжсэн',
} as const;
export type HubContractStatus = keyof typeof HUB_STATUS_LABEL;
export const PAYMENT_STATUS_META: Record<string, { label: string; tone: Tone }> = {
    pending: { label: 'Хүлээгдэж буй', tone: 'neutral' },
    paid: { label: 'Төлсөн', tone: 'success' },
    partial: { label: 'Хагас төлсөн', tone: 'pending' },
    overdue: { label: 'Хугацаа хэтэрсэн', tone: 'danger' },
    cancelled: { label: 'Цуцалсан', tone: 'neutral' },
};
export const PAYMENT_METHOD_LABEL: Record<string, string> = {
    cash: 'Бэлэн',
    bank_transfer: 'Банк шилжүүлэг',
    barter: 'Бартер',
    mortgage: 'Ипотек',
};

export function contractStatusLabel(status: string | null | undefined): string {
    return (status && Object.hasOwn(CONTRACT_STATUS_META, status) && CONTRACT_STATUS_META[status].label) || status || '—';
}

/**
 * «Суваг» (багийн хүсэлт, эзэмшигч баталсан 2026-12-08): `property_contracts.contract_channel` — шинэ гэрээ үүсэхэд л (HUB
 * импортын «Суваг» багана) сонгогдох ангилал, дараа нь солигдохгүй (contracts PATCH хүлээж авахгүй); NULL = тодорхойгүй
 * (өмнөх гэрээнүүд). Зөвхөн шошго: мөнгө, бартерын дүн, тайлангийн тооцоонд нөлөөлөхгүй. ERP-ийн чөлөөт текст `sales_channel`
 * (бартерын тайлангийн тэмдэг, `lib/contracts/barter.ts`)-аас тусдаа.
 */
export const CONTRACT_CHANNEL_LABEL = { barter: 'Бартер', properties: 'Пропертис' } as const;
export type ContractChannel = keyof typeof CONTRACT_CHANNEL_LABEL;
export const CONTRACT_CHANNELS = Object.keys(CONTRACT_CHANNEL_LABEL) as ContractChannel[];
/** Жагсаалтын шүүлтийн «Тодорхойгүй» (contract_channel IS NULL). */
export const CONTRACT_CHANNEL_NONE = 'none';

export const isContractChannel = (value: unknown): value is ContractChannel => typeof value === 'string' && Object.hasOwn(CONTRACT_CHANNEL_LABEL, value);

/** Хадгалсан түлхүүр → «Бартер» / «Пропертис»; хоосон, танихгүй бол null («—»). */
export function contractChannelLabel(value: unknown): string | null {
    return isContractChannel(value) ? CONTRACT_CHANNEL_LABEL[value] : null;
}

/** `contract_channel` багана байхгүй (migration 20261208130000 ороогүй) — уншилт «—», шүүлт/бичилт тайлбартай татгалзана. */
export function isMissingContractChannel(error: { code?: string; message?: string } | null | undefined): boolean {
    // fetchAllRows кодыг алдагдуулдаг (Error(message)) тул мессежээр ч таньна.
    return !!error && /contract_channel/.test(error.message ?? '')
        && (['42703', 'PGRST204'].includes(error.code ?? '') || /does not exist|could not find/i.test(error.message ?? ''));
}
export const CONTRACT_CHANNEL_UNAVAILABLE = '«Суваг» талбарын өгөгдлийн сангийн шинэчлэл (migration 20261208130000) хараахан ороогүй байна. Системийн админд мэдэгдэнэ үү.';

/** Файлын «Суваг» нүд → түлхүүр: том жижиг үсэг, зай хамаагүй; хоосон = null; танихгүй үг = undefined (мөрийн алдаа). */
export function parseContractChannel(text: string | null | undefined): ContractChannel | null | undefined {
    const word = (text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (!word) return null;
    return CONTRACT_CHANNELS.find(key => key === word || CONTRACT_CHANNEL_LABEL[key].toLowerCase() === word);
}

/**
 * Гэрээний эзэмшигчийн өөрчлөлтийн төрөл (contract_transfers.kind). ERP-ийн
 * `transferred` («Тоот шилжсэн» — тоот солигдсон) төлөвтэй андуурахгүй.
 */
export const CONTRACT_TRANSFER_KIND_META: Record<'transfer' | 'rename', { label: string; action: string; tone: Tone }> = {
    transfer: { label: 'Шилжүүлэг', action: 'Өөр хүнд шилжүүлэх', tone: 'info' },
    rename: { label: 'Нэр засвар', action: 'Нэр засах (ижил хүн)', tone: 'neutral' },
};

export function contractTransferKindLabel(kind: string | null | undefined): string {
    return (kind && Object.hasOwn(CONTRACT_TRANSFER_KIND_META, kind) && CONTRACT_TRANSFER_KIND_META[kind as 'transfer' | 'rename'].label) || kind || '—';
}
