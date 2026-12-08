/**
 * «Орлого импорт» — сервер тал (банкны 7 хоногийн орлогын хуулга → гэрээний орлого). Route-ийн хаалтын (гэрээний
 * «Төлбөр бүртгэх» POST-той ижил: `contracts` бичих эрх + `getUserShop`) дараа дуудагдана. Дүрэм: `lib/contracts/receipts-import.ts`.
 *
 * Урьдчилан харах: файл задлах → төслийн гэрээ, төлбөрийн хуваарийг (давхардал, дараагийн төлөлтийн дугаар) `fetchAllRows`-оор
 * уншиж төлөвлөгөө гаргана; юу ч бичихгүй. hash = sha256(мөр ↔ түлхүүр).
 * Батлах: дахин тооцоолж hash зөрвөл 409 `stale_preview`; «Шинэ» (алгасаагүй) мөр бүр `PaymentService.addPayment` →
 * `mutate_contract_payment` RPC: хуваарийн мөр + кассын орлого (`finance_transactions`) + гэрээний төлсөн дүн, үлдэгдэл нэг
 * гүйлгээнд, мөрийн тогтмол `client_request_id`-тай — давталт, дахин импорт давхар бүртгэхгүй.
 */
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readWorkbookGrids, XlsxUnsupportedFormatError } from '@/lib/utils/xlsx';
import { ERP_LIMITS } from '@/lib/erp/import';
import { fetchAllRows } from '@/lib/utils/pagination';
import { ubDateStr } from '@/lib/utils/date';
import { logger } from '@/lib/utils/logger';
import { addPayment } from '@/lib/services/PaymentService';
import {
    RECEIPT_CONTRACT_FIELDS, parseReceiptFile, planReceiptImport,
    type ReceiptContract, type ReceiptParse, type ReceiptPlan, type ReceiptSchedule,
} from '@/lib/contracts/receipts-import';

const MAX_ROWS = 1000;
/** RPC нь гэрээг түгжинэ — өөр гэрээний мөрүүд зэрэг, нэг гэрээнийх дараалж. */
const CONCURRENCY = 4;
const STALE = 'Өгөгдөл өөрчлөгдсөн, дахин шалгана уу';

/**
 * Төлбөрийн төрөл, хэлбэр — гараар «Төлбөр бүртгэх»-тэй ижил (эзэмшигчийн шийдвэр 2026-12-08): гэрээний хуудасны мөр нэмэх
 * хэлбэрийг анхнаасаа «Банк шилжүүлэг» (`bank_transfer`) болгодог; энгийн (хуваарийн) төлбөрт ажилтан «Хуваарьт төлөлт»
 * (`installment`) сонгодог — «Урьдчилгаа» (`advance`) нь гэрээний урьдчилгаа, «Бусад» нь хураамж (ж: шилжүүлгийн). Хуулгын
 * «…гэрээний төлбөр» нь энгийн төлбөр тул бүгд `installment`; хуваарьт дүнгээс илүү нь урьдчилж төлсөн төлбөр мөн энэ төрөл.
 */
export const RECEIPT_KIND = 'installment' as const;
export const RECEIPT_METHOD = 'bank_transfer' as const;
export const RECEIPT_LABEL = 'Банкны орлого';

export interface ReceiptImportContext { db: SupabaseClient; shopId: string }
export interface ReceiptImportFile { name: string; buffer: ArrayBuffer }
export interface ReceiptImportResult { status: number; body: Record<string, unknown> }
export interface ReceiptImportOptions {
    /** Мөрийн дугаар → гараар сонгосон гэрээ. */
    assignments: ReadonlyMap<number, string>;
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

interface BuiltPlan { parse: ReceiptParse; plan: ReceiptPlan; hash: string }

async function buildPlan(ctx: ReceiptImportContext, file: ReceiptImportFile, options: ReceiptImportOptions): Promise<BuiltPlan | ReceiptImportResult> {
    let parse: ReceiptParse;
    try {
        parse = parseReceiptFile(await readGrids(file), { today: options.today ?? ubDateStr() });
    } catch (error) {
        return fail(400, error instanceof Error ? error.message : 'Файл уншиж чадсангүй');
    }
    if (!parse.found) return fail(400, '«Огноо», «Гүйлгээний утга», «Төгрөгөөр» баганатай банкны хуулга олдсонгүй');
    if (!parse.rows.length) return fail(400, 'Импортлох мөр алга', { skipped: parse.skipped });
    if (parse.rows.length > MAX_ROWS) return fail(400, `Нэг файл ${MAX_ROWS} мөрөөс ихгүй байна`);
    const [contracts, schedules] = await Promise.all([
        fetchAllRows<ReceiptContract>((from, to) => ctx.db.from('property_contracts').select(RECEIPT_CONTRACT_FIELDS)
            .eq('shop_id', ctx.shopId).is('deleted_at', null).order('id').range(from, to)),
        fetchAllRows<ReceiptSchedule>((from, to) => ctx.db.from('payment_schedules').select('contract_id,installment_number,client_request_id')
            .eq('shop_id', ctx.shopId).order('id').range(from, to)),
    ]);
    const plan = planReceiptImport({ rows: parse.rows, contracts, schedules, assignments: options.assignments });
    return { parse, plan, hash: createHash('sha256').update(plan.canonical).digest('hex') };
}

const isResult = (value: BuiltPlan | ReceiptImportResult): value is ReceiptImportResult => 'status' in value;

/** Урьдчилан харах: мөр бүрийн тулгалт, төлөв + батлахад илгээх `planHash`. Юу ч бичихгүй. */
export async function previewReceiptImport(ctx: ReceiptImportContext, file: ReceiptImportFile, options: ReceiptImportOptions): Promise<ReceiptImportResult> {
    const built = await buildPlan(ctx, file, options);
    if (isResult(built)) return built;
    const { parse, plan, hash } = built;
    return {
        status: 200,
        body: {
            fileName: file.name,
            sheetName: parse.sheetName,
            rows: plan.rows,
            skipped: parse.skipped,
            counts: plan.counts,
            newAmount: plan.newAmount,
            contracts: plan.contracts,
            receiptKind: RECEIPT_KIND,
            paymentMethod: RECEIPT_METHOD,
            planHash: hash,
        },
    };
}

export interface ReceiptCommitOptions extends ReceiptImportOptions {
    planHash: string;
    /** Хэрэглэгчийн алгассан мөрүүд. */
    skip: ReadonlySet<number>;
}

/** Батлах: урьдчилан харсантай ижил бол «Шинэ» мөр бүрийг гэрээний орлого болгон бүртгэнэ. */
export async function commitReceiptImport(ctx: ReceiptImportContext, file: ReceiptImportFile, options: ReceiptCommitOptions): Promise<ReceiptImportResult> {
    const built = await buildPlan(ctx, file, options);
    if (isResult(built)) return built;
    const { plan, hash } = built;
    if (hash !== options.planHash) return fail(409, STALE, { code: 'stale_preview' });
    const posts = plan.posts.filter(post => !options.skip.has(post.row));
    if (!posts.length) return fail(400, 'Бүртгэх шинэ мөр алга', { code: 'no_changes', duplicates: plan.counts.duplicate });

    const posted: Array<{ row: number; contractId: string; amount: number }> = [];
    const failed: Array<{ row: number; error: string }> = [];
    for (let i = 0; i < posts.length; i += CONCURRENCY) {
        await Promise.all(posts.slice(i, i + CONCURRENCY).map(async post => {
            const result = await addPayment(ctx.db, ctx.shopId, post.contractId, {
                client_request_id: post.requestId,
                installment_number: post.installmentNumber,
                label: RECEIPT_LABEL,
                due_date: post.date,
                amount: post.amount,
                paid_amount: post.amount,
                paid_date: post.date,
                payment_method: RECEIPT_METHOD,
                receipt_kind: RECEIPT_KIND,
                notes: (post.description ? `Банкны хуулга: ${post.description}` : 'Банкны хуулга').slice(0, 2000),
            });
            if (result.error) failed.push({ row: post.row, error: result.error });
            else posted.push({ row: post.row, contractId: post.contractId, amount: post.amount });
        }));
    }
    if (failed.length) logger.warn('[ContractReceiptImport] some receipts were not recorded', { shopId: ctx.shopId, failed: failed.length, posted: posted.length });
    const sortByRow = <T extends { row: number }>(items: T[]) => items.sort((a, b) => a.row - b.row);
    return {
        status: 200,
        body: {
            ok: failed.length === 0,
            posted: posted.length,
            postedAmount: Math.round(posted.reduce((total, item) => total + item.amount * 100, 0)) / 100,
            failed: sortByRow(failed),
            skipped: plan.posts.length - posts.length,
            duplicates: plan.counts.duplicate,
        },
    };
}
