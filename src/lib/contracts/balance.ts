/**
 * Гэрээний үлдэгдэл (эзэмшигчийн шийдвэр 2026-12-15) — уншихад тооцно, гэрээнд, дэвтэрт хэзээ ч бичихгүй. Цэвэр, клиентэд аюулгүй.
 *
 *   үлдэгдэл = гэрээний дүн
 *            − ERP-ийн төлсөн: HUB гэрээний жагсаалтын «Бэлэн төлөлт» (эсвэл хуучин «Нийт төлсөн дүн») + «Бартер», тухайн гэрээг
 *              дурдсан, дүнтэй хамгийн сүүлийн файлын огноо D-гоор (`latestHubRowsByContract`; хэсэгчилсэн файл бусдын D-г хөдөлгөхгүй)
 *            − D-ээс ХОЙШ (D өөрөө орохгүй — тэр өдрийн орлого ERP-ийн дүнд орсон гэж үзнэ) «Касс, харилцахын тайлан»-д энэ
 *              гэрээнд тулгагдсан орлого (санхүүгийн эрхтэй хэрэглэгчид л; `effectiveCashReport`-ын давхцлын дүрмээр).
 *
 * Касс тайланг дангаар нь гэрээний дүнгээс хасахгүй: тайлан зөвхөн оруулсан долоо хоногуудыг хамардаг тул өмнө нь төлсөн хүн
 * өртэй харагдана; ERP-ийн төлсөн дүн дээр D-ээс өмнөх орлогыг нэмбэл давхар тоологдоно.
 *
 * Тодорхойгүй бол «—», хэзээ ч 0 биш: HUB-д төлсөн дүн алга эсвэл гэрээний дүн алга. Касс тайлан D-ээс хойш хамраагүй өдөртэй
 * бол тэр өдрүүдийн орлого үл мэдэгдэх тул үлдэгдэл дээд хязгаар («≤»); хамарсан сүүлийн өдөр нь `asOf`. Тулгагдаагүй
 * («Гэрээгүй») орлого хэний ч үлдэгдлийг бууруулахгүй. Сөрөг үлдэгдэл = илүү төлөлт (хасахгүй, нуухгүй).
 */
import { effectiveCashReport, shiftDay, type CashRange, type CashReportFile, type EffectiveCashReport } from '@/lib/finance/cash-report';

/** HUB файлын нэг гэрээний дүн, тэр файлын огноогоор. */
export interface HubPaidPoint { asOf: string; cash: number | null; barter: number | null }

/** D-ээс хойших касс тайлангийн байдал: орсон / санхүүгийн эрхгүй / төсөлд (эсвэл D-ээс хойш) тайлан алга. */
export type BalanceReceiptsState = 'included' | 'hidden' | 'none';

export interface ContractBalance {
    total: number | null;
    /** HUB файлын огноо D; null = энэ гэрээний төлсөн дүн HUB-д алга. */
    paidAsOf: string | null;
    paidCash: number | null;
    /** «Бартер» (багана байхгүй файлд null — 0 гэж тооцно). */
    paidBarter: number | null;
    receiptsState: BalanceReceiptsState;
    /** D-ээс хойш касс тайланд энэ гэрээнд орсон орлого (`included` үед). */
    receipts: { amount: number; count: number; from: string; to: string; gaps: CashRange[] } | null;
    /** null = тодорхойгүй. Сөрөг = илүү төлсөн. */
    remaining: number | null;
    /** Үлдэгдэл ямар өдрийн байдлаар (D эсвэл касс тайлангийн хамарсан сүүлийн өдөр). */
    asOf: string | null;
    /** D-ээс хойш касс тайлан хамраагүй өдөр бий — бодит үлдэгдэл үүнээс бага байж болно. */
    upperBound: boolean;
    /** Тодорхойгүйн шалтгаан. */
    missing: 'paid' | 'total' | null;
}

const cents = (value: number) => Math.round(value * 100);

/**
 * Нэг гэрээний үлдэгдэл. `cash` = D+1..өнөөдрийн үр дүнтэй касс тайлан (`effectiveCashReport`); `'hidden'` = санхүүгийн
 * эрхгүй, null = төсөлд касс тайлан алга.
 */
export function contractBalance(input: {
    contractId: string;
    total: number | null;
    hub: HubPaidPoint | null;
    cash: EffectiveCashReport | 'hidden' | null;
    today: string;
}): ContractBalance {
    const base: ContractBalance = {
        total: input.total, paidAsOf: null, paidCash: null, paidBarter: null, receiptsState: input.cash === 'hidden' ? 'hidden' : 'none',
        receipts: null, remaining: null, asOf: null, upperBound: false, missing: null,
    };
    if (!input.hub || input.hub.cash === null) return { ...base, missing: 'paid' };
    const paid = { ...base, paidAsOf: input.hub.asOf, paidCash: input.hub.cash, paidBarter: input.hub.barter };
    if (input.total === null) return { ...paid, missing: 'total' };
    const settled = cents(input.hub.cash) + cents(input.hub.barter ?? 0);
    const atHub = { ...paid, remaining: (cents(input.total) - settled) / 100, asOf: input.hub.asOf };
    const report = input.cash;
    if (report === null || report === 'hidden' || report.through === null || report.coveredDays === 0 || input.hub.asOf >= input.today) return atHub;

    const rows = report.rows.filter(row => row.contractId === input.contractId);
    const amount = rows.reduce((sum, row) => sum + cents(row.amount), 0);
    const to = report.coveredTo!;
    // Хамарсан сүүлийн өдрөөс өмнөх завсар л үлдэгдлийг дээд хязгаар болгоно; түүнээс хойших өдрүүд = «тэр өдрийн байдлаар».
    const gaps = report.gaps.filter(gap => gap.from < to);
    return {
        ...atHub,
        receiptsState: 'included',
        receipts: { amount: amount / 100, count: rows.length, from: report.range.from, to, gaps },
        remaining: (cents(input.total) - settled - amount) / 100,
        asOf: to,
        upperBound: gaps.length > 0,
    };
}

export interface BalanceContract { id: string; total: number | null; live: boolean }

/** Үлдэгдэл тооцох гэрээ: цуцлаагүй, «Тоот шилжсэн» биш (мөнгө нь шинэ гэрээнд шилжсэн) — «Худалдан авагч»-ийн «Авсан»-тай ижил. */
export const hasBalance = (status: string | null | undefined) => status !== 'cancelled' && status !== 'transferred';

/**
 * Төслийн гэрээнүүдийн үлдэгдэл: HUB-ийн гэрээ бүрийн дүн (`hub`, огноотой) ба касс тайлангийн файлууд (`cashFiles`;
 * `'hidden'` = эрхгүй, null = файлгүй). D бүрээр үр дүнтэй тайланг нэг удаа тооцно. Зөвхөн амьд гэрээнд.
 */
export function contractBalances(input: {
    contracts: readonly BalanceContract[];
    hub: ReadonlyMap<string, HubPaidPoint>;
    cashFiles: readonly CashReportFile[] | 'hidden' | null;
    today: string;
}): Map<string, ContractBalance> {
    const reports = new Map<string, EffectiveCashReport | 'hidden' | null>();
    const reportFor = (asOf: string | undefined) => {
        if (input.cashFiles === 'hidden') return 'hidden' as const;
        if (!input.cashFiles?.length || !asOf || asOf >= input.today) return null;
        if (!reports.has(asOf)) reports.set(asOf, effectiveCashReport(input.cashFiles, { from: shiftDay(asOf, 1), to: input.today }, input.today));
        return reports.get(asOf)!;
    };
    const result = new Map<string, ContractBalance>();
    for (const contract of input.contracts) {
        if (!contract.live) continue;
        const hub = input.hub.get(contract.id) ?? null;
        result.set(contract.id, contractBalance({ contractId: contract.id, total: contract.total, hub, cash: reportFor(hub?.asOf), today: input.today }));
    }
    return result;
}

export interface BalanceTotal {
    /** Үлдэгдэл нь мэдэгдэх гэрээнүүдийн нийлбэр (илүү төлөлт хасагдана). */
    remaining: number;
    known: number;
    /** Үлдэгдэл тодорхойгүй амьд гэрээ — > 0 бол нийлбэр бүрэн биш. */
    unknown: number;
    upperBound: boolean;
    asOfFrom: string | null;
    asOfTo: string | null;
}

/** Хүний (худалдан авагчийн) нийт үлдэгдэл: амьд гэрээнүүдийн. Амьд гэрээгүй бол null. */
export function sumBalances(balances: ReadonlyArray<ContractBalance | null | undefined>): BalanceTotal | null {
    const list = balances.filter((item): item is ContractBalance => !!item);
    if (!list.length) return null;
    const known = list.filter(item => item.remaining !== null);
    const dates = known.map(item => item.asOf!).sort();
    return {
        remaining: known.reduce((sum, item) => sum + cents(item.remaining!), 0) / 100,
        known: known.length,
        unknown: list.length - known.length,
        upperBound: known.some(item => item.upperBound),
        asOfFrom: dates[0] ?? null,
        asOfTo: dates.at(-1) ?? null,
    };
}
