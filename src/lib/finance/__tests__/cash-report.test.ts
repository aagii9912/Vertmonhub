import { afterEach, describe, expect, it } from 'vitest';
import { cashRangeText, cashReportBasis, cashReportValue, effectiveCashReport, type CashReportFile, type CashReportRow } from '../cash-report';

const line = (date: string, amount: number, extra: Partial<CashReportRow> = {}): CashReportRow => ({
    row: 2, date, customer: null, registration: null, description: null, amount, contractId: null, match: null, ...extra,
});
const file = (sequence: number, periodFrom: string, periodTo: string, rows: CashReportRow[]): CashReportFile => ({
    id: `f${sequence}`, sequence, periodFrom, periodTo, fileName: `${periodFrom}-${periodTo}.xlsx`, createdAt: '2026-12-15T00:00:00Z',
    createdByName: null, rowCount: rows.length, total: rows.reduce((sum, row) => sum + row.amount, 0), rows,
});

// Мягмар бүрийн файл: 12.01–12.14 (энэ долоо хоногийнх), дараа нь давхцсан 12.08–12.21.
const FIRST = file(1, '2026-12-01', '2026-12-14', [line('2026-12-01', 17_000_000), line('2026-12-04', 160_000_000), line('2026-12-11', 5_513_000)]);
const SECOND = file(2, '2026-12-08', '2026-12-21', [line('2026-12-11', 5_000_000), line('2026-12-20', 1_000_000)]);

describe('effectiveCashReport', () => {
    it('бүрэн хамарсан хугацаа — яг дүн', () => {
        const report = effectiveCashReport([FIRST], { from: '2026-12-01', to: '2026-12-14' }, '2026-12-15');
        expect(report).toMatchObject({ through: '2026-12-14', coveredDays: 14, uncoveredDays: 0, coveredFrom: '2026-12-01', coveredTo: '2026-12-14', gaps: [] });
        expect(cashReportValue(report)).toEqual({ value: 182_513_000, lowerBound: false });
        expect(cashReportBasis(report)).toBe('Касс, харилцахын тайлан (ERP) 2026.12.01–2026.12.14.');
    });

    it('давхцсан файлыг нэмэхгүй: өдөр бүрийг сүүлд оруулсан файл хамарна', () => {
        const report = effectiveCashReport([FIRST, SECOND], { from: '2026-12-01', to: '2026-12-21' }, '2026-12-22');
        // 12.01–12.07 эхний файлаас (17M + 160M), 12.08–12.21 хоёр дахь файлаас (5M + 1M); эхний файлын 12.11 орохгүй.
        expect(report.rows.map(row => [row.date, row.amount, row.fileId])).toEqual([
            ['2026-12-01', 17_000_000, 'f1'], ['2026-12-04', 160_000_000, 'f1'], ['2026-12-11', 5_000_000, 'f2'], ['2026-12-20', 1_000_000, 'f2'],
        ]);
        expect(cashReportValue(report)).toEqual({ value: 183_000_000, lowerBound: false });
        expect(report.files.map(item => item.id)).toEqual(['f2', 'f1']);
        // Дараалал оруулсан дарааллаар (sequence), массивын дарааллаар биш.
        expect(effectiveCashReport([SECOND, FIRST], { from: '2026-12-01', to: '2026-12-21' }, '2026-12-22').rows).toEqual(report.rows);
    });

    it('хамраагүй өдөр — доод хязгаар, хэсгүүдийг нэрлэнэ; Мягмар гарсан файл Мягмарыг хамрахгүй', () => {
        // Хурлын тайлант хугацаа 12.09–12.15, файл 12.14 хүртэл: 12.15 хамраагүй.
        const report = effectiveCashReport([FIRST], { from: '2026-12-09', to: '2026-12-15' }, '2026-12-15');
        expect(report).toMatchObject({ coveredDays: 6, uncoveredDays: 1, gaps: [{ from: '2026-12-15', to: '2026-12-15' }] });
        expect(cashReportValue(report)).toEqual({ value: 5_513_000, lowerBound: true });
        expect(cashReportBasis(report)).toBe('Касс, харилцахын тайлан (ERP) 2026.12.09–2026.12.14; хамраагүй өдөр 2026.12.15 — дүн доод хязгаар.');
    });

    it('ирээдүйн өдөр хамраагүйд тооцохгүй; бүхэлдээ ирээдүй бол through = null', () => {
        const month = effectiveCashReport([FIRST], { from: '2026-12-01', to: '2026-12-31' }, '2026-12-14');
        expect(month).toMatchObject({ through: '2026-12-14', coveredDays: 14, uncoveredDays: 0 });
        expect(cashReportValue(month).lowerBound).toBe(false);
        const future = effectiveCashReport([FIRST], { from: '2027-01-01', to: '2027-01-31' }, '2026-12-15');
        expect(future.through).toBeNull();
        expect(cashReportValue(future)).toEqual({ value: null, lowerBound: false });
        expect(cashReportBasis(future)).toBe('Касс, харилцахын тайлан: хугацаа ирээгүй.');
    });

    it('огт хамраагүй бол «—» (0₮ биш); хамраагүй өдөртэй 0 бол «—»; бүрэн хамарсан 0 бол 0₮', () => {
        const none = effectiveCashReport([FIRST], { from: '2026-11-01', to: '2026-11-30' }, '2026-12-15');
        expect(cashReportValue(none)).toEqual({ value: null, lowerBound: true });
        expect(cashReportBasis(none)).toBe('Касс, харилцахын тайлан 2026.11.01–2026.11.30-ийг хамарсан файл ороогүй — мөнгөн урсгал тодорхойгүй.');
        const partialZero = effectiveCashReport([FIRST], { from: '2026-12-12', to: '2026-12-15' }, '2026-12-15');
        expect(cashReportValue(partialZero)).toEqual({ value: null, lowerBound: true });
        const fullZero = effectiveCashReport([FIRST], { from: '2026-12-12', to: '2026-12-14' }, '2026-12-15');
        expect(cashReportValue(fullZero)).toEqual({ value: 0, lowerBound: false });
    });

    it('мөрийн дэд олонлогийг (блок, менежер) ижил хамралтын дүрмээр, центээр нийлбэрлэнэ', () => {
        const cents = file(3, '2026-12-01', '2026-12-02', [line('2026-12-01', 0.1, { contractId: 'a' }), line('2026-12-02', 0.2, { contractId: 'a' }), line('2026-12-02', 7)]);
        const report = effectiveCashReport([cents], { from: '2026-12-01', to: '2026-12-02' }, '2026-12-15');
        expect(cashReportValue(report, report.rows.filter(row => row.contractId === 'a'))).toEqual({ value: 0.3, lowerBound: false });
    });

    it('хамраагүй хэсгүүд (сарын заагаар) ба текст', () => {
        const report = effectiveCashReport([file(4, '2026-11-29', '2026-11-30', []), file(5, '2026-12-03', '2026-12-03', [])],
            { from: '2026-11-27', to: '2026-12-05' }, '2026-12-15');
        expect(report.gaps).toEqual([{ from: '2026-11-27', to: '2026-11-28' }, { from: '2026-12-01', to: '2026-12-02' }, { from: '2026-12-04', to: '2026-12-05' }]);
        expect(cashRangeText({ from: '2026-12-15', to: '2026-12-15' })).toBe('2026.12.15');
    });
});

describe('effectiveCashReport — серверийн UTC цагийн бүс', () => {
    const original = process.env.TZ;
    afterEach(() => { process.env.TZ = original; });

    it('өдрийн тоолол цагийн бүсээс хамаарахгүй (Vercel UTC-д ажиллана)', () => {
        process.env.TZ = 'UTC';
        const utc = effectiveCashReport([FIRST, SECOND], { from: '2026-11-30', to: '2026-12-31' }, '2026-12-22');
        process.env.TZ = 'Asia/Ulaanbaatar';
        const ub = effectiveCashReport([FIRST, SECOND], { from: '2026-11-30', to: '2026-12-31' }, '2026-12-22');
        expect(utc).toEqual(ub);
        expect(utc).toMatchObject({ coveredDays: 21, uncoveredDays: 2, through: '2026-12-22', gaps: [{ from: '2026-11-30', to: '2026-11-30' }, { from: '2026-12-22', to: '2026-12-22' }] });
    });
});
