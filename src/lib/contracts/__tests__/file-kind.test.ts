import { describe, expect, it } from 'vitest';
import { buildWorkbookBuffer, readWorkbookSheets } from '@/lib/utils/xlsx';
import { CONTRACT_LIST_COLUMNS, CONTRACT_LIST_EXPORT_SHEET, contractListExportName, contractListRow, isOwnContractExport } from '../list-format';
import {
    parseContractList, planContractListImport,
    type ContractListContract, type ContractListPlanInput, type ContractListUnit,
} from '../list-import';
import { isSaleExportSheet, missingSaleColumns, saleHolder } from '../sale-export';

// Файлын эхийг таних (2026-12-22): Hub-ийн өөрийн экспорт ба ERP-ийн property.sale. Нэр, регистр зохиомол.
const UNITS: ContractListUnit[] = [
    { code: 'Б1-35', category: 'residential', block: 'Б1', floor: '08', model: 'E7', unit_number: '0', legacy_unit_number: '35', status: 'available', sale_area: 89.32 },
    { code: 'Б1-15 (01)', category: 'industry', block: 'Б1', floor: '01', model: 'H-1', unit_number: '15', legacy_unit_number: '15', status: 'available' },
    { code: 'Б1-15 (B1)', category: 'industry', block: 'Б1', floor: 'B1', model: 'H-1', unit_number: '15', legacy_unit_number: '15', status: 'available' },
    { code: 'Б1-42 (01)', category: 'parking', block: 'Б1', floor: '01', model: 'A-1', unit_number: '42', legacy_unit_number: '42', status: 'available' },
];
const contract = (overrides: Partial<ContractListContract> = {}): ContractListContract => ({
    id: '40000000-0000-4000-8000-000000000001', product_type: 'residential', unit_label: 'Б1-35', block_name: 'Б1', unit_number: null, legacy_unit_number: '35',
    contract_status: 'active', order_date: '2026-12-13', contract_date: '2026-12-13', total_price: 562716000, price_per_sqm: 6300000, contracted_area: 89.32,
    prepayment_condition: '30%', prepayment_due: 168814800, payment_condition: 'Тусгай', overdue_amount: 5000000, overdue_as_of: '2026-12-15',
    customer_name: 'Тэмүүлэн.Болд', customer_first_name: 'Тэмүүлэн', customer_last_name: 'Болд', contract_number: 'EL-A-1', sales_manager: 'Менежер', paid_amount: null,
    ...overrides,
});
const plan = (input: Partial<ContractListPlanInput>) => planContractListImport({
    rows: [], units: UNITS, contracts: [], transferredIds: new Set(), paymentContractIds: new Set(), latestImportDate: '2026-12-15',
    reportDate: '2026-12-22', fileName: 'x.xlsx', today: '2026-12-22', ...input,
});

describe('Hub-ийн өөрийн экспорт', () => {
    const FILE = contractListExportName('Elysium_Residence', '2026-12-22');
    const exported = async (rows: Record<string, unknown>[], name = CONTRACT_LIST_EXPORT_SHEET, columns: readonly string[] = CONTRACT_LIST_COLUMNS) =>
        readWorkbookSheets(await buildWorkbookBuffer([{ name, columns, rows }]));
    const row = (overrides: Partial<ContractListContract> = {}) => contractListRow({ ...contract(overrides), floor: '08', model: 'E7' });

    it('is recognised by its sheet name or file name together with exactly the 16 columns in order', () => {
        const columns = [...CONTRACT_LIST_COLUMNS];
        expect(isOwnContractExport({ name: 'Гэрээ', columns }, 'нэр сольсон.xlsx')).toBe(true);
        // CSV болгож хадгалсан, хөтөч «(1)» залгасан.
        expect(isOwnContractExport({ name: 'Sheet1', columns: [...columns, '__EMPTY'] }, 'Elysium_Residence_гэрээ_2026-12-22 (1).csv')).toBe(true);
        // ERP-ийн HUB файл: ижил 16 багана, sheet «Sheet1».
        expect(isOwnContractExport({ name: 'Sheet1', columns }, 'HUB data 10.16-11.11.xlsx')).toBe(false);
        expect(isOwnContractExport({ name: 'Гэрээ', columns: [...columns, 'Гэрээний дугаар'] }, FILE)).toBe(false);
        expect(isOwnContractExport({ name: 'Гэрээ', columns: [columns[1], columns[0], ...columns.slice(2)] }, FILE)).toBe(false);
    });

    it('changes nothing at any file date: an old overdue amount is not presented as today\'s', async () => {
        const parsed = parseContractList(await exported([row()]), { reportDate: '2026-12-22', fileName: FILE });
        expect(parsed).toMatchObject({ kind: 'hub_export', found: true, errors: [] });
        const own = plan({ rows: parsed.rows, contracts: [contract()], fileKind: parsed.kind });
        expect(own.ops).toEqual([]);
        expect(own.counts).toMatchObject({ unchanged: 1, update: 0, insert: 0 });
        // ERP-ийн файл ижил дүнтэй бол хоцролт тэр өдрийн байдлаар баталгаажна — хуучин дүрэм хэвээр.
        const erp = plan({ rows: parsed.rows, contracts: [contract()], fileKind: 'hub' });
        expect(erp.ops).toMatchObject([{ op: 'update', set: { overdue_as_of: '2026-12-22' } }]);
    });

    it('still imports a hand-edited export: only the edited contract changes', async () => {
        const other = contract({ id: '40000000-0000-4000-8000-000000000002', product_type: 'parking', unit_label: 'Б1-42 (01)', legacy_unit_number: '42', unit_number: '42',
            total_price: 67400000, price_per_sqm: null, contracted_area: 12.5, prepayment_due: 67400000, contract_number: 'EL-P-1' });
        const rows = [{ ...row(), 'Нийт дүн': 560000000, 'Төлбөр хоцролт': 7000000 }, contractListRow({ ...other, floor: '01', model: 'A-1' })];
        const parsed = parseContractList(await exported(rows), { reportDate: '2026-12-22', fileName: FILE });
        const result = plan({ rows: parsed.rows, contracts: [contract(), other], fileKind: parsed.kind });
        expect(result.ops).toHaveLength(1);
        expect(result.ops[0]).toMatchObject({ op: 'update', label: 'Б1-35', review: true, set: { total_price: 560000000, overdue_amount: 7000000, overdue_as_of: '2026-12-22' } });
        expect(result.counts.unchanged).toBe(1);
    });
});

describe('ERP property.sale экспорт', () => {
    const COLUMNS = ['Борлуулалтын менежер', 'Бүтээгдэхүүн', 'Гэрээлсэн талбай', 'Гэрээний дугаар', 'Давхар', 'Загвар', 'Захиалга өгсөн огноо', 'Захиалгын нөхцөл',
        'М.кв үнэ', 'Нийт дүн', 'Нийт төлсөн дүн', 'Нийт үлдэгдэл', 'Төлбөр хоцролт', 'Төлөв', 'Урьдчилгааны дүн', 'Урьдчилгааны нөхцөл', 'Шинэ тоот', 'Үндсэн захиалагч'];
    const saleRow = (cells: Record<string, unknown> = {}) => ({
        'Борлуулалтын менежер': 'Менежер.Нэг', 'Бүтээгдэхүүн': 'Б1-35, E7, Орон сууц, ТЕСТ-ТӨСӨЛ', 'Гэрээлсэн талбай': 89.32, 'Гэрээний дугаар': 'EL-A-1', 'Давхар': '8',
        'Загвар': 'E7', 'Захиалга өгсөн огноо': new Date(2026, 11, 13), 'Захиалгын нөхцөл': 'Тусгай', 'М.кв үнэ': 6300000, 'Нийт дүн': 562716000, 'Нийт төлсөн дүн': 0,
        'Нийт үлдэгдэл': 562716000, 'Төлбөр хоцролт': 0, 'Төлөв': 'Гэрээ үүссэн', 'Урьдчилгааны дүн': 168814800, 'Урьдчилгааны нөхцөл': '30%', 'Шинэ тоот': 0,
        'Үндсэн захиалагч': 'Тэмүүлэн.Болд ТТ00000000', ...cells,
    });
    const storage = { 'Бүтээгдэхүүн': 'Б1-15, H-1, Агуулах, ТЕСТ-ТӨСӨЛ', 'Загвар': 'H-1', 'Давхар': '1', 'Гэрээлсэн талбай': 4.41, 'М.кв үнэ': 2857142.857142857, 'Нийт дүн': 12600000,
        'Урьдчилгааны дүн': 3780000, 'Гэрээний дугаар': 'EL-P-26/27', 'Шинэ тоот': 15, 'Захиалга өгсөн огноо': new Date(2026, 11, 10) };
    const parking = { 'Бүтээгдэхүүн': 'Б1-42, A-1, Зогсоол, ТЕСТ-ТӨСӨЛ', 'Загвар': 'A-1', 'Давхар': '1', 'Гэрээлсэн талбай': 12.5, 'М.кв үнэ': 67400000, 'Нийт дүн': 67400000,
        'Урьдчилгааны дүн': 67400000, 'Урьдчилгааны нөхцөл': '100%', 'Гэрээний дугаар': 'EL-P-26/28', 'Шинэ тоот': 42, 'Захиалга өгсөн огноо': new Date(2026, 11, 10) };
    const parse = async (rows: Record<string, unknown>[], columns = COLUMNS) =>
        parseContractList(await readWorkbookSheets(await buildWorkbookBuffer([{ name: 'Sheet1', columns, rows }])), { reportDate: '2026-12-15', fileName: 'property.sale (18).xlsx' });

    it('reads the 18 columns into the same rows as a HUB file and never carries the registration number', async () => {
        const parsed = await parse([saleRow(), saleRow(storage), saleRow(parking)]);
        expect(parsed).toMatchObject({ kind: 'erp_sale', found: true, sheetName: 'Sheet1', errors: [], skipped: [], missingColumns: [],
            extraColumns: ['Гэрээний дугаар', 'Борлуулалтын менежер', 'Нийт төлсөн дүн'], ignoredColumns: ['Нийт үлдэгдэл', 'Шинэ тоот'] });
        expect(parsed.rows[0]).toEqual({
            row: 2, productType: 'residential', block: 'Б1', unitNumber: '35', floor: '08', model: 'E7', area: 89.32, prepaymentCondition: '30%', pricePerSqm: 6300000,
            total: 562716000, prepaymentDue: 168814800, overdue: 0, orderDate: '2026-12-13', status: 'active', firstName: 'Тэмүүлэн', lastName: 'Болд',
            paymentCondition: 'Тусгай', contractNumber: 'EL-A-1', salesManager: 'Менежер.Нэг', paidTotal: 0, barterTotal: null,
        });
        expect(JSON.stringify(parsed)).not.toContain('00000000');
        const result = plan({ rows: parsed.rows, reportDate: '2026-12-15', fileKind: parsed.kind });
        expect(result.errors).toEqual([]);
        expect(result.blocking).toEqual([]);
        expect(result.inserts.map(item => item.label).sort()).toEqual(['Агуулах Б1-15 (01)', 'Б1-35', 'Зогсоол Б1-42 (01)']);
        expect(JSON.stringify(result.ops)).not.toMatch(/paid_amount|balance|00000000/);
    });

    describe('one ERP contract number on two units', () => {
        const NUMBER = 'EL-P-26/27';
        const file = async (parkingCells: Record<string, unknown> = {}, storageCells: Record<string, unknown> = {}) => {
            const parsed = await parse([saleRow({ ...storage, ...storageCells }), saleRow({ ...parking, 'Гэрээний дугаар': NUMBER, ...parkingCells })]);
            return { parsed, result: plan({ rows: parsed.rows, reportDate: '2026-12-15', fileKind: parsed.kind, buyers: parsed.buyers }) };
        };

        it('imports both units of the same buyer under the number', async () => {
            const { result } = await file();
            expect(result.blocking).toEqual([]);
            expect(result.ops.map(op => [op.label, op.op === 'insert' && op.fields.contract_number])).toEqual([['Агуулах Б1-15 (01)', NUMBER], ['Зогсоол Б1-42 (01)', NUMBER]]);
            // Бичлэгийн зөрүү (жижиг үсэг, зай) нэг регистр хэвээр.
            expect((await file({ 'Үндсэн захиалагч': 'Тэмүүлэн.Болдд тт 00000000' })).result.blocking).toEqual([]);
        });

        it('blocks a different buyer, a namesake with another registration included', async () => {
            const other = (await file({ 'Үндсэн захиалагч': 'Сараа.Дорж ТТ11111111' })).result;
            expect(other.blocking).toMatchObject([{ code: 'duplicate_contract_number', label: 'Зогсоол Б1-42 (01)', row: 3 }]);
            expect(other.blocking[0].message).toContain(`«${NUMBER}» өөр захиалагчийнх (мөр 2, Агуулах Б1-15 (01))`);
            const namesake = (await file({ 'Үндсэн захиалагч': 'Тэмүүлэн.Болд ТТ11111111' })).result;
            expect(namesake.blocking[0].message).toContain('ижил нэртэй ч өөр регистртэй');
            // Регистргүй мөрийг нэрээр.
            expect((await file({ 'Үндсэн захиалагч': 'Тэмүүлэн.Болд' })).result.blocking).toEqual([]);
            // Дугаарыг хоосолсон файл хэвээр орно.
            expect((await file({ 'Үндсэн захиалагч': 'Сараа.Дорж ТТ11111111', 'Гэрээний дугаар': '' })).result).toMatchObject({ blocking: [], counts: { insert: 2 } });
        });

        it('keeps the registration out of everything but the comparison', async () => {
            const { parsed, result } = await file({ 'Үндсэн захиалагч': 'Тэмүүлэн.Болд ТТ11111111' });
            expect([...parsed.buyers!]).toEqual([[2, 1], [3, 2]]);
            for (const value of [parsed.rows, parsed.errors, result, result.canonical]) expect(JSON.stringify(value)).not.toMatch(/ТТ|0{8}|1{8}/);
            // Захиалагчийн дэс дугаар хадгалах мөр, хураангуй, hash-д орохгүй.
            expect(JSON.stringify([result.rows, result.summary])).not.toContain('buyer');
            expect(result.canonical).not.toContain('buyer');
        });
    });

    it('explains which columns an older property.sale export lacks instead of guessing them', async () => {
        const columns = COLUMNS.filter(column => !['Захиалга өгсөн огноо', 'Давхар'].includes(column));
        expect(isSaleExportSheet(columns)).toBe(true);
        expect(missingSaleColumns(columns)).toEqual(['Давхар', 'Захиалга өгсөн огноо']);
        const parsed = await parse([{ ...saleRow(), 'Гэрээний огноо': '2026-12-13' }], [...columns, 'Гэрээний огноо']);
        expect(parsed).toMatchObject({ kind: 'erp_sale', found: false, rows: [] });
        expect(parsed.errors).toEqual(['ERP-ийн гэрээний экспорт (property.sale) танигдлаа, гэхдээ шаардлагатай багана дутуу: Давхар, Захиалга өгсөн огноо. ERP-ээс эдгээр баганыг нэмж сонгоод дахин татна уу']);
    });

    it('applies the HUB row rules: bad product, unknown status, skipped rows with file row numbers', async () => {
        const parsed = await parse([
            saleRow({ 'Бүтээгдэхүүн': 'Тодорхойгүй байр' }), saleRow({ 'Төлөв': 'НӨАТ олгосон' }), saleRow({ 'Төлөв': 'Тоот шилжсэн' }), { 'Нийт дүн': 900000000 },
        ]);
        expect(parsed.errors).toEqual([
            'Мөр 2: «Бүтээгдэхүүн» танигдсангүй («Тодорхойгүй байр») — «Б1-35, E7, Орон сууц» шиг блок-тоот, загвар, төрөлтэй байх ёстой',
            'Мөр 3: «НӨАТ олгосон» төлөв танигдсангүй (Гэрээ үүссэн / Гэрээ хаасан / Цуцлагдсан)',
        ]);
        expect(parsed.skipped.map(item => item.row)).toEqual([4, 5]);
    });

    it('splits only an exact «Нэр.Овог» and drops every form of registration number', () => {
        expect(saleHolder('Тэмүүлэн.Болд ТТ00000000')).toEqual({ first: 'Тэмүүлэн', last: 'Болд' });
        expect(saleHolder('Ану.Бат-Эрдэнэ ТТ 00000000')).toEqual({ first: 'Ану', last: 'Бат-Эрдэнэ' });
        expect(saleHolder('Тест Групп ХХК 0000000')).toEqual({ first: 'Тест Групп ХХК', last: null });
        expect(saleHolder('Тест.Нэр т00000000')).toEqual({ first: 'Тест', last: 'Нэр' });
        expect(saleHolder('Тест ХХК 0000000-1')).toEqual({ first: 'Тест ХХК', last: null });
        expect(saleHolder('А.Тест.Б ТТ00000000')).toEqual({ first: 'А.Тест.Б', last: null });
        expect(saleHolder('')).toEqual({ first: null, last: null });
        expect(saleHolder(88112233)).toEqual({ first: null, last: null });
    });
});
