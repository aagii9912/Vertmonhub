import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from '@/lib/utils/pagination';
import { latestHubRowsByContract, type HubPaidContract, type StoredHubFile } from './list-import';
import { isMissingContractListSchema } from './live';

/** Гэрээний жагсаалтын «Бэлэн төлөлт», «Бартер»: гэрээ бүрийн хамгийн сүүлд ирсэн HUB файлын дүн (null = файлд хоосон). */
export interface HubListAmounts {
    /** Хамгийн шинэ дүнтэй файлын огноо (`contract_list_imports.report_date`). */
    asOf: string;
    byContract: Map<string, { cash: number | null; barter: number | null }>;
}

/**
 * Сүүлийн HUB гэрээний жагсаалтын импортын хадгалсан мөрүүдээс («Бэлэн төлөлт» / хуучин «Нийт төлсөн дүн», «Бартер»)
 * гэрээ бүрийн дүнг гаргана — импортын тулгалтаар (`hubRowsByContract`), зөвхөн амьд мөр ↔ амьд гэрээ. Гэрээнд бичигдэхгүй,
 * дэлгэцэд л харагдана. Импортгүй төсөл, эсвэл файлд аль ч багана байхгүй бол null. Уншилтын алдаа шидэгдэнэ.
 */
export async function loadHubListAmounts(db: SupabaseClient, shopId: string): Promise<HubListAmounts | null> {
    const files = await loadStoredHubFiles(db, shopId);
    if (!files.length) return null;
    const contracts = await fetchAllRows<HubPaidContract>((from, to) => db.from('property_contracts')
        .select('id, product_type, unit_label, contract_status, contract_date, order_date')
        .eq('shop_id', shopId).is('deleted_at', null).order('id').range(from, to));
    const latest = latestHubRowsByContract(files, contracts, row => row.paidTotal !== null || (row.barterTotal ?? null) !== null);
    if (!latest) return null;
    return { asOf: latest.asOf, byContract: new Map([...latest.byContract].map(([id, row]) => [id, { cash: row.paidTotal, barter: row.barterTotal ?? null }])) };
}

/** Нэг дор унших импортын дээд тоо (долоо хоногт 1–2 файл: жил гаруй). */
const HUB_FILE_LIMIT = 120;
/**
 * Хадгалсан HUB импортууд шинээс хуучин руу (`through` = файлын огнооны дээд хязгаар). Хүснэгт алга бол хоосон; бусад алдаа шидэгдэнэ.
 */
export async function loadStoredHubFiles(db: SupabaseClient, shopId: string, through?: string): Promise<StoredHubFile[]> {
    let query = db.from('contract_list_imports').select('report_date, rows').eq('shop_id', shopId);
    if (through) query = query.lte('report_date', through);
    const { data, error } = await query.order('report_date', { ascending: false }).order('created_at', { ascending: false }).limit(HUB_FILE_LIMIT);
    if (error) {
        if (isMissingContractListSchema(error)) return [];
        throw new Error(error.message);
    }
    return ((data ?? []) as Array<{ report_date: string | null; rows: unknown }>)
        .flatMap(row => row.report_date ? [{ asOf: String(row.report_date).slice(0, 10), rows: row.rows }] : []);
}

/** Гэрээнүүдийн нийлбэр: мэдэгдэх дүнгийн нийлбэр ба дүн нь мэдэгдэх гэрээний тоо (хоосныг 0 гэж нэмэхгүй). */
export function sumHubAmounts(amounts: HubListAmounts, contractIds: readonly string[]) {
    let cash = 0, barter = 0, cashKnown = 0, barterKnown = 0;
    for (const id of contractIds) {
        const row = amounts.byContract.get(id);
        if (!row) continue;
        if (row.cash !== null) { cash += Math.round(row.cash * 100); cashKnown++; }
        if (row.barter !== null) { barter += Math.round(row.barter * 100); barterKnown++; }
    }
    return { cash: cashKnown ? cash / 100 : null, barter: barterKnown ? barter / 100 : null };
}
