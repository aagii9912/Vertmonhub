/**
 * AI хэрэгсэлд олон гэрээ таарсан үеийн сонголт. Нэг гэрээний дугаар нэг захиалагчийн хэд хэдэн байранд байж болох тул
 * (зогсоол + агуулах) дугаараар дахин тодруулах боломжгүй: сонголт бүр байртайгаа, модель `contract_id`-аар сонгоно.
 */
import { contractUnitName, type ContractUnitSource } from '@/lib/contracts/list-format';

export const CONTRACT_CHOICE_FIELDS = 'id, contract_number, customer_name, contract_status, product_type, unit_label, block_name, unit_number, legacy_unit_number';

interface ContractChoiceRow extends ContractUnitSource {
    id: string;
    contract_number?: string | null;
    customer_name?: string | null;
    contract_status?: string | null;
}

/** Бүх мөр нэг дугаартай бол тэр дугаар; үгүй бол null. */
export function sharedContractNumber(rows: ReadonlyArray<Pick<ContractChoiceRow, 'contract_number'>>): string | null {
    const numbers = new Set(rows.map(row => row.contract_number?.trim() || null));
    return rows.length > 1 && numbers.size === 1 ? [...numbers][0] : null;
}

export const contractOption = (row: ContractChoiceRow) => ({
    id: row.id, contract_number: row.contract_number ?? null, unit: contractUnitName(row), customer_name: row.customer_name ?? null, status: row.contract_status ?? null,
});

export function contractChoice(rows: readonly ContractChoiceRow[], limit = 10) {
    const number = sharedContractNumber(rows);
    return {
        error: number
            ? `«${number}» дугаартай ${rows.length} байр байна — аль байрны гэрээ болохыг тодруулж, contract_id-аар сонгоно уу`
            : `${rows.length} гэрээ олдлоо, тодруулна уу`,
        options: rows.slice(0, limit).map(contractOption),
    };
}
