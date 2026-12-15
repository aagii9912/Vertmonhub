// @vitest-environment node
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import PptxGenJS from 'pptxgenjs';
import { SaxesParser } from 'saxes';
import { buildTeamDeck } from '../team-deck';
import { fillEmptyHeaders, finalizeDeck, PPTX_MIME, repairTableRef } from '../deck-package';
import { teamInput } from './team-deck-fixture';

/**
 * pptxgenjs-ийн бичсэн жинхэнэ илтгэл + баганан, бялуун график (суулгасан Excel-тэй). Багийн загварын илтгэл 2026-11-13-наас
 * графикгүй (хүснэгт + өнгөн дүүргэлт) болсон тул `finalizeDeck`-ийн графикийн засварыг туршилтын хоёр графикаар шалгана.
 */
async function rawDeck(): Promise<ArrayBuffer> {
    const pres = new PptxGenJS();
    buildTeamDeck(pres, teamInput());
    const slide = pres.addSlide();
    slide.addChart('bar', [{ name: '10/07–10/13', labels: ['7786 Оператор', 'Чат'], values: [40, 33] }, { name: '10/14–10/20', labels: ['7786 Оператор', 'Чат'], values: [53, 45] }],
        { x: 0.6, y: 1.2, w: 6, h: 3, barDir: 'col', barGrouping: 'clustered' });
    slide.addChart('pie', [{ name: '10/14–10/20', labels: ['Б1 E7', 'Б2 A'], values: [6, 2] }], { x: 7, y: 1.2, w: 4, h: 3 });
    return await pres.write({ outputType: 'arraybuffer' }) as ArrayBuffer;
}

const embedded = (zip: JSZip) => Object.keys(zip.files).filter(name => /^ppt\/embeddings\/.+\.xlsx$/.test(name)).sort();

async function expectWellFormed(zip: JSZip, part: string) {
    const body = await zip.file(part)!.async('string');
    const parser = new SaxesParser();
    expect(() => { parser.write(body); parser.close(); }, part).not.toThrow();
}

describe('finalizeDeck — the downloaded pptx', () => {
    it('cleans the chart workbook table range and names the empty header cell, so «Edit Data» opens without a repair', async () => {
        // pptxgenjs суулгасан Excel-ийг бүх илтгэлд нийтлэг тоологчоор дугаарладаг — нэг файлыг харьцуулна.
        const rawBuffer = await rawDeck();
        const raw = await JSZip.loadAsync(rawBuffer);
        const workbooks = embedded(raw);
        expect(workbooks.length).toBeGreaterThan(0);
        // pptxgenjs 4.0.1-ийн алдаа (засахаас өмнө): муж «A1:D5'», толгойн A1 хоосон.
        const before = await JSZip.loadAsync(await raw.file(workbooks[0])!.async('arraybuffer'));
        expect(await before.file('xl/tables/table1.xml')!.async('string')).toMatch(/ref="[A-Z]+\d+:[A-Z]+\d+'"/);

        const blob = await finalizeDeck(rawBuffer);
        expect(blob.type).toBe(PPTX_MIME);
        const fixed = await JSZip.loadAsync(await blob.arrayBuffer());
        expect(embedded(fixed)).toEqual(workbooks);
        for (const path of workbooks) {
            const book = await JSZip.loadAsync(await fixed.file(path)!.async('arraybuffer'));
            const table = await book.file('xl/tables/table1.xml')!.async('string');
            const ref = /<table\b[^>]*\sref="([^"]*)"/.exec(table)![1];
            expect(ref, path).toMatch(/^[A-Z]+\d+:[A-Z]+\d+$/);
            const names = [...table.matchAll(/<tableColumn\b[^>]*\sname="([^"]*)"/g)].map(match => match[1]);
            const shared = [...(await book.file('xl/sharedStrings.xml')!.async('string')).matchAll(/<si><t[^>]*>([^<]*)<\/t><\/si>/g)].map(match => match[1]);
            const sheet = await book.file('xl/worksheets/sheet1.xml')!.async('string');
            const header = [...sheet.matchAll(/<c r="([A-Z]+)1" t="s"><v>(\d+)<\/v><\/c>/g)].map(match => shared[Number(match[2])]);
            expect(header, path).toEqual(names);
            for (const part of ['xl/tables/table1.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']) await expectWellFormed(book, part);
        }
    });

    it('keeps every slide, chart and note identical and compresses the file', async () => {
        const rawBuffer = await rawDeck();
        const raw = await JSZip.loadAsync(rawBuffer);
        const blob = await finalizeDeck(rawBuffer);
        const fixed = await JSZip.loadAsync(await blob.arrayBuffer());
        const files = (zip: JSZip) => Object.keys(zip.files).filter(name => !zip.files[name].dir && !name.startsWith('ppt/embeddings/'));
        // Ижил байттай зураг нэг файл болно (`dedupeMedia`) — бусад хэсэг бүгд хэвээр, холбоос (.rels) л үлдсэн файл руу заана.
        const dropped = files(raw).filter(name => !fixed.file(name));
        expect(dropped.every(name => name.startsWith('ppt/media/'))).toBe(true);
        const parts = files(raw).filter(name => !dropped.includes(name));
        expect(files(fixed)).toEqual(parts);
        for (const name of parts.filter(part => !part.endsWith('.rels'))) expect(await fixed.file(name)!.async('string'), name).toBe(await raw.file(name)!.async('string'));
        for (const name of parts.filter(part => part.endsWith('.rels'))) {
            const [before, after] = await Promise.all([raw.file(name)!.async('string'), fixed.file(name)!.async('string')]);
            expect(after.replace(/Target="\.\.\/media\/[^"]+"/g, ''), name).toBe(before.replace(/Target="\.\.\/media\/[^"]+"/g, ''));
            for (const [, target] of after.matchAll(/Target="\.\.\/media\/([^"]+)"/g)) expect(fixed.file(`ppt/media/${target}`), `${name} → ${target}`).not.toBeNull();
        }
        for (const name of parts.filter(part => part.endsWith('.xml') || part.endsWith('.rels'))) await expectWellFormed(fixed, name);
        // pptxgenjs шахалтгүй (STORE) бичдэг — DEFLATE-ээр хэд дахин багасна.
        expect(blob.size).toBeLessThan(rawBuffer.byteLength / 3);
    });

    it('stores the project background once: identical images of the cover, closing and content masters become one file, every link still resolves', async () => {
        const pres = new PptxGenJS();
        const bytes = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(4096, 7)]);
        const background = { data: `image/png;base64,${bytes.toString('base64')}`, width: 1920, height: 1080 };
        buildTeamDeck(pres, teamInput({ coverImage: background, logo: null, slides: [], images: {} }));
        const raw = await pres.write({ outputType: 'arraybuffer' }) as ArrayBuffer;
        const media = (zip: JSZip) => Object.keys(zip.files).filter(name => /^ppt\/media\/[^/]+$/.test(name));
        const same = async (zip: JSZip) => (await Promise.all(media(zip).map(name => zip.file(name)!.async('nodebuffer')))).filter(file => file.equals(bytes)).length;
        const before = await JSZip.loadAsync(raw);
        expect(await same(before)).toBe(3);
        const fixed = await JSZip.loadAsync(await (await finalizeDeck(raw)).arrayBuffer());
        expect(await same(fixed)).toBe(1);
        expect(media(before).length - media(fixed).length).toBe(2);
        // Гурван мастерын зураг (нүүр, төгсгөл, агуулга) нэг файл руу заана; градиент PNG-үүд тусдаа.
        const layoutRels = Object.keys(fixed.files).filter(name => /^ppt\/slideLayouts\/_rels\/.+\.rels$/.test(name));
        const targets = (await Promise.all(layoutRels.map(name => fixed.file(name)!.async('string')))).flatMap(rels => [...rels.matchAll(/Target="\.\.\/media\/([^"]+)"/g)].map(match => match[1]));
        for (const target of targets) expect(fixed.file(`ppt/media/${target}`), target).not.toBeNull();
        const shared = (await Promise.all([...new Set(targets)].map(async target => ({ target, file: await fixed.file(`ppt/media/${target}`)!.async('nodebuffer') })))).filter(item => item.file.equals(bytes));
        expect(shared).toHaveLength(1);
        expect(targets.filter(target => target === shared[0].target)).toHaveLength(3);
    });

    it('leaves a deck without charts intact', async () => {
        const pres = new PptxGenJS();
        pres.addSlide().addText('Тест', { x: 1, y: 1, w: 3, h: 1 });
        const raw = await pres.write({ outputType: 'arraybuffer' }) as ArrayBuffer;
        const fixed = await JSZip.loadAsync(await (await finalizeDeck(raw)).arrayBuffer());
        expect(await fixed.file('ppt/slides/slide1.xml')!.async('string')).toContain('<a:t>Тест</a:t>');
    });
});

describe('workbook repair helpers', () => {
    it('strips anything but cell addresses from the table range', () => {
        expect(repairTableRef(`<table id="1" name="Table1" displayName="Table1" ref="A1:D5'" totalsRowShown="0">`)).toBe('<table id="1" name="Table1" displayName="Table1" ref="A1:D5" totalsRowShown="0">');
        expect(repairTableRef('<table ref="A1:B3">')).toBe('<table ref="A1:B3">');
    });

    it('fills only empty header cells with the column name and keeps other strings and counts consistent', () => {
        const sheet = '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>0</v></c></row></sheetData>';
        const shared = '<sst count="2" uniqueCount="2"><si><t xml:space="preserve"></t></si><si><t>10/07–10/13</t></si></sst>';
        const result = fillEmptyHeaders(sheet, shared, ['Column1', '10/07–10/13'])!;
        expect(result.sheet).toContain('<c r="A1" t="s"><v>2</v></c>');
        expect(result.sheet).toContain('<c r="A2" t="s"><v>0</v></c>');
        expect(result.shared).toBe('<sst count="3" uniqueCount="3"><si><t xml:space="preserve"></t></si><si><t>10/07–10/13</t></si><si><t>Column1</t></si></sst>');
        expect(fillEmptyHeaders(result.sheet, result.shared, ['Column1', '10/07–10/13'])).toBeNull();
    });
});
