/**
 * «Худалдан авагч» — гэрээнээс УНШИХ үед бүрдэх профайл (эзэмшигчийн хүсэлт 2026-12-07): гэрээ бүрийн эзэмшигчийг
 * нэг хүн болгон нэгтгэж, хэдэн үл хөдлөх авсныг харуулна. Юу ч бичихгүй — HUB импорт, «Гэрээ шилжүүлэх»-ийн дараа
 * өөрөө шинэчлэгдэнэ. Client-safe, цэвэр дүрэм.
 *
 * Хүнийг таних:
 *  1. Регистр (РД) байвал түүгээр — хамгийн найдвартай.
 *  2. РД-гүй гэрээ нэрээр (Нэр/Овгийн дараалал, цэг/зай хамаарахгүй). Тэр нэртэй РД-тэй хүн ГАНЦ байвал түүнд нийлнэ,
 *     хэд хэд байвал (ижил нэртэй өөр хүмүүс) тусдаа «нэрээр» профайл хэвээр.
 *  3. Нэр ч, РД ч үгүй гэрээ хэнийх нь тодорхойгүй — профайлд орохгүй, тоо нь тусад нь (`unidentified`).
 * Утас зөвхөн мэдээлэл: гэр бүл, зуучлагчийн дугаар давтагддаг тул нэгтгэхэд хэрэглэхгүй.
 *
 * «Авсан» = амьд гэрээ (идэвхтэй / хаагдсан). «Цуцалсан», «Тоот шилжсэн» гэрээ профайлд харагдах боловч тоо, дүнд орохгүй.
 * Дүн = гэрээний үнэ (`total_price`), мөнгөн орлого биш; үнэгүй гэрээтэй бол доод хязгаар (`valueMissing`).
 */
import { isBarterChannel } from '@/lib/contracts/barter';
import { sumBalances, type BalanceTotal, type ContractBalance } from '@/lib/contracts/balance';
import { contractUnitNumber } from '@/lib/contracts/list-format';
import { normalizePhone } from '@/lib/utils/phone';

export const BUYER_CONTRACT_COLUMNS = 'id, shop_id, product_type, block_name, floor, unit_number, legacy_unit_number, unit_label, model, contracted_area, total_price, paid_amount, contract_status, contract_number, contract_date, order_date, sales_channel, sales_manager, customer_name, customer_first_name, customer_last_name, customer_registration, customer_phone, customer_mobile';

export interface BuyerContractRow {
    id: string;
    shop_id: string;
    product_type?: string | null;
    block_name?: string | null;
    floor?: string | null;
    unit_number?: string | null;
    legacy_unit_number?: string | null;
    unit_label?: string | null;
    model?: string | null;
    contracted_area?: number | string | null;
    total_price?: number | string | null;
    paid_amount?: number | string | null;
    contract_status?: string | null;
    contract_number?: string | null;
    contract_date?: string | null;
    order_date?: string | null;
    sales_channel?: string | null;
    sales_manager?: string | null;
    customer_name?: string | null;
    customer_first_name?: string | null;
    customer_last_name?: string | null;
    customer_registration?: string | null;
    customer_phone?: string | null;
    customer_mobile?: string | null;
}

export type BuyerContractState = 'live' | 'cancelled' | 'moved';

export interface BuyerContract {
    id: string;
    shopId: string;
    productType: string | null;
    block: string | null;
    floor: string | null;
    unit: string | null;
    model: string | null;
    area: number | null;
    total: number | null;
    /** NULL = тодорхойгүй («—»), 0 биш. */
    paid: number | null;
    status: string | null;
    state: BuyerContractState;
    contractNumber: string | null;
    date: string | null;
    manager: string | null;
    barter: boolean;
    /** Үлдэгдэл (`lib/contracts/balance.ts`) — хариунд л нэмэгдэнэ; null = амьд биш. */
    balance?: ContractBalance | null;
}

export interface Buyer {
    key: string;
    name: string;
    registration: string | null;
    /** Гэрээнүүд дээрх нэрийн түлхүүрүүд (CRM харилцагчтай нэрээр тулгахад). */
    nameKeys: string[];
    matchedBy: 'registration' | 'name';
    phones: string[];
    /** Амьд гэрээний тоо = авсан үл хөдлөх. */
    units: number;
    cancelled: number;
    moved: number;
    /** Амьд гэрээний үнийн нийлбэр (мэдэгдэж буй нь). */
    totalValue: number;
    /** Үнэ нь тодорхойгүй амьд гэрээ — > 0 бол `totalValue` доод хязгаар. */
    valueMissing: number;
    firstDate: string | null;
    lastDate: string | null;
    managers: string[];
    /** Амьд гэрээ төсөл (shop) бүрээр. */
    shops: Array<{ shopId: string; units: number }>;
    contracts: BuyerContract[];
    /** Амьд гэрээнүүдийн нийт үлдэгдэл (`withBuyerBalances`). */
    balance?: BalanceTotal | null;
}

/** Худалдан авагч бүрийн гэрээнд үлдэгдэл, хүнд нийт үлдэгдлийг нэмнэ (юу ч бичихгүй). */
export function withBuyerBalances<T extends Buyer>(buyers: readonly T[], balances: ReadonlyMap<string, ContractBalance>): T[] {
    return buyers.map(buyer => {
        const contracts = buyer.contracts.map(contract => ({ ...contract, balance: balances.get(contract.id) ?? null }));
        return { ...buyer, contracts, balance: sumBalances(contracts.filter(contract => contract.state === 'live').map(contract => contract.balance)) };
    });
}

export interface BuyerSummary {
    buyers: number;
    /** 2 ба түүнээс олон үл хөдлөх авсан хүн. */
    repeatBuyers: number;
    units: number;
    /** Нэгээс олон төсөлд амьд гэрээтэй хүн. */
    multiProject: number;
    /** Эзэмшигчийн нэр, РД аль аль нь байхгүй гэрээ (профайлд ороогүй). */
    unidentified: number;
}

const text = (value: unknown): string | null => {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    return trimmed || null;
};
const amount = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
};

/** «Бат.Дорж» = «Дорж Бат» = «бат  дорж»: үгсийг жижгээр, эрэмбэлж нийлүүлнэ. */
export function buyerNameKey(row: Pick<BuyerContractRow, 'customer_name' | 'customer_first_name' | 'customer_last_name'>): string | null {
    const source = text(row.customer_name) ?? [text(row.customer_first_name), text(row.customer_last_name)].filter(Boolean).join(' ');
    const tokens = source.toLowerCase().split(/[.\s,]+/).filter(Boolean).sort();
    return tokens.length ? tokens.join(' ') : null;
}

/** РД: зай, зураасгүй том үсэг; 7-оос богино бол таних түлхүүр биш. */
export function buyerRegistrationKey(value: string | null | undefined): string | null {
    const key = (value ?? '').replace(/[\s-]+/g, '').toUpperCase();
    return key.length >= 7 ? key : null;
}

const displayName = (row: BuyerContractRow): string | null =>
    text(row.customer_name) ?? ([text(row.customer_first_name), text(row.customer_last_name)].filter(Boolean).join('.') || null);

export function buyerContractState(status: string | null | undefined): BuyerContractState {
    if (status === 'cancelled') return 'cancelled';
    if (status === 'transferred') return 'moved';
    return 'live';
}

function toContract(row: BuyerContractRow): BuyerContract {
    return {
        id: row.id,
        shopId: row.shop_id,
        productType: text(row.product_type),
        block: text(row.block_name),
        floor: text(row.floor),
        unit: contractUnitNumber(row) ?? text(row.unit_label),
        model: text(row.model),
        area: amount(row.contracted_area),
        total: amount(row.total_price),
        paid: amount(row.paid_amount),
        status: text(row.contract_status),
        state: buyerContractState(row.contract_status),
        contractNumber: text(row.contract_number),
        date: text(row.contract_date) ?? text(row.order_date),
        manager: text(row.sales_manager),
        barter: isBarterChannel(row.sales_channel),
    };
}

/** Гэрээнүүдээс худалдан авагчийн профайл. Эрэмбэ: олон үл хөдлөхтэй нь эхэнд, дараа нь дүн, нэр. */
export function buildBuyers(rows: readonly BuyerContractRow[]): { buyers: Buyer[]; unidentified: number } {
    const byRegistration = new Map<string, BuyerContractRow[]>();
    const byName = new Map<string, BuyerContractRow[]>();
    let unidentified = 0;

    for (const row of rows) {
        const registration = buyerRegistrationKey(row.customer_registration);
        if (registration) {
            byRegistration.set(registration, [...(byRegistration.get(registration) ?? []), row]);
            continue;
        }
        const name = buyerNameKey(row);
        if (!name) { unidentified += 1; continue; }
        byName.set(name, [...(byName.get(name) ?? []), row]);
    }

    // Нэрийн бүлэг: тэр нэртэй РД-тэй хүн ганц бол түүнд нийлнэ.
    const registrationsByName = new Map<string, Set<string>>();
    for (const [registration, group] of byRegistration) {
        for (const row of group) {
            const name = buyerNameKey(row);
            if (name) registrationsByName.set(name, (registrationsByName.get(name) ?? new Set()).add(registration));
        }
    }
    for (const [name, group] of [...byName]) {
        const owners = registrationsByName.get(name);
        if (owners?.size !== 1) continue;
        const [registration] = owners;
        byRegistration.get(registration)!.push(...group);
        byName.delete(name);
    }

    const build = (key: string, matchedBy: Buyer['matchedBy'], registration: string | null, group: BuyerContractRow[]): Buyer => {
        const contracts = group.map(toContract).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.id.localeCompare(b.id));
        const live = contracts.filter(contract => contract.state === 'live');
        const dates = live.map(contract => contract.date).filter((date): date is string => !!date).sort();
        const shopUnits = new Map<string, number>();
        for (const contract of live) shopUnits.set(contract.shopId, (shopUnits.get(contract.shopId) ?? 0) + 1);
        // Хамгийн сүүлийн огноотой гэрээний нэрийг харуулна (эрэмбэ аль хэдийн шинээс хуучин).
        const newestFirst = [...group].sort((a, b) => (text(b.contract_date) ?? text(b.order_date) ?? '').localeCompare(text(a.contract_date) ?? text(a.order_date) ?? '') || a.id.localeCompare(b.id));
        const phones = [...new Set(group.flatMap(row => [normalizePhone(row.customer_phone), normalizePhone(row.customer_mobile)]).filter((phone): phone is string => !!phone))];
        return {
            key,
            name: newestFirst.map(displayName).find(Boolean) ?? registration ?? '',
            registration: registration ? text(newestFirst.find(row => buyerRegistrationKey(row.customer_registration))?.customer_registration) : null,
            nameKeys: [...new Set(group.map(buyerNameKey).filter((name): name is string => !!name))],
            matchedBy,
            phones,
            units: live.length,
            cancelled: contracts.filter(contract => contract.state === 'cancelled').length,
            moved: contracts.filter(contract => contract.state === 'moved').length,
            totalValue: live.reduce((sum, contract) => sum + (contract.total ?? 0), 0),
            valueMissing: live.filter(contract => contract.total === null).length,
            firstDate: dates[0] ?? null,
            lastDate: dates.at(-1) ?? null,
            managers: [...new Set(live.map(contract => contract.manager).filter((manager): manager is string => !!manager))],
            shops: [...shopUnits].map(([shopId, units]) => ({ shopId, units })),
            contracts,
        };
    };

    const buyers = [
        ...[...byRegistration].map(([registration, group]) => build(`rd:${registration}`, 'registration', registration, group)),
        ...[...byName].map(([name, group]) => build(`name:${name}`, 'name', null, group)),
    ].sort((a, b) => b.units - a.units || b.totalValue - a.totalValue || a.name.localeCompare(b.name, 'mn') || a.key.localeCompare(b.key));
    return { buyers, unidentified };
}

/** Хайлт: нэр, РД, утас, гэрээний дугаар, тоот. Хоосон хайлт бүгдийг үлдээнэ. */
export function filterBuyers<T extends Buyer>(buyers: readonly T[], options: { search?: string | null; shopId?: string | null; minUnits?: number }): T[] {
    const needle = (options.search ?? '').trim().toLowerCase();
    const digits = needle.replace(/\D/g, '');
    return buyers.filter(buyer => {
        if (options.shopId && !buyer.contracts.some(contract => contract.shopId === options.shopId)) return false;
        if (options.minUnits && buyer.units < options.minUnits) return false;
        if (!needle) return true;
        return buyer.name.toLowerCase().includes(needle)
            || (buyer.registration ?? '').toLowerCase().includes(needle)
            || (digits.length >= 4 && buyer.phones.some(phone => phone.includes(digits)))
            || buyer.contracts.some(contract => (contract.contractNumber ?? '').toLowerCase().includes(needle) || (contract.unit ?? '').toLowerCase() === needle);
    });
}

export function summarizeBuyers(buyers: readonly Buyer[], unidentified: number): BuyerSummary {
    const holders = buyers.filter(buyer => buyer.units > 0);
    return {
        buyers: holders.length,
        repeatBuyers: holders.filter(buyer => buyer.units >= 2).length,
        units: holders.reduce((sum, buyer) => sum + buyer.units, 0),
        multiProject: holders.filter(buyer => buyer.shops.length >= 2).length,
        unidentified,
    };
}

/** CRM харилцагчийн тулгахад хэрэгтэй талбарууд (`customers`). */
export interface BuyerCustomerRow {
    id: string;
    shop_id: string;
    name?: string | null;
    phone?: string | null;
    phone_normalized?: string | null;
    /** Нормчилсон РД (migration 20261207130000); багана байхгүй бол undefined. */
    registration_number?: string | null;
}

export interface BuyerCustomerLink {
    buyerKey: string;
    customerId: string;
    shopId: string;
    name: string | null;
    by: 'registration' | 'phone' | 'name';
}

const registrationOfBuyer = (buyer: Buyer) => (buyer.key.startsWith('rd:') ? buyer.key.slice(3) : null);

/**
 * CRM харилцагч ↔ худалдан авагч (эзэмшигчийн хүсэлт 2026-12-07) — уншихад тулгана, холбоос хадгалахгүй.
 * Харилцагч бүр ихдээ НЭГ худалдан авагчтай:
 *  1. РД тэнцүү — давтагддаггүй тул эцсийн хариу.
 *  2. Утас: тэр дугаартай худалдан авагч ганц бол тэр; хэд хэд бол (гэр бүл) нэр нь таарах ганц нь.
 *  3. Нэр (хоёроос доошгүй үгтэй): тэр нэртэй худалдан авагч ганц бол. Хоёулаа РД-тэй бөгөөд өөр бол өөр хүн — холбохгүй.
 */
export function linkBuyerCustomers(buyers: readonly Buyer[], customers: readonly BuyerCustomerRow[]): BuyerCustomerLink[] {
    const byRegistration = new Map<string, Buyer>();
    const byPhone = new Map<string, Buyer[]>();
    const byName = new Map<string, Buyer[]>();
    for (const buyer of buyers) {
        const registration = registrationOfBuyer(buyer);
        if (registration) byRegistration.set(registration, buyer);
        for (const phone of buyer.phones) byPhone.set(phone, [...(byPhone.get(phone) ?? []), buyer]);
        for (const name of buyer.nameKeys) byName.set(name, [...(byName.get(name) ?? []), buyer]);
    }

    const links: BuyerCustomerLink[] = [];
    for (const customer of customers) {
        const registration = buyerRegistrationKey(customer.registration_number);
        const nameKey = buyerNameKey({ customer_name: customer.name });
        const compatible = (buyer: Buyer) => !registration || !registrationOfBuyer(buyer) || registrationOfBuyer(buyer) === registration;
        let match: { buyer: Buyer; by: BuyerCustomerLink['by'] } | null = null;

        const registered = registration ? byRegistration.get(registration) : undefined;
        if (registered) match = { buyer: registered, by: 'registration' };
        if (!match) {
            const phone = normalizePhone(customer.phone_normalized ?? customer.phone);
            const candidates = (phone ? byPhone.get(phone) ?? [] : []).filter(compatible);
            const named = candidates.length > 1 && nameKey ? candidates.filter(buyer => buyer.nameKeys.includes(nameKey)) : candidates;
            if (named.length === 1) match = { buyer: named[0], by: 'phone' };
        }
        if (!match && nameKey && nameKey.includes(' ')) {
            const candidates = (byName.get(nameKey) ?? []).filter(compatible);
            if (candidates.length === 1) match = { buyer: candidates[0], by: 'name' };
        }
        if (match) links.push({ buyerKey: match.buyer.key, customerId: customer.id, shopId: customer.shop_id, name: text(customer.name), by: match.by });
    }
    return links;
}
