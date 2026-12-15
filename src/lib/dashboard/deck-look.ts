/**
 * Лхагвын илтгэлийн загвар (client-safe, жижиг — хуудас сонгогчдоо үүнийг л импортолно; `weekly-deck.ts` бүхлээрээ
 * зөвхөн товч дарахад ачаална). «band» = цайвар бие, зурагтай хар хөх гарчгийн зурвас (анхдагч); «glass» = бараан
 * дэвсгэр, шилэн карт, хэсгийн цэс, төслийн 3D зураг (эзний reference 2026-12-15). Слайдын дараалал, бичвэр, тоо ижил.
 */
export type DeckLook = 'band' | 'glass';
export const DECK_LOOKS: readonly DeckLook[] = ['band', 'glass'];
export const DECK_LOOK_LABEL: Record<DeckLook, string> = { band: 'Цайвар', glass: 'Шөнө' };
export const isDeckLook = (value: unknown): value is DeckLook => value === 'band' || value === 'glass';
/** Хэрэглэгчийн сүүлд сонгосон загвар (хөтөч дээр). */
export const DECK_LOOK_STORAGE_KEY = 'vertmonhub_deck_look';
