import { describe, expect, it } from 'vitest';
import { buildWorkbookBuffer, readWorkbookGrids } from '@/lib/utils/xlsx';
import { CreatePaymentScheduleSchema } from '@/lib/validations/schemas';
import {
    buildReceiptMatcher, parseReceiptFile, planReceiptImport, receiptAmount, receiptRequestId,
    type ReceiptContract, type ReceiptGrid, type ReceiptRow,
} from '../receipts-import';

// Бодит хуулгын хэлбэр (дээр гарчиг, доор нийт дүнгийн мөр); нэр, регистр зохиомол.
const HEADER = ['Огноо', 'Харилцагч', 'Харилцагчийн регистр', 'Гүйлгээний утга', 'Төгрөгөөр'];
const TODAY = '2026-12-08';
const grid = (rows: unknown[][], name = 'Sheet1'): ReceiptGrid => ({ name, rows: rows.map((cells, index) => ({ row: index + 1, cells })) });

const contract = (id: number, extra: Partial<ReceiptContract> = {}): ReceiptContract => ({
    id: `00000000-0000-4000-8000-00000000000${id}`, contract_number: null, unit_label: `Б1-${id}`, customer_name: `Харилцагч ${id}`,
    customer_registration: null, contract_status: 'active', paid_amount: 0, ...extra,
});
const C1 = contract(1, { contract_number: '641-EL-A-25/12', customer_registration: 'УП90010101' });
const C2 = contract(2, { contract_number: '642-EL-B-25/12', customer_registration: 'УП90020202' });
const C3 = contract(3, { contract_number: '643-EL-A-25/12', customer_registration: 'УП90020202' });
const row = (extra: Partial<ReceiptRow> = {}): ReceiptRow => ({
    row: 5, date: '2026-12-01', customer: 'Бат', registration: null, description: '641-EL-A-25/12 тоот орон сууцны гэрээний төлбөр', amount: 17_000_000, error: null, ...extra,
});

describe('банкны хуулга задлах', () => {
    it('гарчгийн доорх толгойн мөрийг олж, нийт дүнгийн мөрийг алгасна', () => {
        const parsed = parseReceiptFile([grid([
            ['Хаан банк — орлогын хуулга'],
            ['2026-11-25 — 2026-12-01'],
            HEADER,
            [new Date(2026, 11, 1), 'Бат', 'УП90010101', '641-EL-A-25/12 тоот орон сууцны гэрээний төлбөр', 17_000_000],
            ['2026.11.28', 'Дорж', '', 'гэрээний төлбөр', '2,131,348,133.00'],
            [null, null, null, null, 2_148_348_133],
        ])], { today: TODAY });
        expect(parsed).toMatchObject({ found: true, sheetName: 'Sheet1' });
        expect(parsed.rows).toEqual([
            { row: 4, date: '2026-12-01', customer: 'Бат', registration: 'УП90010101', description: '641-EL-A-25/12 тоот орон сууцны гэрээний төлбөр', amount: 17_000_000, error: null },
            { row: 5, date: '2026-11-28', customer: 'Дорж', registration: null, description: 'гэрээний төлбөр', amount: 2_131_348_133, error: null },
        ]);
        expect(parsed.skipped).toEqual([{ row: 6, reason: 'Нийт дүнгийн мөр', amount: 2_148_348_133 }]);
    });

    it('«Нийт» гэж бичсэн мөрийг мөн алгасна, бусад алдаатай мөр файлыг зогсоохгүй', () => {
        const parsed = parseReceiptFile([grid([
            HEADER,
            ['Нийт', '', '', '', '19,000,000.00'],
            ['', '', '', 'Нийт дүн', 19_000_000],
            ['буруу', 'Бат', '', 'гэрээний төлбөр', 1000],
            ['2026-12-09', 'Бат', '', 'гэрээний төлбөр', 1000],
            ['2026-12-01', 'Бат', '', 'буцаалт', -500],
            ['2026-12-01', 'Бат', '', 'гэрээний төлбөр', '17000000,00'],
        ])], { today: TODAY });
        expect(parsed.skipped.map(item => item.row)).toEqual([2, 3]);
        expect(parsed.rows.map(item => [item.row, item.error])).toEqual([
            [4, 'Огноо танигдсангүй'], [5, 'Ирээдүйн огноо'],
            [6, 'Дүн 0-ээс их байх ёстой (зарлага, буцаалтыг энд оруулахгүй)'], [7, 'Дүн танигдсангүй'],
        ]);
    });

    it('мянгатын таслал, бутархай, ₮ ба зайтай дүн; хоёрдмол таслалтай дүнг танихгүй', () => {
        expect(receiptAmount('17,000,000.00')).toBe(17_000_000);
        expect(receiptAmount('1 250 000.50 ₮')).toBe(1_250_000.5);
        expect(receiptAmount(5_000_000.004)).toBe(5_000_000);
        expect(receiptAmount('2500')).toBe(2500);
        expect(receiptAmount('')).toBeNull();
        expect(receiptAmount('17000000,00')).toBe('invalid');
        expect(receiptAmount('12,34')).toBe('invalid');
        expect(receiptAmount('abc')).toBe('invalid');
    });

    it('Excel-ийн огноо (нүд, serial), текст огноо (YYYY-MM-DD, цагтай, цэгтэй) Улаанбаатарын өдрөөр', () => {
        const parsed = parseReceiptFile([grid([
            HEADER,
            [new Date(2026, 11, 1, 23, 30), 'А', '', 'төлбөр', 1],
            [46357, 'Б', '', 'төлбөр', 1],
            ['2026-12-02 09:15:00', 'В', '', 'төлбөр', 1],
            ['2026.12.03', 'Г', '', 'төлбөр', 1],
        ])], { today: TODAY });
        expect(parsed.rows.map(item => item.date)).toEqual(['2026-12-01', '2026-12-01', '2026-12-02', '2026-12-03']);
    });

    it('бодит .xlsx (exceljs) — огнооны нүд, гарчиг, нийт мөр', async () => {
        const buffer = await buildWorkbookBuffer([{ name: 'Хуулга', aoa: [
            ['Орлогын хуулга'],
            HEADER,
            [new Date(2026, 11, 1), 'Бат', 'УП90010101', '641-EL-A-25/12 тоот орон сууцны гэрээний төлбөр', 17_000_000],
            [new Date(2026, 10, 30), 'Дорж', 'УП90020202', 'төлбөр', 3_500_000.5],
            ['', '', '', '', 20_500_000.5],
        ] }]);
        const parsed = parseReceiptFile(await readWorkbookGrids(buffer), { today: TODAY });
        expect(parsed.sheetName).toBe('Хуулга');
        expect(parsed.rows.map(item => [item.row, item.date, item.amount, item.error])).toEqual([
            [3, '2026-12-01', 17_000_000, null], [4, '2026-11-30', 3_500_000.5, null],
        ]);
        expect(parsed.skipped).toEqual([{ row: 5, reason: 'Нийт дүнгийн мөр', amount: 20_500_000.5 }]);
    });

    it('шаардлагатай баганагүй файл танигдахгүй', () => {
        expect(parseReceiptFile([grid([['Огноо', 'Дүн'], ['2026-12-01', 1]])], { today: TODAY }).found).toBe(false);
    });
});

describe('гэрээ тулгах', () => {
    const matcher = buildReceiptMatcher([C1, C2, C3, contract(4, { contract_number: '123' })]);

    it('утга доторх дугаар — үсгийн том/жижиг, зай, зураас, налуу зураасын хувилбар', () => {
        for (const text of [
            '641-EL-A-25/12 тоот орон сууцны гэрээний төлбөр',
            'гэрээ №641-el-a-25/12-ны төлбөр',
            '641 EL A 25/12 төлбөр',
            '641–EL–A–25／12 төлбөр',
            '641-ЕL-А-25\\12', // кирилл Е, А; урвуу налуу зураас
            '641 - EL - A - 25 / 12',
        ]) expect(matcher.byNumber(text), text).toEqual([C1.id]);
    });

    it('өөр цифртэй наалдсан, богино эсвэл нэг хэсэгтэй дугаар таарахгүй', () => {
        expect(matcher.byNumber('1641-EL-A-25/12 төлбөр')).toEqual([]);
        expect(matcher.byNumber('641-EL-A-25/123 төлбөр')).toEqual([]);
        expect(matcher.byNumber('123 дугаартай гэрээний төлбөр')).toEqual([]);
        expect(matcher.byNumber(null)).toEqual([]);
    });

    it('хоёр гэрээний дугаар бичсэн утга хоёрдмол; урт дугаар богинохоо давамгайлна', () => {
        expect(matcher.byNumber('641-EL-A-25/12, 642-EL-B-25/12 төлбөр').sort()).toEqual([C1.id, C2.id].sort());
        const nested = buildReceiptMatcher([C1, contract(5, { contract_number: 'EL-A-25/12' })]);
        expect(nested.byNumber('641-EL-A-25/12 төлбөр')).toEqual([C1.id]);
    });

    it('регистрээр зөвхөн ганц гэрээ таарвал; хэвшүүлсэн (зай, зураас, жижиг үсэг)', () => {
        expect(matcher.byRegistration('уп 9001-0101')).toEqual([C1.id]);
        expect(matcher.byRegistration('УП90020202')).toHaveLength(2);
        expect(matcher.byRegistration('УП')).toEqual([]);
    });

    it('төлөвлөгөө: дугаараар, регистрээр, хоёрдмол регистр → Тохироогүй, гараар сонголт', () => {
        const plan = planReceiptImport({
            rows: [
                row({ row: 1 }),
                row({ row: 2, description: 'гэрээний төлбөр', registration: 'УП90010101' }),
                row({ row: 3, description: 'гэрээний төлбөр', registration: 'УП90020202' }),
                row({ row: 4, description: 'гэрээний төлбөр', registration: 'УП90020202', amount: 5 }),
                row({ row: 5, description: 'гэрээний төлбөр', registration: null }),
            ],
            contracts: [C1, C2, C3], schedules: [], assignments: new Map([[4, C3.id], [1, C2.id]]),
        });
        expect(plan.rows.map(item => [item.row, item.status, item.match, item.contractId])).toEqual([
            [1, 'new', 'number', C1.id], // гараар сонголт автомат тулгалтыг солихгүй
            [2, 'new', 'registration', C1.id],
            [3, 'unmatched', null, null],
            [4, 'new', 'manual', C3.id],
            [5, 'unmatched', null, null],
        ]);
        expect(plan.rows[2].message).toBe('Регистрээр 2 гэрээ таарсан — гараар сонгоно уу');
        expect(plan.counts).toEqual({ new: 3, duplicate: 0, unmatched: 2, error: 0 });
        expect(plan.newAmount).toBe(34_000_005);
    });

    it('цуцалсан эсвэл төлсөн дүн тодорхойгүй гэрээнд бүртгэхгүй (PaymentService-ийн дүрэм)', () => {
        const plan = planReceiptImport({
            rows: [row({ row: 1 }), row({ row: 2, description: '642-EL-B-25/12' })],
            contracts: [{ ...C1, contract_status: 'cancelled' }, { ...C2, paid_amount: null }], schedules: [],
        });
        expect(plan.rows.map(item => item.status)).toEqual(['error', 'error']);
        expect(plan.rows[0].message).toContain('Цуцалсан');
        expect(plan.rows[1].message).toContain('төлсөн дүн тодорхойгүй');
        expect(plan.posts).toEqual([]);
        expect(plan.contracts).toEqual([]);
    });

    it('гараар сонгох жагсаалт зөвхөн орлого хүлээн авах гэрээ, ижил шошгыг ялгана', () => {
        const twin = contract(6, { contract_number: null, unit_label: 'Б1-1', customer_name: 'Харилцагч 1' });
        const plan = planReceiptImport({ rows: [], contracts: [contract(1), twin, { ...C2, contract_status: 'cancelled' }], schedules: [] });
        expect(plan.contracts.map(option => option.label)).toEqual([
            `Б1-1 · Харилцагч 1 · ${contract(1).id.slice(0, 8)}`, `Б1-1 · Харилцагч 1 · ${twin.id.slice(0, 8)}`,
        ]);
    });
});

describe('давхардлаас хамгаалах түлхүүр', () => {
    const base = { date: '2026-12-01', amount: 17_000_000, description: '641-EL-A-25/12 тоот орон сууцны гэрээний төлбөр', registration: 'УП90010101', contractId: C1.id };

    it('ижил агуулга → ижил UUID, төлбөрийн схемд тэнцэнэ', () => {
        const id = receiptRequestId(base);
        expect(receiptRequestId({ ...base })).toBe(id);
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(CreatePaymentScheduleSchema.safeParse({ client_request_id: id, due_date: base.date, amount: 1 }).success).toBe(true);
        // Зай, регистрийн бичлэг хамаарахгүй.
        expect(receiptRequestId({ ...base, description: `  ${base.description.replace(/ /g, '   ')} `, registration: 'уп 9001-0101' })).toBe(id);
    });

    it('аль нэг талбар өөр бол өөр түлхүүр', () => {
        const id = receiptRequestId(base);
        for (const change of [{ date: '2026-12-02' }, { amount: 17_000_000.01 }, { description: 'өөр' }, { registration: 'УП90020202' }, { contractId: C2.id }]) {
            expect(receiptRequestId({ ...base, ...change }), JSON.stringify(change)).not.toBe(id);
        }
    });
});

describe('давхардал', () => {
    it('өмнө бүртгэгдсэн ба файлд давтагдсан мөр «Давхардсан»; hash бүртгэлээс үл хамаарна', () => {
        const rows = [row({ row: 1 }), row({ row: 2 }), row({ row: 3, amount: 1_000_000 })];
        const first = planReceiptImport({ rows, contracts: [C1], schedules: [{ contract_id: C1.id, installment_number: 3, client_request_id: null }] });
        expect(first.rows.map(item => [item.status, item.message])).toEqual([['new', null], ['duplicate', 'Файлд ижил мөр давтагдсан'], ['new', null]]);
        expect(first.posts.map(post => [post.row, post.installmentNumber])).toEqual([[1, 4], [3, 5]]);

        // Батласны дараа ижил файл: бүртгэгдсэн түлхүүр хуваарьт байна → юу ч бүртгэхгүй, hash хэвээр (хариу алдагдсан давталт).
        const recorded = first.posts.map(post => ({ contract_id: post.contractId, installment_number: post.installmentNumber, client_request_id: post.requestId }));
        const again = planReceiptImport({ rows, contracts: [C1], schedules: recorded });
        expect(again.rows.map(item => [item.status, item.message])).toEqual([
            ['duplicate', 'Өмнө бүртгэгдсэн'], ['duplicate', 'Өмнө бүртгэгдсэн'], ['duplicate', 'Өмнө бүртгэгдсэн'],
        ]);
        expect(again.posts).toEqual([]);
        expect(again.canonical).toBe(first.canonical);
    });

    it('гэрээ цуцлагдвал hash өөрчлөгдөнө (урьдчилан харснаас өөр зүйл бүртгэхгүй)', () => {
        const rows = [row({ row: 1 })];
        const before = planReceiptImport({ rows, contracts: [C1], schedules: [] });
        const after = planReceiptImport({ rows, contracts: [{ ...C1, contract_status: 'cancelled' }], schedules: [] });
        expect(after.canonical).not.toBe(before.canonical);
    });
});
