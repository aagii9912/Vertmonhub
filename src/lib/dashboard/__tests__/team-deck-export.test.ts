import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { exportTeamDeck } from '../weekly-deck-export';
import { meetingDate, meetings, negotiations, plan, range, slides, weeklySales, workPlan } from './team-deck-fixture';

/** Хөтөчийн экспорт (jsdom): эх сурвалж бүтэлгүйтсэн ч илтгэл татагдаж, тэр слайд нь «ачаалж чадсангүй». */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** jsdom-ийн Blob-д arrayBuffer() алга — FileReader-ээр уншина. */
const readBlob = (blob: Blob) => new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
});

async function slideTexts(blob: Blob) {
    const zip = await JSZip.loadAsync(await readBlob(blob));
    const names = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
        .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
    const xml = await Promise.all(names.map(name => zip.file(name)!.async('string')));
    const layouts = await Promise.all(Object.keys(zip.files).filter(name => /slideLayout\d+\.xml$/.test(name)).map(name => zip.file(name)!.async('string')));
    return { text: xml.map(part => [...part.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(match => match[1]).join(' ')), layouts: layouts.join(' ') };
}

/** Төслийн зургийн багцын (`/report-backgrounds/elysium/*.jpg`) статик файл — 1×1 PNG. */
const PNG_BYTES = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), char => char.charCodeAt(0));
const picture = () => ({ ok: true, status: 200, blob: async () => new Blob([PNG_BYTES], { type: 'image/png' }) }) as unknown as Response;

describe('exportTeamDeck (browser export)', () => {
    let blobs: Blob[];
    let downloads: string[];
    beforeEach(() => {
        blobs = [];
        downloads = [];
        vi.stubGlobal('URL', Object.assign(URL, {
            createObjectURL: vi.fn((blob: Blob) => { blobs.push(blob); return `blob:deck-${blobs.length}`; }),
            revokeObjectURL: vi.fn(),
        }));
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download); });
        vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1600, height: 900, close: () => {} })));
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('still downloads the deck when one source fails and branding is missing', async () => {
        const requested: string[] = [];
        vi.mocked(fetch).mockImplementation(async input => {
            const url = String(input);
            requested.push(url);
            if (url.startsWith('/api/dashboard/reports/plan-performance')) return json(plan());
            if (url.startsWith('/api/dashboard/reports/sales-activity')) return json({ error: 'Өдрийн тайлангийн хүснэгт алга' }, 503);
            if (url.startsWith('/api/dashboard/reports/meeting-details')) return json(meetings());
            if (url.startsWith('/api/dashboard/reports/negotiations')) return json(negotiations());
            if (url.startsWith('/api/dashboard/work-plan')) return json(workPlan());
            if (url.startsWith('/api/dashboard/report-branding')) return json({ error: 'Хандах эрхгүй' }, 403);
            if (url.startsWith('/report-backgrounds/elysium/')) return picture();
            return json({ error: `unexpected ${url}` }, 500);
        });
        const result = await exportTeamDeck({
            projectName: 'Elysium Residence', meetingDate, range, weeklySales: weeklySales(),
            slides: slides().filter(slide => !slide.image_paths.length),
        });
        expect(result).toEqual({ fileName: 'Elysium Residence - Борлуулалт (албаны загвар) - Лхагва 2026-10-21.pptx', failedImages: 0, failedSources: 1 });
        expect(downloads).toEqual([result.fileName]);
        expect(requested).toEqual(expect.arrayContaining([
            '/api/dashboard/reports/plan-performance?year=2026&through=2026-10-20&hubAsOf=2026-10-21',
            '/api/dashboard/reports/sales-activity?meeting=2026-10-21&from=2026-10-14&to=2026-10-20',
            '/api/dashboard/reports/meeting-details?meeting=2026-10-21&from=2026-10-14&to=2026-10-20',
            '/api/dashboard/reports/negotiations',
            '/api/dashboard/work-plan?month=2026-10',
            '/api/dashboard/report-branding',
        ]));
        const { text, layouts } = await slideTexts(blobs[0]);
        expect(text.find(slide => slide.includes('БОРЛУУЛАЛТЫН АЛБА-ТООН МЭДЭЭЛЭЛ'))).toContain('Мэдээлэл ачаалж чадсангүй.');
        expect(text.find(slide => slide.includes('10-Р САРЫН БОРЛУУЛАЛТЫН ТӨЛӨВЛӨГӨӨ, ГҮЙЦЭТГЭЛ'))).toContain('Гэрээний дүн 2,245,776,000 2,195,395,000 98%');
        // Сарын ажлын төлөвлөгөө Hub-ийн жагсаалтаас: хариуцагчийн нэрийн эхний үсэг, хийгдсэн ✓.
        expect(text.find(slide => slide.includes('10-р сарын бусад ажлын төлөвлөгөө'))).toContain('✓ Showroom тохижуулах Ч, Х');
        // Брэндгүй: төслийн нэр, анхдагч хөл бичвэр.
        expect(text[0]).toBe('Elysium Residence 2026 оны 10.14-10.20 хүртэлх тайлан');
        expect(layouts).toContain('ВЕРТМОН ПРОПЕРТИС');
        // Elysium-ийн зургийн багц (брэндгүй ч): нүүр/төгсгөл нэг зураг + хэсгийн 8 зураг нэг нэг удаа татагдаж, мастерын дэвсгэр болно.
        const backgrounds = requested.filter(url => url.startsWith('/report-backgrounds/elysium/'));
        expect(backgrounds).toHaveLength(9);
        expect(new Set(backgrounds).size).toBe(9);
        expect(backgrounds).toContain('/report-backgrounds/elysium/towers-dusk.jpg');
        expect(layouts.match(/<p:pic>/g)!.length).toBeGreaterThanOrEqual(8);
    });

    it('a project without an image set and without a branding cover keeps the plain deck; a failed background is counted', async () => {
        const requested: string[] = [];
        vi.mocked(fetch).mockImplementation(async input => {
            requested.push(String(input));
            return json({ error: 'Түр боломжгүй' }, 503);
        });
        const plain = await exportTeamDeck({ projectName: 'Mandala Garden', meetingDate, range, slides: [] });
        expect(plain.failedImages).toBe(0);
        expect(requested.some(url => url.startsWith('/report-backgrounds/'))).toBe(false);
        expect((await slideTexts(blobs[0])).layouts).not.toContain('<p:pic>');
        // Elysium: зураг татагдаагүй → зураггүй илтгэл, тоологдоно (хуудас «N зураг ачаалж чадсангүй» гэж анхааруулна).
        const failed = await exportTeamDeck({ projectName: 'Elysium Residence', meetingDate, range, slides: [] });
        expect(failed.failedImages).toBe(9);
        expect((await slideTexts(blobs[1])).layouts).not.toContain('<p:pic>');
    });

    it('«glass» look loads only the two 3D renders of the image set', async () => {
        const requested: string[] = [];
        vi.mocked(fetch).mockImplementation(async input => {
            const url = String(input);
            requested.push(url);
            if (url.startsWith('/report-backgrounds/elysium/')) return picture();
            return json({ error: 'Түр боломжгүй' }, 503);
        });
        const result = await exportTeamDeck({ projectName: 'Elysium Residence', meetingDate, range, slides: [], look: 'glass' });
        expect(result.failedImages).toBe(0);
        expect(requested.filter(url => url.startsWith('/report-backgrounds/')).sort()).toEqual(['/report-backgrounds/elysium/3d-court.png', '/report-backgrounds/elysium/3d-hero.png']);
        const { text, layouts } = await slideTexts(blobs[0]);
        expect(layouts.match(/Төслийн 3D загвар/g)).toHaveLength(2);
        expect(text[0]).toBe('Elysium Residence 2026 оны 10.14-10.20 хүртэлх тайлан');
    });

    it('marks the month contracts and floor maps unavailable when the page could not load the weekly report', async () => {
        vi.mocked(fetch).mockImplementation(async input => {
            const url = String(input);
            if (url.startsWith('/api/dashboard/report-branding')) return json({ branding: { displayName: null, footerText: null, coverImagePath: null, logoPath: null, updatedAt: null }, available: false });
            return json({ error: 'Түр боломжгүй' }, 503);
        });
        const result = await exportTeamDeck({ projectName: 'Elysium Residence', meetingDate, range, weeklySalesError: 'Гэрээ, үлдэгдлийн тайлан ачаалж чадсангүй', slides: [] });
        // 4 тайлан + сарын ажлын төлөвлөгөө + хуудаснаас ирээгүй долоо хоногийн тайлан.
        expect(result.failedSources).toBe(6);
        const { text } = await slideTexts(blobs[0]);
        for (const title of ['ЗАХИАЛГЫН ГЭРЭЭНИЙ', 'ДАВХРЫН ЗУРАГЛАЛ', 'САРЫН БОРЛУУЛАЛТЫН ТӨЛӨВЛӨГӨӨ', 'ЯРИГДАЖ БУЙ']) {
            expect(text.find(slide => slide.includes(title)), title).toContain('Мэдээлэл ачаалж чадсангүй.');
        }
        expect(text.at(-1)).toContain('Анхаарал хандуулсанд баярлалаа.');
    });
});
