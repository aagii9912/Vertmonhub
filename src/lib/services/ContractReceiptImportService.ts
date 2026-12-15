/**
 * «Орлого импорт» — сервер тал: ERP-ийн «Касс, харилцахын тайлан» → мөнгөн урсгалын эх (`cash_receipt_reports`).
 * Route-ийн хаалтын (гэрээний бичих эрх + санхүүгийн эрх + хязгааргүй хэрэглэгч + `getUserShop`) дараа дуудагдана.
 * Дүрэм: `lib/contracts/receipts-import.ts` (задлах, хугацаа, тулгалт), `lib/finance/cash-report.ts` (хамралт).
 *
 * Урьдчилан харах: файл задлах → хугацаа (хэрэглэгчийн засвар ?? файлын нэр ?? гарчиг ?? мөрийн огноо) → төслийн гэрээ,
 * өмнөх файлууд (РД-ийн холболт, давхцал) → төлөвлөгөө; юу ч бичихгүй. hash = sha256(хугацаа + хадгалах мөрүүд).
 * Батлах: дахин тооцоолж hash зөрвөл 409 `stale_preview`; асуудал (алдаатай мөр, хугацаанаас гадуур, нийт таарахгүй) байвал
 * 400; шалгах мөр байхад «шалгасан» тэмдэггүй бол 400; ижил агуулга, хугацаатай файл аль хэдийн орсон бол давхар
 * хадгалахгүй; эс бөгөөс `save_cash_receipt_report` RPC (файл + аудит нэг гүйлгээнд, request ID-гаар давталт аюулгүй).
 * Гэрээний төлсөн дүн, санхүүгийн дэвтэрт юу ч бичихгүй (эзэмшигчийн шийдвэр 2026-12-15).
 */
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readWorkbookGrids, XlsxUnsupportedFormatError } from '@/lib/utils/xlsx';
import { ERP_LIMITS } from '@/lib/erp/import';
import { fetchAllRows } from '@/lib/utils/pagination';
import { ubDateStr } from '@/lib/utils/date';
import {
    CASH_PERIOD_MAX_DAYS, RECEIPT_CONTRACT_FIELDS, chainPeriods, parseReceiptFile, periodFromText, planReceiptImport,
    type ReceiptAssignments, type ReceiptContract, type ReceiptParse, type ReceiptPlan,
} from '@/lib/contracts/receipts-import';
import { effectiveCashReport, type CashRange, type CashReportFile } from '@/lib/finance/cash-report';
import { loadCashReportFiles } from '@/lib/finance/cash-report-load';

const STALE = 'Өгөгдөл өөрчлөгдсөн, дахин шалгана уу';
export const CASH_TABLE_MISSING = 'Мөнгөн урсгалын хүснэгт системд хараахан суугаагүй (migration 20261215120000) — админд хандана уу';

export interface ReceiptImportContext { db: SupabaseClient; shopId: string }
export interface ReceiptImportFile { name: string; buffer: ArrayBuffer }
export interface ReceiptImportResult { status: number; body: Record<string, unknown> }
export interface ReceiptImportOptions {
    /** Мөрийн дугаар → гараар сонгосон гэрээ (null = «Гэрээгүй»). */
    assignments: ReceiptAssignments;
    /** Хэрэглэгчийн зассан хугацаа; өгөөгүй бол файлаас. */
    period?: CashRange | null;
    /** УБ-ийн өнөөдөр (тест). */
    today?: string;
}
const fail = (status: number, error: string, extra: Record<string, unknown> = {}): ReceiptImportResult => ({ status, body: { error, ...extra } });

/** Зөвхөн .xlsx, .csv (CLAUDE.md: .xls хэзээ ч), 4 MB, ERP импортын хязгаар. */
async function readGrids(file: ReceiptImportFile) {
    if (/\.xls$/i.test(file.name)) throw new Error(new XlsxUnsupportedFormatError('.xls').message);
    if (!file.buffer.byteLength || file.buffer.byteLength > ERP_LIMITS.bytes || !/\.(xlsx|csv)$/i.test(file.name)) {
        throw new Error('4 MB хүртэл .xlsx эсвэл .csv файл сонгоно уу');
    }
    try {
        return await readWorkbookGrids(file.buffer);
    } catch (error) {
        if (error instanceof XlsxUnsupportedFormatError) throw new Error(error.message);
        throw new Error('Файл уншиж чадсангүй. Excel (.xlsx) эсвэл CSV файл эсэхийг шалгана уу');
    }
}

const DAY = 86_400_000;
const days = (range: CashRange) => (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / DAY + 1;

export type PeriodSource = 'input' | 'titles' | 'file_name' | 'title' | 'rows';

/**
 * Хугацаа: хэрэглэгчийн засвар ?? нэгтгэсэн файлын гарчгууд (2+, завсаргүй бол нэгдэл — файлын нэр ихэвчлэн эхний хэсгийнх
 * үлддэг) ?? файлын нэр ?? гарчгийн мөр ?? мөрийн хамгийн эрт–хожуу огноо (шалгах ёстой). Гарчгууд завсартай бол хугацаа
 * тогтоохгүй (`gap`): тэр өдрүүдийн орлого файлд алга, хамарсан гэж тооцвол 0₮ болж харагдана.
 */
export function resolveCashPeriod(input: { period?: CashRange | null; fileName: string; parse: ReceiptParse }): { period: CashRange | null; source: PeriodSource | null; gap?: CashRange } {
    if (input.period) return { period: input.period, source: 'input' };
    if (input.parse.titlePeriods.length > 1) {
        const chained = chainPeriods(input.parse.titlePeriods);
        return chained.period ? { period: chained.period, source: 'titles' } : { period: null, source: null, gap: chained.gap! };
    }
    const fromName = periodFromText(input.fileName);
    if (fromName) return { period: fromName, source: 'file_name' };
    if (input.parse.titlePeriod) return { period: input.parse.titlePeriod, source: 'title' };
    const dates = input.parse.rows.map(row => row.date).filter((date): date is string => !!date).sort();
    return dates.length ? { period: { from: dates[0], to: dates[dates.length - 1] }, source: 'rows' } : { period: null, source: null };
}

function periodError(period: CashRange, today: string): string | null {
    if (period.from > period.to) return 'Хугацааны эхлэх өдөр дуусах өдрөөс хойш байна';
    if (period.to > today) return 'Хугацаа ирээдүйд дуусч болохгүй (тайлан өнөөдрийг хүртэлх орлогыг агуулна)';
    if (days(period) > CASH_PERIOD_MAX_DAYS) return `Нэг файлын хугацаа ${CASH_PERIOD_MAX_DAYS} өдрөөс ихгүй байна`;
    return null;
}

interface BuiltPlan {
    parse: ReceiptParse;
    plan: ReceiptPlan;
    hash: string;
    periodSource: PeriodSource;
    existing: CashReportFile[];
    today: string;
}

async function buildPlan(ctx: ReceiptImportContext, file: ReceiptImportFile, options: ReceiptImportOptions): Promise<BuiltPlan | ReceiptImportResult> {
    const today = options.today ?? ubDateStr();
    let parse: ReceiptParse;
    try {
        parse = parseReceiptFile(await readGrids(file), { today });
    } catch (error) {
        return fail(400, error instanceof Error ? error.message : 'Файл уншиж чадсангүй');
    }
    if (!parse.found) return fail(400, '«Огноо», «Гүйлгээний утга», «Төгрөгөөр» баганатай касс, харилцахын тайлан олдсонгүй');
    if (parse.otherSheets.length) {
        const names = [parse.sheetName, ...parse.otherSheets].map(name => `«${name}»`).join(', ');
        return fail(400, `Файлд кассын тайлантай ${parse.otherSheets.length + 1} хуудас байна (${names}) — нэгийг л уншвал мөнгөн урсгал дутна. `
            + 'Бүх мөрийг нэг хуудсанд нэгтгэх эсвэл хуудас бүрийг тусдаа файл болгож оруулна уу', { code: 'several_sheets' });
    }
    if (!parse.rows.length) return fail(400, 'Импортлох мөр алга', { skipped: parse.skipped });
    const { period, source, gap } = resolveCashPeriod({ period: options.period, fileName: file.name, parse });
    if (gap) {
        return fail(400, `Нэгтгэсэн файлын хэсгүүдийн хугацаа завсартай: ${gap.from} – ${gap.to} хоорондох орлого файлд алга. `
            + 'Тэр хугацааны тайланг нэмж нэгтгэх, хэсгүүдийг тусад нь оруулах, эсвэл хугацааг гараар оруулна уу', { code: 'period_gap', gap });
    }
    if (!period || !source) return fail(400, 'Тайлангийн хугацааг тогтоож чадсангүй — эхлэх, дуусах өдрийг оруулна уу');
    const invalid = periodError(period, today);
    if (invalid) return fail(400, invalid, { code: 'invalid_period', period, periodSource: source });

    const [contracts, existing] = await Promise.all([
        fetchAllRows<ReceiptContract>((from, to) => ctx.db.from('property_contracts').select(RECEIPT_CONTRACT_FIELDS)
            .eq('shop_id', ctx.shopId).is('deleted_at', null).order('id').range(from, to)),
        loadCashReportFiles(ctx.db, ctx.shopId),
    ]);
    if (existing === null) return fail(503, CASH_TABLE_MISSING, { code: 'not_installed' });
    const plan = planReceiptImport({
        rows: parse.rows, period, contracts, assignments: options.assignments, fileTotal: parse.fileTotal, fileTotals: parse.fileTotals,
        remembered: existing.flatMap(item => item.rows),
    });
    return { parse, plan, hash: createHash('sha256').update(plan.canonical).digest('hex'), periodSource: source, existing, today };
}

const isResult = (value: BuiltPlan | ReceiptImportResult): value is ReceiptImportResult => 'status' in value;

/** Энэ хугацааг өмнө хамарсан файлууд — шинэ файл тэдгээрийн энэ хугацааны мөрийг орлоно (нэмэхгүй). */
function replaces(built: BuiltPlan) {
    const current = effectiveCashReport(built.existing, built.plan.period, built.today);
    const total = current.rows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100;
    return {
        rows: current.rows.length, total, coveredDays: current.coveredDays,
        files: current.files.map(item => ({ periodFrom: item.periodFrom, periodTo: item.periodTo, fileName: item.fileName })),
    };
}

/** Ижил хугацаа, ижил агуулгатай (тулгалт орно) файл аль хэдийн орсон эсэх. */
async function duplicateOf(ctx: ReceiptImportContext, built: BuiltPlan) {
    const same = built.existing.filter(item => item.periodFrom === built.plan.period.from && item.periodTo === built.plan.period.to);
    if (!same.length) return null;
    const { data, error } = await ctx.db.from('cash_receipt_reports').select('id, created_at, content_hash')
        .in('id', same.map(item => item.id)).eq('content_hash', built.hash).limit(1);
    if (error) throw new Error(error.message);
    const row = (data as Array<{ id: string; created_at: string }> | null)?.[0];
    return row ? { id: row.id, createdAt: row.created_at } : null;
}

/** Урьдчилан харах: мөр бүрийн тулгалт, асуудал, орлох өмнөх файл + батлахад илгээх `planHash`. Юу ч бичихгүй. */
export async function previewReceiptImport(ctx: ReceiptImportContext, file: ReceiptImportFile, options: ReceiptImportOptions): Promise<ReceiptImportResult> {
    const built = await buildPlan(ctx, file, options);
    if (isResult(built)) return built;
    const { parse, plan, hash } = built;
    return {
        status: 200,
        body: {
            fileName: file.name,
            sheetName: parse.sheetName,
            period: plan.period,
            periodSource: built.periodSource,
            rows: plan.rows,
            skipped: parse.skipped,
            fileTotal: parse.fileTotal,
            counts: plan.counts,
            review: plan.review,
            duplicates: plan.duplicates,
            total: plan.total,
            matchedTotal: plan.matchedTotal,
            unmatchedTotal: plan.unmatchedTotal,
            issues: plan.issues,
            contracts: plan.contracts,
            replaces: replaces(built),
            duplicateOf: await duplicateOf(ctx, built),
            planHash: hash,
        },
    };
}

export interface ReceiptCommitOptions extends ReceiptImportOptions {
    planHash: string;
    requestId: string;
    /** Тоот/нэрээр, өмнөх файлаар тулгасан, тохироогүй ба файлд давхардсан мөрийг хэрэглэгч шалгасан. */
    reviewed: boolean;
    actorId: string;
    actorName: string | null;
}

/** Батлах: урьдчилан харсантай ижил, асуудалгүй бол файлыг мөнгөн урсгалын эх болгон хадгална. */
export async function commitReceiptImport(ctx: ReceiptImportContext, file: ReceiptImportFile, options: ReceiptCommitOptions): Promise<ReceiptImportResult> {
    const built = await buildPlan(ctx, file, options);
    if (isResult(built)) return built;
    const { plan, hash } = built;
    if (hash !== options.planHash) return fail(409, STALE, { code: 'stale_preview' });
    if (plan.issues.length) return fail(400, plan.issues.map(issue => issue.message).join('. '), { code: 'issues', issues: plan.issues });
    if (plan.review > 0 && !options.reviewed) {
        return fail(400, 'Тоот, нэрээр эсвэл өмнөх файлаар тулгасан, тохироогүй, давхардсан мөрүүдийг шалгаснаа тэмдэглэнэ үү', { code: 'review_required' });
    }
    const duplicate = await duplicateOf(ctx, built);
    if (duplicate) return { status: 200, body: { ok: true, duplicate: true, id: duplicate.id, period: plan.period, total: plan.total, rows: plan.stored.length } };

    const { data, error } = await ctx.db.rpc('save_cash_receipt_report', {
        p_shop_id: ctx.shopId,
        p_request_id: options.requestId,
        p_period_from: plan.period.from,
        p_period_to: plan.period.to,
        p_file_name: file.name.slice(0, 255),
        p_content_hash: hash,
        p_rows: plan.stored,
        p_total: plan.total,
        p_actor: options.actorId,
        p_actor_name: options.actorName,
    });
    if (error) {
        if (['42883', 'PGRST202', '42P01', 'PGRST205'].includes(error.code ?? '')) return fail(503, CASH_TABLE_MISSING, { code: 'not_installed' });
        if (error.code === '22023') return fail(400, 'Тайланг хадгалах шалгалт амжилтгүй — файлаа дахин шалгана уу', { code: 'invalid' });
        throw new Error(error.message);
    }
    const result = (data ?? {}) as { id?: string; replayed?: boolean };
    return {
        status: 200,
        body: {
            ok: true, id: result.id ?? null, replayed: !!result.replayed, period: plan.period, total: plan.total, rows: plan.stored.length,
            matched: plan.counts.matched, unmatched: plan.counts.unmatched, replaced: replaces(built),
        },
    };
}

/** Буруу оруулсан файлыг буцаана (deleted_at, аудит) — өмнөх файл (байвал) тэр хугацаанд дахин давамгайлна. */
export async function deleteCashReport(ctx: ReceiptImportContext, id: string, actorId: string): Promise<ReceiptImportResult> {
    const { data, error } = await ctx.db.rpc('delete_cash_receipt_report', { p_shop_id: ctx.shopId, p_id: id, p_actor: actorId });
    if (error) {
        if (['42883', 'PGRST202', '42P01', 'PGRST205'].includes(error.code ?? '')) return fail(503, CASH_TABLE_MISSING, { code: 'not_installed' });
        throw new Error(error.message);
    }
    const result = (data ?? {}) as { ok?: boolean; code?: string };
    if (!result.ok) return fail(404, 'Файл олдсонгүй');
    return { status: 200, body: { ok: true } };
}

/** Оруулсан файлуудын түүх (мөргүй) — хуудасны «Оруулсан файлууд». */
export async function listCashReports(ctx: ReceiptImportContext): Promise<ReceiptImportResult> {
    const files = await loadCashReportFiles(ctx.db, ctx.shopId, { withRows: false });
    if (files === null) return { status: 200, body: { installed: false, files: [] } };
    return {
        status: 200,
        body: {
            installed: true,
            files: files.slice(0, 60).map(item => ({
                id: item.id, periodFrom: item.periodFrom, periodTo: item.periodTo, fileName: item.fileName,
                rowCount: item.rowCount, total: item.total, createdAt: item.createdAt, createdByName: item.createdByName,
            })),
        },
    };
}
