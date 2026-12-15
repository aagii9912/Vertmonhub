import type { SupabaseClient } from '@supabase/supabase-js';
import { ubDateStr } from '@/lib/utils/date';
import { effectiveCashReport, type CashMatch, type CashRange, type CashReportFile, type CashReportRow, type EffectiveCashReport } from './cash-report';

export { isMissingTable as isMissingCashReportTable };

/**
 * «Касс, харилцахын тайлан»-гийн хадгалсан файлууд (`cash_receipt_reports`, устгаагүй). Migration 20261215120000 ороогүй
 * (хүснэгт алга) бол null — уншигчид өмнөх эх сурвалжаараа үргэлжилнэ. Бусад алдаа дамжина (хоосныг 0 гэж харуулахгүй).
 * `range` өгвөл тэр хугацаатай давхцах файлууд л.
 */
type Row = {
    id: string; sequence: number | string; period_from: string; period_to: string; file_name: string | null; created_at: string;
    created_by_name: string | null; row_count: number | string; total_amount: number | string; rows?: unknown;
};
const PAGE = 200;
const COLUMNS = 'id, sequence, period_from, period_to, file_name, created_at, created_by_name, row_count, total_amount';

const isMissingTable = (error: { code?: string; message?: string }) =>
    ['42P01', 'PGRST205'].includes(error.code ?? '')
    || (/cash_receipt_reports/.test(error.message ?? '') && /does not exist|could not find/i.test(error.message ?? ''));

const MATCHES = new Set<CashMatch>(['number', 'registration', 'unit', 'remembered', 'manual']);
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null);

/** jsonb мөрийг төрөлжүүлнэ (хадгалахдаа шалгасан ч гараар засварласан мөр алдаа гаргахгүй). */
function storedRows(value: unknown): CashReportRow[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((item): CashReportRow[] => {
        if (!item || typeof item !== 'object') return [];
        const row = item as Record<string, unknown>;
        const amount = typeof row.amount === 'number' ? row.amount : Number(row.amount);
        if (typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !Number.isFinite(amount)) return [];
        return [{
            row: Number(row.row) || 0, date: row.date, customer: text(row.customer), registration: text(row.registration),
            description: text(row.description), amount, contractId: text(row.contractId),
            match: MATCHES.has(row.match as CashMatch) ? row.match as CashMatch : null,
        }];
    });
}

export async function loadCashReportFiles(db: SupabaseClient, shopId: string, options: { range?: CashRange; withRows?: boolean } = {}): Promise<CashReportFile[] | null> {
    const files: CashReportFile[] = [];
    for (let from = 0; ; from += PAGE) {
        let query = db.from('cash_receipt_reports').select(options.withRows === false ? COLUMNS : `${COLUMNS}, rows`)
            .eq('shop_id', shopId).is('deleted_at', null);
        if (options.range) query = query.lte('period_from', options.range.to).gte('period_to', options.range.from);
        const { data, error } = await query.order('sequence', { ascending: false }).range(from, from + PAGE - 1);
        if (error) {
            if (from === 0 && isMissingTable(error)) return null;
            throw new Error(error.message);
        }
        const page = (data ?? []) as unknown as Row[];
        files.push(...page.map(row => ({
            id: row.id, sequence: Number(row.sequence), periodFrom: String(row.period_from).slice(0, 10), periodTo: String(row.period_to).slice(0, 10),
            fileName: row.file_name, createdAt: row.created_at, createdByName: row.created_by_name,
            rowCount: Number(row.row_count) || 0, total: Number(row.total_amount) || 0, rows: storedRows(row.rows),
        })));
        if (page.length < PAGE) return files;
    }
}

export interface LoadedCashReport {
    /** Төсөлд нэг ч файл ороогүй бол false — уншигч өмнөх эх сурвалжаар (HUB, дэвтэр, ERP snapshot). */
    active: boolean;
    report: EffectiveCashReport;
    /** Хамгийн сүүлд хамарсан өдөр (бүх файлаас) — «12.14 хүртэл». */
    latestTo: string | null;
    /** Хугацаатай давхцах файлууд (сар бүрээр дахин тооцоход). */
    files: CashReportFile[];
}

/**
 * Хугацааны мөнгөн урсгал: төсөлд файл орсон эсэх (бүх хугацаанд), тухайн хугацааны үр дүнтэй мөрүүд. null = хүснэгт алга.
 * Төсөлд файл орсон бол мөнгөн урсгалын эх нь ЗӨВХӨН энэ тайлан (хамраагүй хугацаа «—», хуучин эх рүү буцахгүй).
 */
export async function loadCashReport(db: SupabaseClient, shopId: string, range: CashRange, options: { today?: string } = {}): Promise<LoadedCashReport | null> {
    const today = options.today ?? ubDateStr();
    const [inRange, latest] = await Promise.all([
        loadCashReportFiles(db, shopId, { range }),
        db.from('cash_receipt_reports').select('period_to').eq('shop_id', shopId).is('deleted_at', null)
            .order('period_to', { ascending: false }).range(0, 0),
    ]);
    if (inRange === null) return null;
    if (latest.error) {
        if (isMissingTable(latest.error)) return null;
        throw new Error(latest.error.message);
    }
    const latestTo = (latest.data as Array<{ period_to: string }> | null)?.[0]?.period_to?.slice(0, 10) ?? null;
    return { active: latestTo !== null, report: effectiveCashReport(inRange, range, today), latestTo, files: inRange };
}

/** Кассын тайлангийн тулгасан гэрээний менежер, суваг (100-аар хэсэглэн; URL урт хэтрэхгүй). */
export async function loadCashReportContracts(db: SupabaseClient, shopId: string, ids: readonly string[]) {
    const unique = [...new Set(ids)];
    const rows: Array<{ id: string; sales_manager: string | null; sales_channel: string | null }> = [];
    for (let index = 0; index < unique.length; index += 100) {
        const { data, error } = await db.from('property_contracts').select('id, sales_manager, sales_channel')
            .eq('shop_id', shopId).in('id', unique.slice(index, index + 100));
        if (error) throw error;
        rows.push(...((data ?? []) as typeof rows));
    }
    return rows;
}
