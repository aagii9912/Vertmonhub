import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Бартер гэрээ (багийн хүсэлт 2026-12-01): `property_contracts.sales_channel` «Бартер» — гүйцэтгэгчид бартераар гарсан байр,
 * борлуулалтын багийн гэрээ биш. Төслийн тохиргоо асаалттай үед (`projectExcludesBarter`; зөвхөн Elysium) Лхагвын тайлангийн
 * гэрээний жагсаалт, сарын гүйцэтгэл, төлөвлөгөөний биелэлтэд ОРОХГҮЙ; бусад төсөлд бүх амьд гэрээ тоологдоно;
 * давхрын зураглалд «Бартер» баганаар хэвээр (`report-inventory.ts`). Гэрээний хуудсаас «Бартер гэрээ» гэж тэмдэглэнэ
 * (HUB гэрээний жагсаалтад суваг ирдэггүй). `isBarterChannel` client-safe.
 */
export const BARTER_CHANNEL = 'Бартер';
export const isBarterChannel = (channel: string | null | undefined): boolean => /бартер/i.test(channel ?? '');

/** The column arrives with migration 20261201120000; until then no project excludes barter contracts. */
const missingColumn = (error: { code?: string; message?: string }) => error.code === '42703' || error.code === 'PGRST204'
    || /barter_excluded_from_sales/.test(error.message ?? '') && /does not exist|could not find/i.test(error.message ?? '');

/**
 * Төсөл бартер гэрээг борлуулалтад тооцдоггүй эсэх (`projects.barter_excluded_from_sales`, Admin → Төслүүд; эзэмшигчийн
 * шийдвэр 2026-12-01: зөвхөн Elysium). Shop-ийн ганц төслийнх; олон мөртэй эсвэл баганагүй бол false.
 */
export async function projectExcludesBarter(db: SupabaseClient, shopId: string): Promise<boolean> {
    const { data, error } = await db.from('projects').select('id,barter_excluded_from_sales').eq('shop_id', shopId).order('id').limit(2);
    if (error) {
        if (missingColumn(error)) return false;
        throw error;
    }
    return data?.length === 1 && data[0].barter_excluded_from_sales === true;
}
