import { Badge } from '@/components/ui/Badge';
import { Money } from '@/components/ui/Money';
import { ContractBalanceLines } from '@/components/contracts/ContractBalanceView';
import { HUB_TYPE_LABEL } from '@/lib/contracts/list-format';
import { contractStatusLabel } from '@/lib/contracts/labels';
import type { BuyerContract } from '@/lib/customers/buyers';

const typeLabel = (type: string | null) => (type && Object.hasOwn(HUB_TYPE_LABEL, type) ? HUB_TYPE_LABEL[type] : type) || '—';

/** «Орон сууц Б1-12»: төрөл, блок, тоот. */
const unitText = (contract: BuyerContract) => [typeLabel(contract.productType), [contract.block, contract.unit].filter(Boolean).join('-')].filter(Boolean).join(' ');

/**
 * Худалдан авагчийн гэрээнүүд — «Худалдан авагч» профайл ба CRM харилцагчийн «Худалдан авалт» хоёрт нэг загвараар.
 * Амьд гэрээнд үлдэгдэл (HUB-ийн төлсөн дүн, санхүүгийн эрхтэйд дараах касс тайлан) — `ContractBalanceLines`.
 */
export function BuyerContractList({ contracts, projectName }: { contracts: BuyerContract[]; projectName?: Map<string, string> }) {
    const hidden = contracts.some(contract => contract.balance?.receiptsState === 'hidden' && contract.balance.remaining !== null);
    return (
        <>
        <ul className="divide-y divide-border rounded-lg border border-border">
            {contracts.map(contract => (
                <li key={contract.id} className={`flex items-start justify-between gap-4 p-3 ${contract.state === 'live' ? '' : 'opacity-60'}`}>
                    <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">
                            {unitText(contract)}
                            {contract.state !== 'live' && <Badge variant={contract.state === 'cancelled' ? 'danger' : 'default'} className="ml-2">{contractStatusLabel(contract.status)}</Badge>}
                            {contract.barter && <Badge variant="warning" className="ml-2">Бартер</Badge>}
                        </p>
                        <p className="text-xs text-muted-foreground">
                            {[
                                projectName?.get(contract.shopId),
                                contract.floor ? `${contract.floor} давхар` : null,
                                contract.model,
                                contract.area !== null ? `${contract.area} м²` : null,
                                contract.manager,
                            ].filter(Boolean).join(' · ') || '—'}
                        </p>
                        <p className="num text-xs text-muted-foreground">
                            {[contract.contractNumber, contract.date ?? 'Огноогүй'].filter(Boolean).join(' · ')}
                        </p>
                    </div>
                    <div className="shrink-0 text-right text-sm">
                        <p className="font-medium text-foreground"><Money value={contract.total} /></p>
                        <ContractBalanceLines balance={contract.balance} paid={contract.paid} />
                    </div>
                </li>
            ))}
        </ul>
        {hidden && (
            <p className="mt-2 text-xs text-muted-foreground">
                Үлдэгдэл ERP-ийн гэрээний жагсаалтын (HUB) огнооны байдлаар. Түүнээс хойших «Касс, харилцахын тайлан»-гийн орлогыг санхүүгийн эрхтэй хэрэглэгч харна.
            </p>
        )}
        </>
    );
}
