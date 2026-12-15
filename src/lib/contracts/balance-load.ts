/**
 * Гэрээний үлдэгдлийн уншилт (`balance.ts`-ийн дүрэм): нэг төслийн HUB импортууд (гэрээ бүрийн сүүлийн дүн, өөрийн огноотой)
 * ба «Касс, харилцахын тайлан»-гийн файлууд. Юу ч бичихгүй. Тулгалт гэрээний байрны бүх гэрээнээс хамаардаг
 * (`pairUnitRows`) тул `contracts` нь төслийн БҮХ гэрээ (цуцалсан ч) байх ёстой; үлдэгдэл зөвхөн амьдад (`hasBalance`).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { ubDateStr } from '@/lib/utils/date';
import { fetchAllRows } from '@/lib/utils/pagination';
import { loadCashReportFiles } from '@/lib/finance/cash-report-load';
import { latestHubRowsByContract, type HubPaidContract } from './list-import';
import { loadStoredHubFiles } from './hub-amounts-load';
import { contractBalances, hasBalance, type ContractBalance, type HubPaidPoint } from './balance';

export interface BalanceSourceContract extends HubPaidContract { total_price?: number | string | null }
export const BALANCE_CONTRACT_COLUMNS = 'id, product_type, unit_label, contract_status, contract_date, order_date, total_price';

const amount = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
};

/**
 * Төслийн амьд гэрээ бүрийн үлдэгдэл. `withCash` = санхүүгийн эрх (`hasFinanceAccess`): үгүй бол D-ээс хойших касс
 * тайланг уншихгүй (`receiptsState: 'hidden'`). Касс тайлангийн хүснэгт алга (migration ороогүй) бол тайлангүй адил.
 */
export async function loadContractBalances(
    db: SupabaseClient, shopId: string, contracts: readonly BalanceSourceContract[], options: { withCash: boolean; today?: string },
): Promise<Map<string, ContractBalance>> {
    const today = options.today ?? ubDateStr();
    const hubFiles = await loadStoredHubFiles(db, shopId);
    const latest = hubFiles.length ? latestHubRowsByContract(hubFiles, contracts, row => row.paidTotal !== null) : null;
    const hub = new Map<string, HubPaidPoint>();
    for (const [id, row] of latest?.byContract ?? []) {
        hub.set(id, { asOf: latest!.asOfByContract.get(id)!, cash: row.paidTotal, barter: row.barterTotal ?? null });
    }
    const dates = [...hub.values()].map(point => point.asOf).sort();
    const cashFiles = !options.withCash ? 'hidden' as const
        : dates.length && dates[0] < today ? await loadCashReportFiles(db, shopId, { range: { from: dates[0], to: today } }) : null;
    return contractBalances({
        contracts: contracts.map(contract => ({ id: contract.id, total: amount(contract.total_price), live: hasBalance(contract.contract_status) })),
        hub,
        cashFiles,
        today,
    });
}

/** Нэг гэрээний үлдэгдэл: тулгалтад төслийн бүх гэрээг уншина. Гэрээ амьд биш бол null. */
export async function loadContractBalance(db: SupabaseClient, shopId: string, contractId: string, options: { withCash: boolean; today?: string }): Promise<ContractBalance | null> {
    const contracts = await fetchAllRows<BalanceSourceContract>((from, to) => db.from('property_contracts').select(BALANCE_CONTRACT_COLUMNS)
        .eq('shop_id', shopId).is('deleted_at', null).order('id').range(from, to));
    return (await loadContractBalances(db, shopId, contracts, options)).get(contractId) ?? null;
}
