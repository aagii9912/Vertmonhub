/**
 * «Худалдан авагч»-ийн уншилт — жагсаалт, CRM харилцагчийн дэлгэрэнгүй, профайл үүсгэх гурвын нэг эх.
 * Хэрэглэгчийн хандах эрхтэй төслүүдийн (shop) гэрээ ба CRM харилцагчийг уншиж `buyers.ts`-ийн дүрмээр тулгана.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from '@/lib/utils/pagination';
import {
    BUYER_CONTRACT_COLUMNS, buildBuyers, linkBuyerCustomers,
    type Buyer, type BuyerContractRow, type BuyerCustomerLink, type BuyerCustomerRow,
} from './buyers';

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>;

/** `customers.registration_number` байхгүй (migration 20261207130000 ороогүй). */
export function isMissingRegistrationColumn(error: { code?: string; message?: string } | null | undefined): boolean {
    if (!error) return false;
    return error.code === '42703' || error.code === 'PGRST204'
        || (/registration_number/.test(error.message ?? '') && /does not exist|could not find/i.test(error.message ?? ''));
}

async function loadCustomers(db: SupabaseClient, shopIds: string[]): Promise<{ customers: BuyerCustomerRow[]; registrationAvailable: boolean }> {
    const read = (columns: string) => fetchAllRows<BuyerCustomerRow>((from, to) => db.from('customers')
        .select(columns).in('shop_id', shopIds).is('deleted_at', null).order('id').range(from, to) as unknown as Page<BuyerCustomerRow>);
    try {
        return { customers: await read('id, shop_id, name, phone, phone_normalized, registration_number'), registrationAvailable: true };
    } catch (error) {
        // fetchAllRows зөвхөн мессеж дамжуулна: багана байхгүй бол РД-гүйгээр (утас, нэрээр) тулгана.
        if (!isMissingRegistrationColumn({ message: error instanceof Error ? error.message : '' })) throw error;
        return { customers: await read('id, shop_id, name, phone, phone_normalized'), registrationAvailable: false };
    }
}

export interface BuyerData {
    rows: BuyerContractRow[];
    buyers: Buyer[];
    unidentified: number;
    links: BuyerCustomerLink[];
    /** false бол CRM харилцагчид РД хадгалах багана алга — РД-ээр профайл үүсгэх боломжгүй. */
    registrationAvailable: boolean;
}

export async function loadBuyerData(db: SupabaseClient, shopIds: string[]): Promise<BuyerData> {
    const [rows, crm] = await Promise.all([
        fetchAllRows<BuyerContractRow>((from, to) => db.from('property_contracts')
            .select(BUYER_CONTRACT_COLUMNS).in('shop_id', shopIds).is('deleted_at', null).order('id').range(from, to) as unknown as Page<BuyerContractRow>),
        loadCustomers(db, shopIds),
    ]);
    const { buyers, unidentified } = buildBuyers(rows);
    return { rows, buyers, unidentified, links: linkBuyerCustomers(buyers, crm.customers), registrationAvailable: crm.registrationAvailable };
}
