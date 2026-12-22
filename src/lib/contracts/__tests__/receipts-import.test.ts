import { describe, expect, it } from 'vitest';
import { buildWorkbookBuffer, readWorkbookGrids, readWorkbookSheets } from '@/lib/utils/xlsx';
import {
    buildReceiptMatcher, chainPeriods, isCashReportGrid, isCashReportSheet, parseReceiptFile, periodFromText, planReceiptImport, receiptAmount,
    type ReceiptContract, type ReceiptGrid, type ReceiptRow,
} from '../receipts-import';

// ERP «Касс, харилцахын тайлан»-гийн хэлбэр (толгой эхний мөрөнд, доор нийт дүнгийн мөр); нэр, регистр, дүн зохиомол.
const HEADER = ['Огноо', 'Харилцагч', 'Харилцагчийн регистр', 'Гүйлгээний утга', 'Төгрөгөөр'];
const TODAY = '2026-12-15';
const PERIOD = { from: '2026-12-01', to: '2026-12-14' };
const grid = (rows: unknown[][], name = 'Sheet1'): ReceiptGrid => ({ name, rows: rows.map((cells, index) => ({ row: index + 1, cells })) });

const contract = (id: number, extra: Partial<ReceiptContract> = {}): ReceiptContract => ({
    id: `00000000-0000-4000-8000-00000000000${id}`, contract_number: null, unit_label: `Б1-${id}`, customer_name: `Харилцагч ${id}`,
    customer_registration: null, contract_status: 'active', ...extra,
});
const C1 = contract(1, { contract_number: '641-EL-A-25/12', customer_registration: 'УП90010101' });
const C2 = contract(2, { contract_number: '642-EL-B-25/12', customer_registration: 'УП90020202', unit_number: '12' });
const C3 = contract(3, { contract_number: '643-EL-A-25/12', customer_registration: 'УП90020202', unit_number: '31' });
const row = (extra: Partial<ReceiptRow> = {}): ReceiptRow => ({
    row: 5, date: '2026-12-01', customer: 'Бат', registration: null, description: '641-EL-A-25/12 гэрээний төлбөр', amount: 17_000_000, error: null, ...extra,
});

describe('касс, харилцахын тайлан задлах', () => {
    it('эхний мөрөн дэх толгой (ERP-ийн экспорт), нийт дүнгийн мөрийг алгасаж файлын нийтийг санана', () => {
        const parsed = parseReceiptFile([grid([
            HEADER,
            [new Date(2026, 11, 1), 'Бат', 'УП90010101', '641-EL-A-25/12 гэрээний төлбөр', 17_000_000],
            ['2026.12.04', 'Дорж', '', 'урьдчилгаа', '2,500,000.00'],
            [null, null, null, null, 19_500_000],
        ])], { today: TODAY });
        expect(parsed).toMatchObject({ found: true, sheetName: 'Sheet1', titlePeriod: null, fileTotal: 19_500_000 });
        expect(parsed.rows).toEqual([
            { row: 2, date: '2026-12-01', customer: 'Бат', registration: 'УП90010101', description: '641-EL-A-25/12 гэрээний төлбөр', amount: 17_000_000, error: null },
            { row: 3, date: '2026-12-04', customer: 'Дорж', registration: null, description: 'урьдчилгаа', amount: 2_500_000, error: null },
        ]);
        expect(parsed.skipped).toEqual([{ row: 4, reason: 'Нийт дүнгийн мөр', amount: 19_500_000 }]);
    });

    it('толгойн дээрх гарчгаас хугацааг уншина', () => {
        const parsed = parseReceiptFile([grid([
            ['Касс, харилцахын тайлан'],
            ['2026.12.01 - 2026.12.14'],
            HEADER,
            ['2026-12-02', 'Бат', '', 'төлбөр', 1000],
        ])], { today: TODAY });
        expect(parsed.titlePeriod).toEqual(PERIOD);
        expect(parsed.rows.map(item => item.row)).toEqual([4]);
    });

    it('«Нийт» мөрийг алгасна; алдаатай мөрийг мөрөнд тэмдэглэнэ (файлыг зогсоохгүй)', () => {
        const parsed = parseReceiptFile([grid([
            HEADER,
            ['Нийт', '', '', '', '19,000,000.00'],
            ['', '', '', 'Нийт дүн', 19_000_000],
            ['буруу', 'Бат', '', 'гэрээний төлбөр', 1000],
            ['2026-12-16', 'Бат', '', 'гэрээний төлбөр', 1000],
            ['2026-12-01', 'Бат', '', 'буцаалт', -500],
            ['2026-12-01', 'Бат', '', 'гэрээний төлбөр', '17000000,00'],
        ])], { today: TODAY });
        expect(parsed.skipped.map(item => item.row)).toEqual([2, 3]);
        expect(parsed.rows.map(item => [item.row, item.error])).toEqual([
            [4, 'Огноо танигдсангүй'], [5, 'Ирээдүйн огноо'],
            [6, 'Дүн 0-ээс их байх ёстой (зарлага, буцаалт кассын орлогын тайланд орохгүй)'], [7, 'Дүн танигдсангүй'],
        ]);
    });

    it('мянгатын таслал, бутархай, ₮ ба зайтай дүн; хоёрдмол таслалтай дүнг танихгүй', () => {
        expect(receiptAmount('17,000,000.00')).toBe(17_000_000);
        expect(receiptAmount('1 250 000.50 ₮')).toBe(1_250_000.5);
        expect(receiptAmount(5_000_000.004)).toBe(5_000_000);
        expect(receiptAmount('')).toBeNull();
        expect(receiptAmount('17000000,00')).toBe('invalid');
        expect(receiptAmount('abc')).toBe('invalid');
    });

    it('бодит .xlsx (exceljs): огнооны нүд, нийт мөрийн томьёо', async () => {
        const buffer = await buildWorkbookBuffer([{ name: 'Касс', aoa: [
            HEADER,
            [new Date(2026, 11, 1), 'Бат', 'УП90010101', '641-EL-A-25/12 гэрээний төлбөр', 17_000_000],
            [new Date(2026, 11, 11), 'Дорж', '', 'төлбөр', 3_500_000.5],
            ['', '', '', '', 20_500_000.5],
        ] }]);
        const parsed = parseReceiptFile(await readWorkbookGrids(buffer), { today: TODAY });
        expect(parsed.sheetName).toBe('Касс');
        expect(parsed.rows.map(item => [item.row, item.date, item.amount, item.error])).toEqual([
            [2, '2026-12-01', 17_000_000, null], [3, '2026-12-11', 3_500_000.5, null],
        ]);
        expect(parsed.fileTotal).toBe(20_500_000.5);
        // ERP / HUB импортын хуудас энэ файлыг кассын тайлан гэж таньж «Орлого импорт» руу чиглүүлнэ.
        expect((await readWorkbookSheets(buffer)).some(isCashReportSheet)).toBe(true);
    });

    it('шаардлагатай баганагүй файл кассын тайлан биш', () => {
        const other = grid([['Огноо', 'Дүн'], ['2026-12-01', 1]]);
        expect(parseReceiptFile([other], { today: TODAY }).found).toBe(false);
        expect(isCashReportGrid(other)).toBe(false);
        expect(isCashReportSheet({ name: 'ERP', columns: ['Тоот', 'Төлөв', 'Гэрээний дүн'], rows: [{ Тоот: 1 }] })).toBe(false);
    });
});

describe('нэгтгэсэн файл', () => {
    it('хэсэг бүрийн гарчиг, толгойг алгасаж хугацааг цуглуулна; нийт мөр бүрийг санана; бусад хуудсыг мэдээлнэ', () => {
        const parsed = parseReceiptFile([
            grid([
                ['Касс, харилцахын тайлан 2026.12.01-2026.12.07'],
                HEADER,
                ['2026-12-02', 'Бат', '', 'төлбөр', 1000],
                [null, null, null, null, 1000],
                [null, null, null, 'Касс, харилцахын тайлан 2026.12.08-2026.12.14', null],
                [null, 'Тайлбар: ERP-ээс 12.15-нд гаргав', null, null, null],
                HEADER,
                ['2026-12-09', 'Дорж', '', 'төлбөр', 2000],
                [null, null, null, 'Нийт', 2000],
            ], 'Нэгтгэсэн'),
            grid([HEADER, ['2026-12-03', 'Сүх', '', 'төлбөр', 5]], 'Өөр'),
            { ...grid([HEADER], 'Нуусан'), hidden: true },
        ], { today: TODAY });
        expect(parsed).toMatchObject({
            sheetName: 'Нэгтгэсэн', otherSheets: ['Өөр'], titlePeriod: { from: '2026-12-01', to: '2026-12-07' },
            titlePeriods: [{ from: '2026-12-01', to: '2026-12-07' }, { from: '2026-12-08', to: '2026-12-14' }], fileTotal: 2000, fileTotals: [1000, 2000],
        });
        expect(parsed.rows.map(item => [item.row, item.amount, item.error])).toEqual([[3, 1000, null], [8, 2000, null]]);
        expect(parsed.skipped.map(item => [item.row, item.reason])).toEqual([
            [4, 'Нийт дүнгийн мөр'], [5, 'Гарчгийн мөр (2026-12-08 – 2026-12-14)'], [6, 'Гарчиг, тайлбарын мөр (огноо, дүнгүй)'],
            [7, 'Давтагдсан толгой мөр (нэгтгэсэн файл)'], [9, 'Нийт дүнгийн мөр'],
        ]);
    });

    it('гарчгуудын хугацаа: давхцсан, дараалсан бол нэгдэл; завсартай бол эхний завсар', () => {
        const week = (from: string, to: string) => ({ from, to });
        expect(chainPeriods([])).toEqual({ period: null, gap: null });
        expect(chainPeriods([week('2026-12-08', '2026-12-14'), week('2026-12-01', '2026-12-07')])).toEqual({ period: week('2026-12-01', '2026-12-14'), gap: null });
        expect(chainPeriods([week('2026-12-01', '2026-12-10'), week('2026-12-08', '2026-12-14')])).toEqual({ period: week('2026-12-01', '2026-12-14'), gap: null });
        expect(chainPeriods([week('2026-11-24', '2026-11-30'), week('2026-12-01', '2026-12-07'), week('2026-12-01', '2026-12-03')]))
            .toEqual({ period: week('2026-11-24', '2026-12-07'), gap: null });
        expect(chainPeriods([week('2026-12-01', '2026-12-07'), week('2026-12-10', '2026-12-14')])).toEqual({ period: null, gap: week('2026-12-08', '2026-12-09') });
    });

    it('нийт: сүүлийн нийт эсвэл хэсгүүдийн нийтийн нийлбэр мөрийн нийлбэртэй тэнцвэл; давхар мөр шалгах мөр болно', () => {
        const rows = [row({ row: 1, amount: 1000, description: 'төлбөр' }), row({ row: 2, amount: 2000, description: 'төлбөр' })];
        expect(planReceiptImport({ period: PERIOD, contracts: [], rows, fileTotal: 2000, fileTotals: [1000, 2000] }).issues).toEqual([]);
        expect(planReceiptImport({ period: PERIOD, contracts: [], rows, fileTotal: 3000, fileTotals: [500, 3000] }).issues).toEqual([]);
        expect(planReceiptImport({ period: PERIOD, contracts: [], rows, fileTotal: 2000, fileTotals: [2000] }).issues.map(item => item.code)).toEqual(['total_mismatch']);
        expect(planReceiptImport({ period: PERIOD, contracts: [], rows, fileTotal: 2500, fileTotals: [400, 2500] }).issues.map(item => item.code)).toEqual(['total_mismatch']);

        // Утга, нэрийн том жижиг үсэг, зай, цэг хамаарахгүй; огноо эсвэл дүн өөр бол давхар биш.
        const plan = planReceiptImport({ period: PERIOD, contracts: [C1], rows: [
            row({ row: 1 }),
            row({ row: 2, customer: 'бат ', description: '641-EL-A-25/12  гэрээний төлбөр.' }),
            row({ row: 3, date: '2026-12-02' }),
            row({ row: 4, amount: 1 }),
        ] });
        expect(plan.rows.map(item => item.duplicateOf)).toEqual([null, 1, null, null]);
        expect(plan).toMatchObject({ duplicates: 1, review: 1, total: 51_000_001 });
        expect(plan.stored).toHaveLength(4);
    });
});

describe('хугацаа', () => {
    it('файлын нэр, гарчгийн хэлбэрүүд', () => {
        expect(periodFromText('2026.12.01-2026.12.14_1.xlsx')).toEqual(PERIOD);
        expect(periodFromText('Касс 2026-12-01 — 2026-12-14')).toEqual(PERIOD);
        expect(periodFromText('2026/12/1_2026/12/14.csv')).toEqual(PERIOD);
    });

    it('буруу огноо, урвуу хугацаа, нэг огноо → null (таахгүй)', () => {
        expect(periodFromText('2026.02.30-2026.03.05')).toBeNull();
        expect(periodFromText('2026.12.14-2026.12.01')).toBeNull();
        expect(periodFromText('2026.12.01.xlsx')).toBeNull();
        expect(periodFromText(null)).toBeNull();
    });
});

describe('гэрээ тулгах', () => {
    const matcher = buildReceiptMatcher([C1, C2, C3, contract(4, { contract_number: '123' })]);

    it('утга доторх дугаар — үсгийн том/жижиг, зай, зураас, налуу зураас, кирилл хувилбар', () => {
        for (const text of [
            '641-EL-A-25/12 гэрээний төлбөр',
            'гэрээ №641-el-a-25/12-ны төлбөр',
            '641 EL A 25/12 төлбөр',
            '641–EL–A–25／12 төлбөр',
            '641-ЕL-А-25\\12',
        ]) expect(matcher.byNumber(text), text).toEqual([C1.id]);
    });

    it('өөр цифртэй наалдсан, богино эсвэл нэг хэсэгтэй дугаар таарахгүй', () => {
        expect(matcher.byNumber('1641-EL-A-25/12 төлбөр')).toEqual([]);
        expect(matcher.byNumber('641-EL-A-25/123 төлбөр')).toEqual([]);
        expect(matcher.byNumber('123 дугаартай гэрээний төлбөр')).toEqual([]);
        expect(matcher.byNumber(null)).toEqual([]);
    });

    it('урт дугаар богинохоо давамгайлна; регистр хэвшүүлнэ', () => {
        const nested = buildReceiptMatcher([C1, contract(5, { contract_number: 'EL-A-25/12' })]);
        expect(nested.byNumber('641-EL-A-25/12 төлбөр')).toEqual([C1.id]);
        expect(matcher.byRegistration('уп 9001-0101')).toEqual([C1.id]);
        expect(matcher.byRegistration('УП90020202')).toHaveLength(2);
    });
});

describe('төлөвлөгөө', () => {
    it('дугаар, регистрийн багана, утган дахь РД, тоотоор нарийсгасан РД, тохироогүй', () => {
        const plan = planReceiptImport({
            period: PERIOD, contracts: [C1, C2, C3],
            rows: [
                row({ row: 1 }),
                row({ row: 2, description: 'гэрээний төлбөр', registration: 'УП90010101' }),
                row({ row: 3, description: 'УП90010101 төлбөр', registration: null }),
                row({ row: 4, description: '31 тоот төлбөр', registration: 'УП90020202' }),
                row({ row: 5, description: 'гэрээний төлбөр', registration: 'УП90020202' }),
                row({ row: 6, description: 'хүүхдийн мөнгө', registration: null }),
            ],
        });
        expect(plan.rows.map(item => [item.row, item.status, item.match, item.contractId])).toEqual([
            [1, 'matched', 'number', C1.id],
            [2, 'matched', 'registration', C1.id],
            [3, 'matched', 'registration', C1.id],
            [4, 'matched', 'registration', C3.id],
            [5, 'unmatched', null, null],
            [6, 'unmatched', null, null],
        ]);
        expect(plan.rows[4]).toMatchObject({ message: 'Регистрээр 2 гэрээ таарсан', candidates: [{ id: C2.id }, { id: C3.id }] });
        expect(plan.rows[5].message).toBe('Утгад гэрээний дугаар, регистр, тоот алга');
        expect(plan.counts).toEqual({ matched: 4, unmatched: 2, error: 0 });
        // Тохироогүй мөр ч мөнгөн урсгалд орно (блок тодорхойгүй): нийт = бүх алдаагүй мөр.
        expect(plan).toMatchObject({ total: 102_000_000, matchedTotal: 68_000_000, unmatchedTotal: 34_000_000, review: 2, issues: [] });
        expect(plan.stored.map(item => [item.row, item.contractId])).toEqual([[1, C1.id], [2, C1.id], [3, C1.id], [4, C3.id], [5, null], [6, null]]);
    });

    it('өмнөх файлын холболт, тоот + нэр, тоот нэр таараагүй → сонголт', () => {
        const named = contract(6, { unit_number: '45', customer_name: 'Ганбат Болд', customer_registration: null });
        const plan = planReceiptImport({
            period: PERIOD, contracts: [C1, named],
            remembered: [{ registration: 'АБ12345678', contractId: C1.id }],
            rows: [
                row({ row: 1, description: 'төлбөр', registration: 'аб12345678' }),
                row({ row: 2, description: '45 тоот', customer: 'Болд Ганбат' }),
                row({ row: 3, description: '45 тоот', customer: 'Сүх' }),
            ],
        });
        expect(plan.rows.map(item => [item.status, item.match, item.contractId])).toEqual([
            ['matched', 'remembered', C1.id], ['matched', 'unit', named.id], ['unmatched', null, null],
        ]);
        expect(plan.rows[2]).toMatchObject({ candidates: [{ id: named.id }], message: 'Тоот 45-тэй гэрээ байгаа ч харилцагчийн нэр таарсангүй — шалгаж сонгоно уу' });
        // Тоот/нэр, өмнөх файлаар тулгасан ба тохироогүй мөрийг хэрэглэгч шалгана.
        expect(plan.review).toBe(3);
    });

    it('нэг дугаартай хэд хэдэн байр: тоотоор нарийсгаж шалгуулна, тоотгүй бол таахгүй — байраар нь сонгуулна', () => {
        const NUMBER = '700-EL-P-26/42';
        const parking = contract(7, { contract_number: NUMBER, product_type: 'parking', unit_label: 'Б1-42 (01)', unit_number: '42', customer_name: 'Тест Нэг' });
        const storage = contract(8, { contract_number: NUMBER, product_type: 'industry', unit_label: 'Б1-15 (01)', unit_number: '15', customer_name: 'Тест Нэг' });
        const plan = planReceiptImport({
            period: PERIOD, contracts: [parking, storage, C1],
            rows: [
                row({ row: 1, description: `${NUMBER} төлбөр` }), // дугаарын «42» тоот биш
                row({ row: 2, description: `${NUMBER} 15 тоот төлбөр` }),
                row({ row: 3, description: `${NUMBER} 42 ба 15 тоот` }),
                row({ row: 4, description: `${NUMBER}, 641-EL-A-25/12 төлбөр` }),
            ],
        });
        expect(plan.rows.map(item => [item.status, item.match, item.contractId])).toEqual([
            ['unmatched', null, null], ['matched', 'unit', storage.id], ['unmatched', null, null], ['unmatched', null, null],
        ]);
        expect(plan.rows[0]).toMatchObject({ message: `«${NUMBER}» дугаартай 2 байр байна — аль байрных болохыг сонгоно уу`, candidates: [{ id: parking.id }, { id: storage.id }] });
        expect(plan.rows[1].warning).toBe(`«${NUMBER}» дугаартай 2 байраас тоотоор сонгосон — шалгана уу`);
        // Хоёр өөр гэрээ: байр биш, дугаарын тоог хэлнэ.
        expect(plan.rows[3].message).toBe('Утгад 2 гэрээний дугаар таарсан');
        expect(plan.review).toBe(4);
        expect(plan.contracts.map(option => option.label)).toEqual([
            '641-EL-A-25/12 · Б1-1 · Харилцагч 1', `${NUMBER} · Агуулах Б1-15 (01) · Тест Нэг`, `${NUMBER} · Зогсоол Б1-42 (01) · Тест Нэг`,
        ]);
    });

    it('гараар сонголт автомат тулгалтыг дарна; «Гэрээгүй» (null) мөрийг гэрээгүй болгоно; олдохгүй гэрээ', () => {
        const plan = planReceiptImport({
            period: PERIOD, contracts: [C1, C2],
            assignments: new Map<number, string | null>([[1, C2.id], [2, null], [3, 'missing']]),
            rows: [row({ row: 1 }), row({ row: 2 }), row({ row: 3, description: 'төлбөр' })],
        });
        expect(plan.rows.map(item => [item.status, item.match, item.contractId, item.noContract])).toEqual([
            ['matched', 'manual', C2.id, false], ['unmatched', null, null, true], ['unmatched', null, null, false],
        ]);
        expect(plan.rows[2].message).toBe('Сонгосон гэрээ энэ төсөлд олдсонгүй');
    });

    it('цуцлагдсан ба амьд гэрээ хоёулаа таарвал амьдыг; ганц цуцлагдсан бол анхааруулгатай холбоно', () => {
        const cancelled = { ...C1, id: contract(7).id, contract_status: 'cancelled' };
        expect(planReceiptImport({ period: PERIOD, contracts: [cancelled, C1], rows: [row({ row: 1 })] }).rows[0])
            .toMatchObject({ status: 'matched', contractId: C1.id, warning: null });
        expect(planReceiptImport({ period: PERIOD, contracts: [cancelled], rows: [row({ row: 1 })] }).rows[0])
            .toMatchObject({ status: 'matched', contractId: cancelled.id, warning: 'Цуцлагдсан гэрээ' });
    });

    it('асуудал: алдаатай мөр, хугацаанаас гадуур, файлын нийт таарахгүй, мөргүй', () => {
        const errors = planReceiptImport({ period: PERIOD, contracts: [C1], rows: [row({ row: 1, error: 'Огноо танигдсангүй', date: null })] });
        expect(errors.issues.map(item => item.code)).toEqual(['row_errors']);
        expect(errors.stored).toEqual([]);

        const outside = planReceiptImport({ period: PERIOD, contracts: [C1], rows: [row({ row: 1, date: '2026-11-30' })] });
        expect(outside.rows[0]).toMatchObject({ status: 'error', message: 'Огноо хугацаанаас (2026-12-01 – 2026-12-14) гадуур' });
        expect(outside.issues.map(item => item.code)).toEqual(['outside_period']);

        const mismatch = planReceiptImport({ period: PERIOD, contracts: [C1], rows: [row({ row: 1 })], fileTotal: 17_000_001 });
        expect(mismatch.issues).toEqual([{ code: 'total_mismatch', message: 'Файлын нийт дүн 17,000,001₮ уншсан мөрийн нийлбэр 17,000,000₮-тэй таарахгүй байна' }]);
        expect(planReceiptImport({ period: PERIOD, contracts: [C1], rows: [row({ row: 1 })], fileTotal: 17_000_000 }).issues).toEqual([]);

        expect(planReceiptImport({ period: PERIOD, contracts: [C1], rows: [] }).issues.map(item => item.code)).toEqual(['no_rows']);
    });

    it('hash-ийн эх: хугацаа, тулгалт өөрчлөгдвөл өөр; ижил оролт ижил', () => {
        const rows = [row({ row: 1 })];
        const first = planReceiptImport({ period: PERIOD, contracts: [C1, C2], rows });
        expect(planReceiptImport({ period: PERIOD, contracts: [C1, C2], rows }).canonical).toBe(first.canonical);
        expect(planReceiptImport({ period: { ...PERIOD, to: '2026-12-13' }, contracts: [C1, C2], rows }).canonical).not.toBe(first.canonical);
        expect(planReceiptImport({ period: PERIOD, contracts: [C1, C2], rows, assignments: new Map([[1, C2.id]]) }).canonical).not.toBe(first.canonical);
    });

    it('гараар сонгох жагсаалт: бүх гэрээ (цуцлагдсаныг тэмдэглэж), ижил шошгыг ID-гаар ялгана', () => {
        const twin = contract(6, { contract_number: null, unit_label: 'Б1-1', customer_name: 'Харилцагч 1' });
        const plan = planReceiptImport({ period: PERIOD, rows: [], contracts: [contract(1), twin, { ...C2, contract_status: 'cancelled' }] });
        expect(plan.contracts.map(option => option.label)).toEqual([
            '642-EL-B-25/12 · Б1-2 · Харилцагч 2 (цуцлагдсан)',
            `Б1-1 · Харилцагч 1 · ${contract(1).id.slice(0, 8)}`, `Б1-1 · Харилцагч 1 · ${twin.id.slice(0, 8)}`,
        ]);
    });
});
