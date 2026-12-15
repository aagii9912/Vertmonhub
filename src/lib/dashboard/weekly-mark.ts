/**
 * Лхагвын тайлангийн (хурлын хуудас, хуулах текст, борлуулалтын хоёр слайд) «доод хязгаар»-ын тэмдэг.
 *
 * Эзэмшигч 2026-11-15-нд тайлангийн «+» тэмдгүүдийг авахуулсан («хэрэггүй»): тоо, дүн, хувь тэмдэггүй гарна.
 * Тодорхойгүй утга «—» хэвээр (0 гэж бичихгүй), шалтгаан нь (огноогүй гэрээ, оруулаагүй блок, бүртгэл дундаас эхэлсэн)
 * тайлбар, слайдын тэмдэглэлд үлдэнэ. Буцааж асаах бол `WEEKLY_LOWER_BOUND_MARK`-ийг '+' болгоно.
 *
 * Бусад хуудас («Төлөвлөгөөний биелэлт», үйл ажиллагааны тайлан, Захирлын самбар, AI, имэйл) өөрийн «+»-ийг хэвээр
 * хэрэглэнэ (`contract-dates.ts`, `plan-performance.ts`).
 */
import type { WeeklyCash } from './weekly-sales';

export const WEEKLY_LOWER_BOUND_MARK: string = '';

/** Доод хязгаартай утгын ард залгах тэмдэг (одоо хоосон). */
export const weeklyMark = (lowerBound: boolean | number | null | undefined): string => (lowerBound ? WEEKLY_LOWER_BOUND_MARK : '');

/** Хугацааны гэрээний тоо: огноогүй гэрээтэй, хугацаанд нэг ч олдоогүй бол «—» (тодорхойгүй), эс бөгөөс тоо. */
export function weeklyContractCount(count: number, undated: number): string {
    if (undated && !count) return '—';
    return `${count.toLocaleString('en-US')}${weeklyMark(undated)}`;
}

/** Хугацааны гэрээний дүн — `weeklyContractCount`-тай ижил дүрэм. */
export function weeklyContractAmount(amount: number, count: number, undated: number, format: (value: number) => string): string {
    if (undated && !count) return '—';
    return `${format(amount)}${weeklyMark(undated)}`;
}

/** Төлөвлөгөөний биелэлтийн утга: дүнгүй бол «—». */
export function weeklyPlanValue(value: number | null, lowerBound: boolean, format: (value: number) => string): string {
    return value === null ? '—' : `${format(value)}${weeklyMark(lowerBound)}`;
}

type CashLike = Pick<WeeklyCash, 'source' | 'from' | 'to' | 'delta'> & { lowerBound?: boolean };
const dotted = (date: string) => date.replaceAll('-', '.');

/** Мөнгөн орлогын шошго эх сурвалжаар: касс, харилцахын тайлан эсвэл ERP snapshot-ын зөрүү. */
export const weeklyCashLabel = (cash: Pick<WeeklyCash, 'source'> | null | undefined): string =>
    cash?.source === 'cash_report' ? 'Мөнгөн орлого (касс)' : 'Мөнгөн орлого (ERP)';

/** Мөнгөн орлогын утга: тодорхойгүй (файл хамраагүй, эх алга) бол «—», 0 биш. */
export const weeklyCashValue = (cash: CashLike | null | undefined, format: (value: number) => string): string =>
    !cash || cash.delta === null || cash.delta === undefined ? '—' : `${format(cash.delta)}${weeklyMark(cash.lowerBound)}`;

/** Мөнгөн орлогын туслах мөр: хугацаа, эсвэл яагаад алга. */
export function weeklyCashHelper(cash: CashLike | null | undefined, hidden?: boolean): string {
    if (hidden) return 'Санхүүгийн эрхтэй ажилтан харна';
    if (!cash) return 'Касс, харилцахын тайлан эсвэл хоёр долоо хоногийн ERP экспорт хэрэгтэй';
    return cash.source === 'cash_report' ? `Касс ${dotted(cash.from)}–${dotted(cash.to)}` : `${cash.from} → ${cash.to}`;
}
