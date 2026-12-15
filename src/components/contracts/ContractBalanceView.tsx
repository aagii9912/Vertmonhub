import type * as React from 'react';
import { Money } from '@/components/ui/Money';
import { cashDate, cashRangeText } from '@/lib/finance/cash-report';
import type { BalanceTotal, ContractBalance } from '@/lib/contracts/balance';

/**
 * Гэрээний үлдэгдлийн бичвэр (`lib/contracts/balance.ts`) — «Худалдан авагч», CRM «Худалдан авалт», гэрээний дэлгэрэнгүй
 * гурвуулаа нэг загвараар. Тодорхойгүйг «—», хэзээ ч 0₮ биш; касс тайлан хамраагүй өдөртэй бол «≤».
 */

/** «Үлдэгдэл» эсвэл «Илүү төлсөн» шошго ба дүн. */
export function remainingLabel(remaining: number) {
    return remaining < 0 ? 'Илүү төлсөн' : 'Үлдэгдэл';
}

/** Нэг гэрээний үлдэгдэл, задаргаатай (жижиг, баруун талд). `paid` = хуучин «Төлсөн» (HUB-д дүн алга үед). */
export function ContractBalanceLines({ balance, paid }: { balance: ContractBalance | null | undefined; paid: number | null }) {
    if (!balance) return <p className="text-xs text-muted-foreground">Төлсөн: <Money value={paid} /></p>;
    if (balance.missing === 'paid') {
        return (
            <>
                <p className="text-xs text-muted-foreground">Төлсөн: <Money value={paid} /></p>
                <p className="text-xs text-muted-foreground" title="HUB гэрээний жагсаалтад энэ гэрээний «Бэлэн төлөлт» алга">Үлдэгдэл: —</p>
            </>
        );
    }
    return (
        <>
            <p className="text-xs text-muted-foreground">
                Төлсөн (ERP {cashDate(balance.paidAsOf!)}): <Money value={balance.paidCash} />
                {(balance.paidBarter ?? 0) > 0 && <> + бартер <Money value={balance.paidBarter} /></>}
            </p>
            {balance.receipts && (
                <p className="text-xs text-muted-foreground">
                    Касс {cashRangeText({ from: balance.receipts.from, to: balance.receipts.to })}: <Money value={balance.receipts.amount} />
                </p>
            )}
            <RemainingLine balance={balance} />
        </>
    );
}

function RemainingLine({ balance }: { balance: ContractBalance }) {
    if (balance.remaining === null) return <p className="text-xs text-muted-foreground" title="Гэрээний дүн бүртгэгдээгүй">Үлдэгдэл: —</p>;
    const over = balance.remaining < 0;
    return (
        <p className={`text-xs font-medium ${over ? 'text-status-pending' : 'text-foreground'}`} title={balance.upperBound ? upperBoundNote(balance) : undefined}>
            {remainingLabel(balance.remaining)}: {balance.upperBound && '≤ '}<Money value={Math.abs(balance.remaining)} />
            <span className="ml-1 font-normal text-muted-foreground">({cashDate(balance.asOf!)})</span>
        </p>
    );
}

/** «≤»-ийн тайлбар: касс тайлан хамраагүй өдрүүд. */
export function upperBoundNote(balance: ContractBalance): string {
    const gaps = balance.receipts?.gaps ?? [];
    return `Касс тайлан ${gaps.map(cashRangeText).join(', ')}-ийг хамраагүй — тэр өдрүүдэд төлсөн бол үлдэгдэл үүнээс бага.`;
}

/** Хүний нийт үлдэгдэл (амьд гэрээнүүд). */
export function BalanceTotalText({ total, compact = false }: { total: BalanceTotal | null | undefined; compact?: boolean }) {
    if (!total || total.known === 0) return <span className="text-muted-foreground">—</span>;
    const over = total.remaining < 0;
    return (
        <span className={over ? 'text-status-pending' : undefined} title={balanceTotalNote(total) ?? undefined}>
            {over && !compact && 'Илүү төлсөн '}
            {total.upperBound && total.unknown === 0 && '≤ '}
            <Money value={Math.abs(total.remaining)} compact={compact} />
            {over && compact && ' илүү'}
            {total.unknown > 0 && '+'}
        </span>
    );
}

/** Нийт үлдэгдлийн тайлбар: огноо, тодорхойгүй гэрээ, «≤». */
export function balanceTotalNote(total: BalanceTotal): string | null {
    if (total.known === 0) return null;
    const parts = [`${total.asOfFrom === total.asOfTo ? cashDate(total.asOfTo!) : cashRangeText({ from: total.asOfFrom!, to: total.asOfTo! })}-ний байдлаар`];
    if (total.unknown > 0) parts.push(`${total.unknown} гэрээний үлдэгдэл тодорхойгүй (HUB-д төлсөн дүн эсвэл гэрээний дүн алга) — нийт нь бүрэн биш («+»)`);
    if (total.upperBound) parts.push('касс тайлан зарим өдрийг хамраагүй — бодит үлдэгдэл бага байж болно («≤»)');
    return parts.join('; ');
}

/** Гэрээний дэлгэрэнгүйн «Үлдэгдэл» самбарын агуулга: задаргаа мөр мөрөөр. */
export function ContractBalanceBreakdown({ balance, finance }: { balance: ContractBalance; finance: boolean }) {
    const row = (label: React.ReactNode, value: React.ReactNode, className = 'text-foreground') => (
        <>
            <span className="text-muted-foreground">{label}</span>
            <span className={`num text-right ${className}`}>{value}</span>
        </>
    );
    const notes: string[] = [];
    if (balance.missing === 'total') notes.push('Гэрээний дүн бүртгэгдээгүй тул үлдэгдэл тодорхойгүй.');
    if (balance.receiptsState === 'hidden') notes.push('Файлын огнооноос хойших «Касс, харилцахын тайлан»-гийн орлогыг санхүүгийн эрхтэй хэрэглэгч харна.');
    if (balance.receiptsState === 'none' && finance && balance.remaining !== null) notes.push(`${cashDate(balance.paidAsOf!)}-ээс хойших касс тайлан ороогүй.`);
    if (balance.upperBound) notes.push(upperBoundNote(balance));
    return (
        <div className="flex flex-col gap-2">
            <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-[12.5px]">
                {row('Гэрээний дүн', <Money value={balance.total} />)}
                {row(`Бэлэн төлөлт (ERP ${cashDate(balance.paidAsOf!)})`, <Money value={balance.paidCash} />)}
                {balance.paidBarter !== null && row('Бартер', <Money value={balance.paidBarter} />)}
                {balance.receipts && row(
                    `Касс ${cashRangeText({ from: balance.receipts.from, to: balance.receipts.to })} (${balance.receipts.count} гүйлгээ)`,
                    <Money value={balance.receipts.amount} />,
                )}
                {balance.remaining === null
                    ? row('Үлдэгдэл', '—', 'font-medium text-foreground')
                    : row(
                        `${remainingLabel(balance.remaining)} (${cashDate(balance.asOf!)})`,
                        <>{balance.upperBound && '≤ '}<Money value={Math.abs(balance.remaining)} /></>,
                        balance.remaining < 0 ? 'font-medium text-status-pending' : 'font-medium text-foreground',
                    )}
            </div>
            {notes.map(note => <p key={note} className="text-xs text-muted-foreground">{note}</p>)}
        </div>
    );
}
