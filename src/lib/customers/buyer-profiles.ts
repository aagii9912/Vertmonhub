/**
 * Худалдан авагчид CRM харилцагчийн профайл үүсгэнэ (эзэмшигчийн хүсэлт 2026-12-07): РД давтагддаггүй тул профайл
 * РД-ээр үүснэ (`customers.registration_number`, төсөл бүрт нэг). Аль хэдийн холбогдсон (РД / утас / нэрээр) харилцагчтай
 * хүнд шинээр үүсгэхгүй. Олноор үүсгэхэд зөвхөн РД-тэй, энэ төсөлд амьд гэрээтэй хүмүүс; РД-гүй хүнийг нэг нэгээр нь л.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { recordAudit } from '@/lib/services/AuditService';
import type { Buyer } from './buyers';
import type { BuyerData } from './buyers-load';

export const BUYER_PROFILE_TAG = 'source:contract';
const CHUNK = 50;

const registrationOf = (buyer: Buyer) => (buyer.key.startsWith('rd:') ? buyer.key.slice(3) : null);

export type BuyerProfileResult =
    | { created: number; alreadyLinked: number; customerIds: string[] }
    | { error: string; status: 400 | 404 | 409 };

export async function createBuyerProfiles(
    db: SupabaseClient,
    shopId: string,
    data: BuyerData,
    options: { key?: string | null; actorId: string | null },
): Promise<BuyerProfileResult> {
    const linkedHere = new Set(data.links.filter(link => link.shopId === shopId).map(link => link.buyerKey));
    const inShop = (buyer: Buyer) => buyer.shops.some(item => item.shopId === shopId);

    let targets: Buyer[];
    if (options.key) {
        const buyer = data.buyers.find(item => item.key === options.key);
        if (!buyer || !buyer.contracts.some(contract => contract.shopId === shopId)) return { error: 'Энэ төсөлд ийм худалдан авагч олдсонгүй', status: 404 };
        targets = [buyer];
    } else {
        targets = data.buyers.filter(buyer => registrationOf(buyer) && inShop(buyer));
    }
    if (targets.some(registrationOf) && !data.registrationAvailable) {
        return { error: 'Харилцагчид РД хадгалах багана алга (migration 20261207130000 ороогүй). Эхлээд migration-оо оруулна уу.', status: 409 };
    }

    const pending = targets.filter(buyer => !linkedHere.has(buyer.key));
    const customerIds: string[] = [];
    for (let start = 0; start < pending.length; start += CHUNK) {
        const chunk = pending.slice(start, start + CHUNK);
        const { data: inserted, error } = await db.from('customers').insert(chunk.map(buyer => {
            const registration = registrationOf(buyer);
            return {
                shop_id: shopId,
                name: buyer.name,
                phone: buyer.phones[0] ?? null,
                phone_normalized: buyer.phones[0] ?? null,
                tags: [BUYER_PROFILE_TAG],
                ...(registration ? { registration_number: registration } : {}),
            };
        })).select('id, name, registration_number');
        if (error) {
            if (error.code === '23505') return { error: 'Энэ РД-тэй харилцагч аль хэдийн бүртгэгдсэн байна. Жагсаалтаа шинэчлээд дахин оролдоно уу.', status: 409 };
            throw new Error(error.message);
        }
        const rows = (inserted ?? []) as Array<{ id: string; name: string | null; registration_number?: string | null }>;
        customerIds.push(...rows.map(row => row.id));
        await Promise.all(rows.map(row => recordAudit({
            shopId, actorId: options.actorId, entity: 'customer', entityId: row.id, action: 'create',
            changes: { name: row.name, registration_number: row.registration_number ?? null, source: 'contract' },
        })));
    }
    return { created: customerIds.length, alreadyLinked: targets.length - pending.length, customerIds };
}
