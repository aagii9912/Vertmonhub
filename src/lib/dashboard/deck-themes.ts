/**
 * Лхагвын илтгэлийн төслийн зургууд (client-safe, цэвэр): төсөл бүрийн рендерүүд `public/report-backgrounds/<key>/`-д
 * (1600×900 JPEG, төслийн сайтын нийтэд ил зургууд) — нүүр, төгсгөл, агуулгын хэсэг бүрийн гарчгийн зурвасын зураг.
 * Одоогоор зөвхөн Elysium (эзний хүсэлт 2026-12-15, зургууд `elyy` репогийн `public/images`-ээс; булан дээрээ
 * зураг үүсгэгчийн ✦ тэмдэгтэй hero PNG-үүдийг аваагүй — тэмдэггүй рендерүүд). Шинэ төсөл нэмэхдээ
 * зургуудыг хавтсанд нь хийж, энд нэг мөр нэмнэ. Тохирох багцгүй төсөл брэндийн нүүрний зургаа л дэвсгэр болгоно.
 *
 * `content`-ийн дараалал = илтгэлийн хэсгийн дугаар (`sectionBackground(pres, n)`): 0 гэрээ · 1 яригдаж буй гэрээ ·
 * 2 төлөвлөгөө · 3 дуудлага, уулзалт · 4 уулзалтын дэлгэрэнгүй · 5 давхрын зураглал · 6 зурагтай слайд · 7 ажлын төлөвлөгөө.
 */
export interface DeckTheme {
    key: string;
    cover: string;
    closing: string;
    content: readonly string[];
    /** «glass» загварын тунгалаг дэвсгэртэй 3D зураг (нүүр, төгсгөл) — төслийн 3D загвараас рендерлэсэн PNG. */
    hero3d?: { cover: string; closing: string };
}

const THEMES: readonly { match: RegExp; theme: DeckTheme }[] = [
    {
        match: /elysium|элизиум/i,
        theme: {
            key: 'elysium', cover: 'towers-dusk.jpg', closing: 'towers-dusk.jpg',
            content: ['towers-winter.jpg', 'podium.jpg', 'elevation.jpg', 'canal.jpg', 'garden-path.jpg', 'towers-low.jpg', 'courtyard.jpg', 'masterplan.jpg'],
            // `ed3d` репогийн `public/models/exterior/elysium.glb`-ийг three.js-ээр рендерлэсэн (цамхгуудын орчмыг тайрсан).
            hero3d: { cover: '3d-hero.png', closing: '3d-court.png' },
        },
    },
];

/** Төслийн (эсвэл брэндийн харагдах) нэрээр зургийн багц; тохирохгүй бол null. */
export function deckThemeFor(...names: (string | null | undefined)[]): DeckTheme | null {
    return THEMES.find(item => names.some(name => !!name && item.match.test(name)))?.theme ?? null;
}

export const deckThemeUrl = (theme: DeckTheme, file: string) => `/report-backgrounds/${theme.key}/${file}`;
