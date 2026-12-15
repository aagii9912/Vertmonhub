import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildWorkbookBuffer } from '@/lib/utils/xlsx';
import { commitReceiptImport, deleteCashReport, listCashReports, previewReceiptImport, resolveCashPeriod } from '../ContractReceiptImportService';

vi.mock('@/lib/utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const C1 = '00000000-0000-4000-8000-000000000001';
const C2 = '00000000-0000-4000-8000-000000000002';
type Result = { data: unknown; error: { code?: string; message: string } | null };
const tables: Record<string, Result> = {};
let duplicates: unknown[] = [];
const rpc = vi.fn();
// fetchAllRows / loadCashReportFiles (select → eq → is → order → range), давхардлын шалгалт (select → in → eq → limit).
const db = {
    from: (table: string) => {
        const chain: Record<string, unknown> = {};
        for (const step of ['select', 'eq', 'is', 'order', 'in', 'lte', 'gte']) chain[step] = () => chain;
        chain.range = async () => tables[table] ?? { data: [], error: null };
        chain.limit = async () => ({ data: table === 'cash_receipt_reports' && duplicates.length ? duplicates : [], error: null });
        return chain;
    },
    rpc: (...args: unknown[]) => rpc(...args),
} as unknown as SupabaseClient;
const ctx = { db, shopId: 'shop-1' };

const csv = (name: string, lines: string[]) => {
    const bytes = new TextEncoder().encode(lines.join('\n'));
    return { name, buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
};
const LINES = [
    'Огноо,Харилцагч,Харилцагчийн регистр,Гүйлгээний утга,Төгрөгөөр',
    '2026-12-01,Бат,УП90010101,641-EL-A-25/12 гэрээний төлбөр,17000000',
    '2026-12-04,Дорж,,"урьдчилгаа, тоот 12","3,000,000.00"',
    '2026-12-11,Сүх,,хүүхдийн мөнгө,500000',
    ',,,,20500000',
];
const FILE = csv('2026.12.01-2026.12.14_1.csv', LINES);
const TODAY = '2026-12-15';
const PERIOD_INPUT = { from: '2026-12-01', to: '2026-12-14' };
const options = { assignments: new Map<number, string | null>(), today: TODAY };
const commit = (planHash: string, extra: Partial<Parameters<typeof commitReceiptImport>[2]> = {}) => commitReceiptImport(ctx, FILE, {
    ...options, planHash, requestId: '11111111-1111-4111-8111-111111111111', reviewed: false, actorId: 'user-1', actorName: 'Админ', ...extra,
});

beforeEach(() => {
    rpc.mockReset().mockResolvedValue({ data: { id: 'report-1', replayed: false }, error: null });
    duplicates = [];
    tables.property_contracts = { data: [
        { id: C1, contract_number: '641-EL-A-25/12', unit_label: 'А-25', customer_name: 'Бат', customer_registration: null, contract_status: 'active' },
        { id: C2, contract_number: '700-EL-B-25/1', unit_label: 'Б-12', unit_number: '12', customer_name: 'Дорж Сүрэн', customer_registration: null, contract_status: 'active' },
    ], error: null };
    tables.cash_receipt_reports = { data: [], error: null };
});

describe('ContractReceiptImportService', () => {
    it('урьдчилан харах: хугацаа файлын нэрээс, тулгалт, нийт; юу ч бичихгүй', async () => {
        const preview = await previewReceiptImport(ctx, FILE, options);
        expect(preview.status).toBe(200);
        expect(preview.body).toMatchObject({
            period: { from: '2026-12-01', to: '2026-12-14' }, periodSource: 'file_name', fileTotal: 20_500_000,
            counts: { matched: 2, unmatched: 1, error: 0 }, review: 2, total: 20_500_000, matchedTotal: 20_000_000, unmatchedTotal: 500_000,
            issues: [], replaces: { rows: 0, total: 0, coveredDays: 0, files: [] }, duplicateOf: null,
        });
        expect((preview.body.rows as Array<{ match: string | null }>).map(row => row.match)).toEqual(['number', 'unit', null]);
        expect(rpc).not.toHaveBeenCalled();
    });

    it('батлах: hash зөрвөл 409, шалгаагүй бол 400; эс бөгөөс нэг RPC (гэрээний төлсөн дүнд хүрэхгүй)', async () => {
        const preview = await previewReceiptImport(ctx, FILE, options);
        const planHash = String(preview.body.planHash);
        expect(await commit('stale')).toMatchObject({ status: 409, body: { code: 'stale_preview' } });
        expect(await commit(planHash)).toMatchObject({ status: 400, body: { code: 'review_required' } });
        expect(rpc).not.toHaveBeenCalled();

        const result = await commit(planHash, { reviewed: true });
        expect(result).toMatchObject({ status: 200, body: { ok: true, id: 'report-1', replayed: false, total: 20_500_000, rows: 3, matched: 2, unmatched: 1 } });
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(rpc).toHaveBeenCalledWith('save_cash_receipt_report', expect.objectContaining({
            p_shop_id: 'shop-1', p_request_id: '11111111-1111-4111-8111-111111111111', p_period_from: '2026-12-01', p_period_to: '2026-12-14',
            p_file_name: '2026.12.01-2026.12.14_1.csv', p_content_hash: planHash, p_total: 20_500_000, p_actor: 'user-1', p_actor_name: 'Админ',
        }));
        const rows = rpc.mock.calls[0][1].p_rows as Array<{ row: number; contractId: string | null; match: string | null }>;
        expect(rows.map(row => [row.row, row.contractId, row.match])).toEqual([[2, C1, 'number'], [3, C2, 'unit'], [4, null, null]]);
    });

    it('гараар сонголт hash-д орно (урьдчилан харсантай ижил байх ёстой)', async () => {
        const assignments = new Map<number, string | null>([[4, C1]]);
        const preview = await previewReceiptImport(ctx, FILE, { ...options, assignments });
        expect(preview.body.counts).toEqual({ matched: 3, unmatched: 0, error: 0 });
        expect(await commit(String(preview.body.planHash), { reviewed: true })).toMatchObject({ status: 409 });
        expect(await commit(String(preview.body.planHash), { reviewed: true, assignments })).toMatchObject({ status: 200 });
    });

    it('файлын нийт таарахгүй бол хадгалахгүй', async () => {
        const broken = csv('2026.12.01-2026.12.14.csv', [...LINES.slice(0, -1), ',,,,99']);
        const preview = await previewReceiptImport(ctx, broken, options);
        expect((preview.body.issues as Array<{ code: string }>).map(issue => issue.code)).toEqual(['total_mismatch']);
        const result = await commitReceiptImport(ctx, broken, { ...options, planHash: String(preview.body.planHash), requestId: 'r', reviewed: true, actorId: 'u', actorName: null });
        expect(result).toMatchObject({ status: 400, body: { code: 'issues' } });
        expect(rpc).not.toHaveBeenCalled();
    });

    it('өмнөх файл: РД-ийн холболтыг санаж, давхцах хугацааг орлоно; ижил файл давхар хадгалахгүй', async () => {
        tables.cash_receipt_reports = { data: [{
            id: 'old', sequence: 1, period_from: '2026-12-01', period_to: '2026-12-07', file_name: 'өмнөх.xlsx', created_at: '2026-12-08T00:00:00Z',
            created_by_name: null, row_count: 1, total_amount: 1_000_000,
            rows: [{ row: 2, date: '2026-12-03', customer: 'Сүх', registration: 'АБ12345678', description: 'төлбөр', amount: 1_000_000, contractId: C2, match: 'manual' }],
        }], error: null };
        const remembered = csv('2026.12.01-2026.12.14.csv', [LINES[0], '2026-12-02,Сүх,АБ12345678,төлбөр,250000']);
        const preview = await previewReceiptImport(ctx, remembered, options);
        expect((preview.body.rows as Array<{ match: string; contractId: string }>)[0]).toMatchObject({ match: 'remembered', contractId: C2 });
        expect(preview.body.replaces).toEqual({ rows: 1, total: 1_000_000, coveredDays: 7, files: [{ periodFrom: '2026-12-01', periodTo: '2026-12-07', fileName: 'өмнөх.xlsx' }] });

        // Ижил хугацаа, ижил агуулга аль хэдийн орсон: RPC дуудахгүй.
        tables.cash_receipt_reports = { data: [{ ...(tables.cash_receipt_reports.data as object[])[0], period_to: '2026-12-14' }], error: null };
        duplicates = [{ id: 'old', created_at: '2026-12-08T00:00:00Z' }];
        const again = await previewReceiptImport(ctx, remembered, options);
        expect(again.body.duplicateOf).toEqual({ id: 'old', createdAt: '2026-12-08T00:00:00Z' });
        const result = await commitReceiptImport(ctx, remembered, { ...options, planHash: String(again.body.planHash), requestId: 'r', reviewed: true, actorId: 'u', actorName: null });
        expect(result).toMatchObject({ status: 200, body: { ok: true, duplicate: true, id: 'old' } });
        expect(rpc).not.toHaveBeenCalled();
    });

    it('хугацаа: хэрэглэгчийн засвар, мөрийн огноо (шалгах), ирээдүй ба хэт урт хугацааг хориглоно', async () => {
        const unnamed = csv('kass.csv', LINES);
        expect((await previewReceiptImport(ctx, unnamed, options)).body).toMatchObject({ periodSource: 'rows', period: { from: '2026-12-01', to: '2026-12-11' } });
        expect((await previewReceiptImport(ctx, unnamed, { ...options, period: { from: '2026-12-01', to: '2026-12-14' } })).body)
            .toMatchObject({ periodSource: 'input', period: { from: '2026-12-01', to: '2026-12-14' } });
        expect(await previewReceiptImport(ctx, unnamed, { ...options, period: { from: '2026-12-01', to: '2026-12-16' } }))
            .toMatchObject({ status: 400, body: { code: 'invalid_period' } });
        expect(await previewReceiptImport(ctx, unnamed, { ...options, period: { from: '2025-01-01', to: '2026-12-14' } }))
            .toMatchObject({ status: 400, body: { code: 'invalid_period' } });
        const week = { from: '2026-12-01', to: '2026-12-07' };
        const parse = { found: true, sheetName: 's', otherSheets: [], rows: [], skipped: [], titlePeriod: week, titlePeriods: [week], fileTotal: null, fileTotals: [] };
        expect(resolveCashPeriod({ fileName: 'a.xlsx', parse })).toEqual({ period: week, source: 'title' });
        expect(resolveCashPeriod({ fileName: 'a.xlsx', parse: { ...parse, titlePeriod: null, titlePeriods: [] } })).toEqual({ period: null, source: null });
        // Нэгтгэсэн файл: хэсгүүдийн гарчиг завсаргүй бол нэгдэл (файлын нэр эхний хэсгийнх үлдсэн ч), завсартай бол хугацаа тогтоохгүй.
        const merged = { ...parse, titlePeriods: [week, { from: '2026-12-08', to: '2026-12-14' }] };
        expect(resolveCashPeriod({ fileName: '2026.12.01-2026.12.07_1.xlsx', parse: merged }))
            .toEqual({ period: { from: '2026-12-01', to: '2026-12-14' }, source: 'titles' });
        expect(resolveCashPeriod({ fileName: 'a.xlsx', parse: { ...parse, titlePeriods: [week, { from: '2026-12-15', to: '2026-12-21' }] } }))
            .toEqual({ period: null, source: null, gap: { from: '2026-12-08', to: '2026-12-14' } });
        expect(resolveCashPeriod({ fileName: 'a.xlsx', period: PERIOD_INPUT, parse: { ...parse, titlePeriods: [week, { from: '2026-12-15', to: '2026-12-21' }] } }))
            .toEqual({ period: PERIOD_INPUT, source: 'input' });
    });

    it('нэгтгэсэн файл: хоёр долоо хоногийн тайланг нэг хуудсанд — хугацаа гарчгуудаас, хэсгийн нийтүүдийн нийлбэр, давхар мөр шалгана', async () => {
        const merged = csv('negtgesen.csv', [
            'Касс харилцахын тайлан 2026.12.01-2026.12.07,,,,',
            'Огноо,Харилцагч,Харилцагчийн регистр,Гүйлгээний утга,Төгрөгөөр',
            '2026-12-01,Бат,УП90010101,641-EL-A-25/12 гэрээний төлбөр,17000000',
            ',,,,17000000',
            'Касс харилцахын тайлан 2026.12.08-2026.12.14,,,,',
            'Огноо,Харилцагч,Харилцагчийн регистр,Гүйлгээний утга,Төгрөгөөр',
            '2026-12-09,Дорж,,"урьдчилгаа, тоот 12",3000000',
            '2026-12-09,Дорж,,"урьдчилгаа, тоот 12",3000000',
            ',,,,6000000',
        ]);
        const preview = await previewReceiptImport(ctx, merged, options);
        expect(preview.status).toBe(200);
        expect(preview.body).toMatchObject({
            period: { from: '2026-12-01', to: '2026-12-14' }, periodSource: 'titles', issues: [], total: 23_000_000, duplicates: 1,
        });
        expect((preview.body.skipped as Array<{ reason: string }>).map(item => item.reason)).toEqual([
            'Нийт дүнгийн мөр', 'Гарчгийн мөр (2026-12-08 – 2026-12-14)', 'Давтагдсан толгой мөр (нэгтгэсэн файл)', 'Нийт дүнгийн мөр',
        ]);
        const rows = preview.body.rows as Array<{ row: number; duplicateOf: number | null; warning: string | null }>;
        expect(rows.map(row => [row.row, row.duplicateOf])).toEqual([[3, null], [7, null], [8, 7]]);
        expect(rows[2].warning).toBe('7-р мөртэй яг ижил — давхар хуулсан бол файлаас хасна уу');
        // Давхар мөр шалгах мөр: тэмдэглээгүй бол хадгалахгүй.
        const planHash = String(preview.body.planHash);
        const save = (reviewed: boolean) => commitReceiptImport(ctx, merged, { ...options, planHash, requestId: 'r', reviewed, actorId: 'u', actorName: null });
        expect(await save(false)).toMatchObject({ status: 400, body: { code: 'review_required' } });
        expect(await save(true)).toMatchObject({ status: 200, body: { ok: true, total: 23_000_000, rows: 3 } });
    });

    it('кассын тайлантай хоёр хуудас, завсартай нэгтгэсэн файлыг хүлээж авахгүй', async () => {
        const sheet = (date: string) => [['Огноо', 'Харилцагч', 'Харилцагчийн регистр', 'Гүйлгээний утга', 'Төгрөгөөр'], [date, 'Бат', '', 'төлбөр', 1000]];
        const buffer = await buildWorkbookBuffer([{ name: '1-р долоо хоног', aoa: sheet('2026-12-02') }, { name: '2-р долоо хоног', aoa: sheet('2026-12-09') }]);
        const bytes = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
        const result = await previewReceiptImport(ctx, { name: 'kass.xlsx', buffer: bytes }, options);
        expect(result).toMatchObject({ status: 400, body: { code: 'several_sheets' } });
        expect(String(result.body.error)).toContain('«1-р долоо хоног», «2-р долоо хоног»');

        const gapped = csv('kass.csv', [
            'Касс 2026.12.01-2026.12.07,,,,',
            'Огноо,Харилцагч,Харилцагчийн регистр,Гүйлгээний утга,Төгрөгөөр',
            '2026-12-02,Бат,,төлбөр,1000',
            'Касс 2026.12.15-2026.12.15,,,,',
            '2026-12-15,Бат,,төлбөр,1000',
        ]);
        expect(await previewReceiptImport(ctx, gapped, options))
            .toMatchObject({ status: 400, body: { code: 'period_gap', gap: { from: '2026-12-08', to: '2026-12-14' } } });
    });

    it('.xls, танигдахгүй файл, хүснэгт суугаагүй', async () => {
        expect(await previewReceiptImport(ctx, { ...FILE, name: 'kass.xls' }, options)).toMatchObject({ status: 400 });
        expect(await previewReceiptImport(ctx, csv('a.csv', ['Тоот,Дүн', '1,2']), options)).toMatchObject({ status: 400 });
        tables.cash_receipt_reports = { data: null, error: { code: '42P01', message: 'relation "cash_receipt_reports" does not exist' } };
        expect(await previewReceiptImport(ctx, FILE, options)).toMatchObject({ status: 503, body: { code: 'not_installed' } });
        expect(await listCashReports(ctx)).toEqual({ status: 200, body: { installed: false, files: [] } });
    });

    it('RPC-ийн шалгалт (22023) 400; буцаах', async () => {
        const preview = await previewReceiptImport(ctx, FILE, options);
        rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'invalid' } });
        expect(await commit(String(preview.body.planHash), { reviewed: true })).toMatchObject({ status: 400, body: { code: 'invalid' } });

        rpc.mockResolvedValueOnce({ data: { ok: false, code: 'not_found' }, error: null });
        expect(await deleteCashReport(ctx, 'missing', 'user-1')).toMatchObject({ status: 404 });
        rpc.mockResolvedValueOnce({ data: { ok: true }, error: null });
        expect(await deleteCashReport(ctx, 'report-1', 'user-1')).toEqual({ status: 200, body: { ok: true } });
        expect(rpc).toHaveBeenLastCalledWith('delete_cash_receipt_report', { p_shop_id: 'shop-1', p_id: 'report-1', p_actor: 'user-1' });
    });
});
