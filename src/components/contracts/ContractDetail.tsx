'use client';

import React, { useMemo, useRef, useState } from 'react';
import { userCanWrite } from '@/lib/rbac';
import Link from 'next/link';
import { ArrowLeft, ArrowLeftRight, Ban, CalendarPlus, Download, Plus, Check, Loader2, X, FileText, Phone, Pencil, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { formatMNT, formatMNTShort } from '@/lib/utils/currency';
import { formatShortDate, formatTime, ubDateStr } from '@/lib/utils/date';
import { usePageTitle } from '@/lib/navigation/pageTitle';
import {
    useContract, useContractBalance, useContractTransfers, usePayments, useAddPayment, useUpdatePayment, useSetContractOrderDate, useContractManagerOptions, useSetContractManager, useSetContractBarter,
    type ContractRow, type PaymentRow,
} from '@/hooks/useContracts';
import { useDashboardMode } from '@/hooks/useDashboardMode';
import { CONTRACT_STATUS_META, CONTRACT_TRANSFER_KIND_META, PAYMENT_STATUS_META, PAYMENT_METHOD_LABEL, contractChannelLabel } from '@/lib/contracts/labels';
import { isTransferableContract, latestTransferDate, summarizeContractTransfers } from '@/lib/contracts/transfer';
import { isBarterChannel } from '@/lib/contracts/barter';
import { HUB_STATUS_LABEL, contractRefLabel, contractUnitName, contractUnitNumber } from '@/lib/contracts/list-format';
import { useAuth } from '@/contexts/AuthContext';
import { ContractTransferDialog } from '@/components/contracts/ContractTransferDialog';
import { ContractStatusDialog, canCancelContract, type ContractStatusChange } from '@/components/contracts/ContractStatusDialog';
import type { ContractTransfer } from '@/types/property';
import { useLeadDetail } from '@/hooks/useLeads';
import { DashboardApiError } from '@/lib/api/dashboardFetch';
import { parseLocalDate } from '@/lib/dashboard/director';
import { Panel, Pill, Progress, Skeleton, Avatar, GhostButton } from '@/components/dashboard/v2/primitives';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { confirmToast } from '@/components/ui/Toast';
import { EntityAttachments } from '@/components/dashboard/EntityAttachments';
import { ContractBalanceBreakdown } from '@/components/contracts/ContractBalanceView';
import { useRegisterAiContext } from '@/lib/ai/context';
import { useReferralSources, useSetContractReferral } from '@/hooks/useReferralSources';
import { REFERRAL_FIELD_LABEL, isActiveReferral, referralOptionLabel } from '@/lib/sales/referral-sources';

const RECEIPT_KIND_LABEL = { advance: 'Урьдчилгаа', installment: 'Хуваарьт төлөлт', other: 'Бусад төлбөр' };
/** `mutate_contract_payment` зөвхөн идэвхтэй, хаагдсан гэрээнд төлбөр бүртгэнэ (цуцалсан, «Тоот шилжсэн»-д татгалзана). */
const PAYABLE_CONTRACT_STATUSES = new Set(['active', 'closed']);

/**
 * Гэрээний дэлгэрэнгүй — бүтэн хуудас (мокап 5).
 * Зүүн: ерөнхий мэдээлэл, төлбөрийн график (+ бүртгэх). Баруун: явц, эзэмшигчийн түүх, хавсралт, түүх.
 * Төлбөр бүртгэх үйлдлүүд зөвхөн `contracts` модульд бичих эрхтэй хэрэглэгчид харагдана
 * (сервер дахин шалгана); хуваарь ачаалж чадаагүй үед «оруулаагүй» гэж харуулахгүй.
 * «Цуцлах» / «Сэргээх» (PATCH `contract_status`) мөн бичих эрхтэй хэрэглэгчид, баталгаажуулсны дараа; хязгаарлагдсан
 * менежерт зөвхөн өөрийн гэрээнд (сервер бусдын гэрээнд 404 буцаадаг).
 */
export function ContractDetail({ id }: { id: string }) {
    const { user } = useAuth();
    // ContractsPage-тай ижил дүрэм (серверийн requireModuleWrite('contracts')-тэй тохирно).
    const canWrite = userCanWrite(user, 'contracts');
    // Менежерийг зөвхөн хязгааргүй хэрэглэгч солино (сервер хязгаарлагдсан менежерт 403 буцаана) — «Excel импорт»-той ижил шалгуур.
    const { data: mode } = useDashboardMode();
    const canEditManager = canWrite && mode?.isManager === false;
    const { data, isError, error, isFetching, refetch } = useContract(id);
    const c = data?.contract;
    usePageTitle(c?.contract_number ? c.contract_number : 'Гэрээ');
    useRegisterAiContext(c ? { type: 'contract', id: c.id, label: contractRefLabel(c) || c.customer_name || 'Гэрээ' } : null);
    // Үлдэгдэл: HUB-ийн «Бэлэн төлөлт» (+ бартер) ба түүнээс хойших касс тайлан — гэрээнд бичигдэхгүй, уншихад тооцно.
    const balanceQuery = useContractBalance(id);
    const hubBalance = balanceQuery.data?.balance;
    const paymentsQuery = usePayments(id);
    const pay = paymentsQuery.data;
    const payments = useMemo(() => (pay?.payments ?? []).slice().sort((a, b) => a.installment_number - b.installment_number), [pay]);
    // Төлсөн дүнг ERP хөтөлдөг гэрээнд (ERP экспорт, HUB импорт, AI) өмнө төлсөн дүн байхгүй: таахгүй, төлбөр бүртгэхгүй.
    const paidKnown = c?.paid_amount !== null && c?.paid_amount !== undefined;
    // Хуваарь амжилттай уншигдсан үед л шинэ мөр нэмнэ — алдаатай үед байгаа төлбөрийг дахин оруулахгүй.
    // Зөвхөн идэвхтэй, хаагдсан гэрээнд төлбөр бүртгэнэ (цуцалсныг сервер татгалзана) — товч ч харуулахгүй.
    const canRecordPayments = canWrite && PAYABLE_CONTRACT_STATUSES.has(c?.contract_status ?? '');
    const canAddPayment = canRecordPayments && paidKnown && !!pay && !paymentsQuery.isError;
    const { data: leadDetail } = useLeadDetail(c?.lead_id ?? null);
    const { data: transferData, isError: transfersFailed } = useContractTransfers(id);
    const transfers = useMemo(() => transferData?.transfers ?? [], [transferData]);
    const [adding, setAdding] = useState(false);
    const showAddRow = adding && canAddPayment;
    const [transferring, setTransferring] = useState(false);
    // Хаах үед цонхны бичвэр солигдохгүйн тулд үйлдлийг нээх үед тогтооно.
    const [statusDialog, setStatusDialog] = useState<{ open: boolean; change: ContractStatusChange }>({ open: false, change: 'cancel' });

    if (!c) {
        if (isError) return <ContractLoadError error={error} retrying={isFetching} onRetry={() => void refetch()} />;
        return <div className="grid gap-4 xl:grid-cols-3"><div className="flex flex-col gap-4 xl:col-span-2"><Skeleton className="h-40" /><Skeleton className="h-64" /></div><Skeleton className="h-80" /></div>;
    }

    const st = CONTRACT_STATUS_META[c.contract_status] ?? { label: c.contract_status, tone: 'neutral' as const };
    const cancelled = c.contract_status === 'cancelled';
    // PATCH-ийн хүрээтэй ижил: хязгааргүй хэрэглэгч бүх гэрээг, хязгаарлагдсан менежер зөвхөн өөрийн нэр дээрхийг (горим ачаалтал нуух).
    const canChangeStatus = canWrite && !!mode && (mode.isManager === false || (!!mode.managerName && mode.managerName === c.sales_manager));
    const total = c.total_price || 0;
    const paid = c.paid_amount || 0;
    const balance = c.balance ?? Math.max(0, total - paid);
    const paidPct = total > 0 ? Math.round((paid / total) * 100) : 0;
    const now = new Date();
    const nextDue = payments.find((p) => p.status !== 'paid' && p.status !== 'cancelled');
    const schedTotal = payments.reduce((t, p) => t + Number(p.amount || 0), 0);
    const schedPaid = payments.reduce((t, p) => t + Number(p.paid_amount || 0), 0);
    const customer = c.customer_name || [c.customer_last_name, c.customer_first_name].filter(Boolean).join(' ') || '—';
    const phone = c.customer_phone || c.customer_mobile || null;
    const genLink = `/dashboard/contracts/generate?${new URLSearchParams({ buyerName: customer, buyerPhone: phone || '', buyerRegister: c.customer_registration || '', propertyName: [c.block_name ? `${c.block_name} блок` : '', c.unit_number || ''].filter(Boolean).join(' '), propertyFloor: c.floor || '', propertyRooms: c.rooms ? String(c.rooms) : '', propertySizeSqm: c.contracted_area ? String(c.contracted_area) : '', price: total ? String(total) : '', pricePerSqm: c.price_per_sqm ? String(c.price_per_sqm) : '', downPayment: c.prepayment_due ? String(c.prepayment_due) : '' }).toString()}`;

    return (
        <div className="flex flex-col gap-4">
            {/* Гарчгийн мөр */}
            <div className="flex flex-wrap items-center gap-2">
                <Link href="/dashboard/contracts" className="inline-flex h-[30px] items-center gap-1 rounded-md px-2 text-[12.5px] text-muted-foreground hover:bg-surface-2 hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Гэрээ</Link>
                <span className="mono-label text-[16px] font-semibold text-foreground">{c.contract_number || contractUnitName(c) || '—'}</span>
                {c.contract_number && contractUnitName(c) && <span className="mono-label text-[13px] text-fg-2">{contractUnitName(c)}</span>}
                <Pill tone={st.tone}>{st.label}</Pill>
                {c.contract_date && <span className="mono-label text-[12px] text-muted-foreground">{formatShortDate(c.contract_date)}</span>}
                <div className="ml-auto flex flex-wrap items-center gap-2">
                    <Link href={genLink} className="inline-flex h-[30px] items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 text-[12.5px] font-medium text-foreground hover:bg-surface-2 focus-ring"><Download className="h-4 w-4" /> PDF татах</Link>
                    {canWrite && isTransferableContract(c.contract_status) && (
                        <button type="button" onClick={() => setTransferring(true)} className="inline-flex h-[30px] items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 text-[12.5px] font-medium text-foreground hover:bg-surface-2 focus-ring"><ArrowLeftRight className="h-4 w-4" /> Гэрээ шилжүүлэх</button>
                    )}
                    {canChangeStatus && (cancelled ? (
                        <button type="button" onClick={() => setStatusDialog({ open: true, change: 'restore' })} className="inline-flex h-[30px] items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 text-[12.5px] font-medium text-foreground hover:bg-surface-2 focus-ring"><RotateCcw className="h-4 w-4" /> Сэргээх</button>
                    ) : canCancelContract(c.contract_status) && (
                        <button type="button" onClick={() => setStatusDialog({ open: true, change: 'cancel' })} className="inline-flex h-[30px] items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 text-[12.5px] font-medium text-status-danger hover:bg-status-danger-soft focus-ring"><Ban className="h-4 w-4" /> Цуцлах</button>
                    ))}
                    {canAddPayment && <button type="button" onClick={() => setAdding(true)} className="inline-flex h-[30px] items-center gap-1.5 rounded-md bg-brand px-2.5 text-[12.5px] font-medium text-brand-fg hover:bg-brand-hover focus-ring"><Plus className="h-4 w-4" /> Төлбөр бүртгэх</button>}
                </div>
            </div>

            {cancelled && (
                <Alert variant="danger" role="status" aria-live="polite">
                    <p className="font-medium">Энэ гэрээ цуцлагдсан</p>
                    <p>Гэрээний тоо, дүн төлөвлөгөөний биелэлт, тайлангуудад тооцогдохгүй, шинэ төлбөр бүртгэхгүй. Бүртгэсэн төлбөр, график (хугацаа хэтэрсэн хуваарь ч) хэвээр.{canChangeStatus ? ' Андуурч цуцалсан бол «Сэргээх» дарна уу.' : ''}</p>
                </Alert>
            )}

            <div className="grid gap-4 xl:grid-cols-3">
                <div className="flex min-w-0 flex-col gap-4 xl:col-span-2">
                    <Panel title="Ерөнхий" bodyClassName="grid grid-cols-2 gap-x-6 gap-y-3 p-4 md:grid-cols-3">
                        <F label="Харилцагч">{c.lead_id ? <Link href={`/dashboard/leads?lead=${c.lead_id}`} className="text-brand-strong hover:underline">{customer}</Link> : customer}</F>
                        <F label="Нэр">{c.customer_first_name || <span className="text-muted-foreground">—</span>}</F>
                        <F label="Овог">{c.customer_last_name || <span className="text-muted-foreground">—</span>}</F>
                        <F label="Утас"><span className="mono-label">{phone || '—'}</span>{phone && <a href={`tel:${phone.replace(/\D/g, '')}`} className="ml-1 inline-flex text-brand-strong" aria-label="Залгах"><Phone className="h-3.5 w-3.5" /></a>}</F>
                        <F label="Регистр"><span className="mono-label">{c.customer_registration || '—'}</span></F>
                        <F label="Блок / Тоот"><span className="mono-label">{[c.block_name, contractUnitNumber(c)].filter(Boolean).join(' / ') || '—'}</span></F>
                        {/* ERP-ийн файлд шарлуулсан «Төлөв», «Тоот», «Загвар» жагсаалтад гарахгүй — зөвхөн энд (эзэмшигчийн шийдвэр 2026-11-15). */}
                        <F label="Загвар">{c.model || <span className="text-muted-foreground">—</span>}</F>
                        <F label="Төлөв (ERP)">{c.contract_status && Object.hasOwn(HUB_STATUS_LABEL, c.contract_status) ? HUB_STATUS_LABEL[c.contract_status as keyof typeof HUB_STATUS_LABEL] : st.label}</F>
                        <F label="Байр">{[c.unit_type || (c.rooms ? `${c.rooms} өрөө` : null), c.contracted_area ? `${c.contracted_area} м²` : null, c.floor ? `${c.floor}-р давхар` : null].filter(Boolean).join(' · ') || '—'}</F>
                        <F label="Менежер" wrap><ManagerField contract={c} canEdit={canEditManager} /></F>
                        <F label={REFERRAL_FIELD_LABEL} wrap><ReferralField contract={c} canEdit={canWrite} /></F>
                        <F label="Захиалга өгсөн огноо" wrap><OrderDateField contract={c} canWrite={canWrite} /></F>
                        <F label="Нийт үнэ"><span className="num font-medium">{formatMNT(c.total_price)}</span></F>
                        <F label="Урьдчилгаа"><span className="num">{c.prepayment_percent ? `${c.prepayment_percent}%` : c.prepayment_condition || '—'}{c.prepayment_due ? ` · ${formatMNT(c.prepayment_due)}` : ''}</span></F>
                        <F label="Урьдчилгаа төлсөн"><span className="num">{c.prepayment_paid === null || c.prepayment_paid === undefined ? '—' : formatMNT(c.prepayment_paid)}</span></F>
                        <F label="Захиалгын нөхцөл">{c.payment_condition || <span className="text-muted-foreground">—</span>}</F>
                        <F label="Төлбөр хоцролт"><OverdueAmount contract={c} /></F>
                        {/* «Суваг» (2026-12-08): гэрээ үүсгэхэд л сонгогдоно, энд зөвхөн харагдана (PATCH хүлээж авахгүй). */}
                        <F label="Суваг">{contractChannelLabel(c.contract_channel) ?? <span className="text-muted-foreground">—</span>}</F>
                        <F label="Бартер тэмдэг" wrap><BarterField contract={c} canEdit={canEditManager} /></F>
                    </Panel>

                    <Panel title="Төлбөрийн график" sub={payments.length ? `${payments.length} төлөлт` : undefined}>
                        {pay && paymentsQuery.isError && <Alert variant="warning" className="m-3 w-auto">
                            Төлбөрийн мэдээллийг шинэчилж чадсангүй. Өмнө ачаалсан мэдээлэл харагдаж байна.
                            <div><Button size="sm" variant="secondary" disabled={paymentsQuery.isFetching} onClick={() => void paymentsQuery.refetch()}>Дахин оролдох</Button></div>
                        </Alert>}
                        {!pay ? (
                            paymentsQuery.isError ? (
                                <div className="p-4">
                                    <Alert variant="danger">
                                        <p>Төлбөрийн графикийг ачаалж чадсангүй. Хуваарь хоосон гэсэн үг биш — дахин оролдоно уу.</p>
                                        <div><Button size="sm" variant="secondary" disabled={paymentsQuery.isFetching} onClick={() => void paymentsQuery.refetch()}>Дахин оролдох</Button></div>
                                    </Alert>
                                </div>
                            ) : (
                                <div className="flex flex-col gap-2 p-4" aria-busy="true" aria-label="Төлбөрийн график ачаалж байна">
                                    {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-8" />)}
                                </div>
                            )
                        ) : payments.length === 0 && !showAddRow ? (
                            <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
                                <div className="text-[13px] font-medium text-foreground">Төлбөрийн график оруулаагүй</div>
                                {paidKnown ? canAddPayment && <>
                                    <p className="max-w-sm text-[12.5px] text-muted-foreground">Урьдчилгаа болон сар бүрийн төлөлтийг энд бүртгэвэл захирлын самбар авлага, хоцролтыг автоматаар харуулна.</p>
                                    <button type="button" onClick={() => setAdding(true)} className="inline-flex h-[30px] items-center gap-1.5 rounded-md bg-brand px-3 text-[12.5px] font-medium text-brand-fg hover:bg-brand-hover focus-ring"><Plus className="h-4 w-4" /> Төлбөр бүртгэх</button>
                                </> : <p className="max-w-sm text-[12.5px] text-muted-foreground">Энэ гэрээний өмнө төлсөн дүн тодорхойгүй (төлсөн дүнг ERP хөтөлдөг). Төлсөн дүнтэй гэрээний экспорт орсны дараа төлбөр бүртгэнэ.</p>}
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-[12.5px]">
                                    <thead>
                                        <tr className="h-8 bg-surface-2 text-xs font-medium tracking-[0.03em] text-muted-foreground">
                                            <th className="w-12 px-3 text-left font-medium">#</th>
                                            <th className="px-2 text-left font-medium">Огноо</th>
                                            <th className="px-2 text-right font-medium">Дүн</th>
                                            <th className="px-2 text-right font-medium">Төлсөн</th>
                                            <th className="px-2 text-left font-medium">Төлөв</th>
                                            <th className="px-2 text-left font-medium">Төлсөн огноо</th>
                                            <th className="w-24" />
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {payments.map((p) => <PaymentTr key={p.id} p={p} contractId={id} now={now} canWrite={canRecordPayments} />)}
                                        {showAddRow && <AddPaymentRow contractId={id} next={(payments.at(-1)?.installment_number ?? 0) + 1} onDone={() => setAdding(false)} />}
                                    </tbody>
                                    {payments.length > 0 && (
                                        <tfoot>
                                            <tr className="h-9 border-t border-border text-[12.5px]">
                                                <td className="px-3 font-medium text-foreground" colSpan={2}>Нийт</td>
                                                <td className="num px-2 text-right font-medium text-foreground">{formatMNT(schedTotal)}</td>
                                                <td className="num px-2 text-right font-medium text-foreground">{formatMNT(schedPaid)}</td>
                                                <td className="px-2 text-muted-foreground" colSpan={3}>Үлдэгдэл <span className="num font-medium text-foreground">{formatMNT(Math.max(0, schedTotal - schedPaid))}</span></td>
                                            </tr>
                                        </tfoot>
                                    )}
                                </table>
                            </div>
                        )}
                    </Panel>
                </div>

                <div className="flex min-w-0 flex-col gap-4">
                    <Panel title="Төлбөрийн явц" bodyClassName="flex flex-col gap-3 p-4">
                        {paidKnown ? (<>
                            <div className="flex items-baseline gap-2">
                                <span className="num text-[22px] font-semibold tracking-[-0.02em] text-foreground">{paidPct}%</span>
                                <span className="text-[12.5px] text-muted-foreground">{formatMNTShort(paid)} төлсөн</span>
                            </div>
                            <Progress value={paidPct} overColor={false} />
                        </>) : <p className="text-[12.5px] text-muted-foreground">Төлсөн дүн тодорхойгүй — ERP-ийн экспортод байхгүй.</p>}
                        <div className="grid grid-cols-[1fr_auto] gap-y-1.5 text-[12.5px]">
                            <span className="text-muted-foreground">Үлдэгдэл</span><span className="num text-right font-medium text-foreground">{paidKnown ? formatMNTShort(balance) : '—'}</span>
                            {nextDue && (<><span className="text-muted-foreground">Дараагийн төлөлт</span><span className="num text-right text-foreground"><span className="mono-label">{nextDue.due_date}</span> · {formatMNTShort(Number(nextDue.amount) - Number(nextDue.paid_amount || 0))}</span></>)}
                            {(c.overdue_days || 0) > 0 && (<><span className="text-status-danger">Хоцролт</span><span className="num text-right font-medium text-status-danger">{c.overdue_days} хоног{c.penalty_amount ? ` · ${formatMNTShort(c.penalty_amount)}` : ''}</span></>)}
                        </div>
                    </Panel>

                    {hubBalance && hubBalance.missing !== 'paid' && (
                        <Panel title="Үлдэгдэл (ERP + касс)" bodyClassName="p-4">
                            <ContractBalanceBreakdown balance={hubBalance} finance={!!balanceQuery.data?.finance} />
                        </Panel>
                    )}

                    {(transfers.length > 0 || transfersFailed) && <HolderHistory transfers={transfers} failed={transfersFailed} />}

                    <Panel title="Хавсралт" bodyClassName="p-3"><EntityAttachments entityType="contract" entityId={id} /></Panel>

                    <Panel title="Түүх" bodyClassName="p-4">
                        <ol className="relative flex flex-col gap-3 border-l border-border pl-4">
                            {[
                                // Шилжүүлгийн лидийн бичлэгийг давхардуулахгүй — эзэмшигчийн түүхээс нэг удаа харуулна.
                                ...(leadDetail?.activities ?? []).filter((a) => !transfers.some((t) => t.id === a.meta?.transfer_id))
                                    .map((a) => ({ at: a.created_at, title: a.content || a.type, by: a.created_by_name })),
                                ...transfers.map((t) => ({ at: t.created_at, title: `${t.kind === 'rename' ? 'Эзэмшигчийн нэр засав' : 'Гэрээ шилжүүлэв'}: ${t.from_customer_name || '—'} → ${t.to_customer_name}`, by: t.created_by_name })),
                                ...payments.filter((p) => p.paid_date).map((p) => ({ at: p.paid_date as string, title: `${p.label || `${p.installment_number}-р төлөлт`} · ${formatMNTShort(Number(p.paid_amount || 0))} төлсөн`, by: null })),
                                ...(c.contract_date ? [{ at: c.contract_date, title: 'Гэрээ байгуулав', by: c.sales_manager }] : []),
                            ]
                                .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
                                .slice(0, 12)
                                .map((t, i) => (
                                    <li key={i} className="relative">
                                        <span className={cn('absolute -left-[21px] top-1.5 h-2 w-2 rounded-full', i === 0 ? 'bg-brand' : 'bg-border-strong')} />
                                        <div className="mono-label text-xs text-muted-foreground">{formatShortDate(t.at)}{/T\d/.test(t.at) ? ` ${formatTime(t.at)}` : ''}{t.by ? ` · ${t.by}` : ''}</div>
                                        <div className="text-[13px] text-foreground">{t.title}</div>
                                    </li>
                                ))}
                        </ol>
                        {c.lead_id && <Link href={`/dashboard/leads?lead=${c.lead_id}`} className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-brand-strong hover:underline"><FileText className="h-3.5 w-3.5" /> Холбоотой лид</Link>}
                    </Panel>
                </div>
            </div>
            {canWrite && <ContractTransferDialog contract={c} open={transferring} onOpenChange={setTransferring} previousChangeDate={latestTransferDate(transfers)} />}
            {canChangeStatus && <ContractStatusDialog contract={c} change={statusDialog.change} open={statusDialog.open} onOpenChange={(open) => setStatusDialog((prev) => ({ ...prev, open }))} />}
        </div>
    );
}

/** «Эзэмшигчийн түүх»: анхны худалдан авагч ба шилжүүлэг / нэр засвар бүр (шинэ нь эхэнд). */
function HolderHistory({ transfers, failed }: { transfers: ContractTransfer[]; failed: boolean }) {
    const summary = summarizeContractTransfers(transfers);
    return (
        <Panel title="Эзэмшигчийн түүх" sub={transfers.length ? `${transfers.length} өөрчлөлт` : undefined} bodyClassName="flex flex-col gap-3 p-4">
            {failed && <p role="alert" className="text-[12.5px] text-status-danger">Эзэмшигчийн түүхийг уншиж чадсангүй.</p>}
            {summary.originalHolder && (
                <div className="grid grid-cols-[1fr_auto] gap-2 text-[12.5px]">
                    <span className="text-muted-foreground">Анхны худалдан авагч</span>
                    <span className="text-right font-medium text-foreground">{summary.originalHolder}</span>
                </div>
            )}
            <ol className="flex flex-col gap-2.5">
                {transfers.map((t) => {
                    const meta = CONTRACT_TRANSFER_KIND_META[t.kind] ?? CONTRACT_TRANSFER_KIND_META.transfer;
                    return (
                        <li key={t.id} className="flex flex-col gap-1 border-t border-border pt-2.5 first:border-t-0 first:pt-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                                <span className="mono-label text-xs text-muted-foreground">{formatShortDate(t.effective_date)}</span>
                                <Pill tone={meta.tone}>{meta.label}</Pill>
                            </div>
                            <div className="text-[13px] text-foreground">{t.from_customer_name || '—'} → <span className="font-medium">{t.to_customer_name}</span></div>
                            {t.to_registration && t.kind === 'transfer' && <div className="mono-label text-xs text-muted-foreground">{t.to_registration}</div>}
                            {t.reason && <p className="text-[12px] text-fg-2">{t.reason}</p>}
                            {t.created_by_name && <div className="text-xs text-muted-foreground">Бүртгэсэн: {t.created_by_name}</div>}
                        </li>
                    );
                })}
            </ol>
        </Panel>
    );
}

function F({ label, children, wrap }: { label: string; children: React.ReactNode; wrap?: boolean }) {
    return (
        <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">{label}</span>
            <span className={cn('text-[13px] text-foreground', !wrap && 'truncate')}>{children}</span>
        </div>
    );
}

/** «Төлбөр хоцролт» ₮ — HUB файлын огноогоор; бүртгээгүй бол «—» (0 биш). */
function OverdueAmount({ contract: c }: { contract: ContractRow }) {
    const raw = c.overdue_amount;
    const amount = raw === null || raw === undefined || (raw as unknown) === '' ? null : Number(raw);
    if (amount === null || !Number.isFinite(amount)) return <span className="text-muted-foreground">—</span>;
    return (
        <span className="num">
            <span className={amount > 0 ? 'font-medium text-status-danger' : 'text-muted-foreground'}>{formatMNT(amount)}</span>
            {c.overdue_as_of && <span className="text-muted-foreground"> · {c.overdue_as_of}-ны байдлаар</span>}
        </span>
    );
}

/**
 * «Захиалга өгсөн огноо»: хоосон бол бичих эрхтэй хэрэглэгч нэг удаа оруулна (PATCH `order_date`; сервер
 * хоосон үед л хүлээн авч, гэрээний огноо хоосон бол түүнийг ч бөглөнө). Оруулсны дараа энд солихгүй.
 */
/** Захиалга өгсөн огнооны доод хязгаар (серверийн дүрэмтэй ижил — тайлангийн оны хүрээ). */
const ORDER_DATE_MIN = '2000-01-01';

function OrderDateField({ contract: c, canWrite }: { contract: ContractRow; canWrite: boolean }) {
    const setOrderDate = useSetContractOrderDate(c.id);
    const [editing, setEditing] = useState(false);
    const [value, setValue] = useState('');
    if (c.order_date) return <span className="num">{formatShortDate(c.order_date)}</span>;
    // Жагсаалт, HUB экспорттой адил: захиалга өгсөн огноо хоосон бол гэрээний огноо (бүдэг) — «—» гэж зөрүүлэхгүй.
    const fallback = c.contract_date
        ? <span className="num text-muted-foreground" title="Захиалга өгсөн огноо бүртгээгүй — гэрээний огноо">{formatShortDate(c.contract_date)}</span>
        : <span className="text-muted-foreground">—</span>;
    if (!canWrite) return fallback;
    if (!editing) {
        return (
            <span className="inline-flex flex-wrap items-center gap-1.5">
                {fallback}
                <GhostButton onClick={() => { setValue(c.contract_date ?? ''); setEditing(true); }} className="text-brand-strong hover:bg-brand-soft"><CalendarPlus className="h-3.5 w-3.5" /> Огноо оруулах</GhostButton>
            </span>
        );
    }
    const today = ubDateStr();
    const save = async () => {
        if (!value) { toast.error('Захиалга өгсөн огноог сонгоно уу'); return; }
        if (value > today) { toast.error('Захиалга өгсөн огноо өнөөдрөөс хойш байж болохгүй'); return; }
        if (value < ORDER_DATE_MIN) { toast.error('Захиалга өгсөн огноо 2000 оноос өмнө байж болохгүй'); return; }
        const ok = await confirmToast({
            title: `Захиалга өгсөн огноо ${value} гэж хадгалах уу?`,
            description: c.contract_date
                ? `Гэрээний огноо ${c.contract_date} хэвээр үлдэж, сарын гүйцэтгэл түүгээр тооцогдоно. Хадгалсны дараа энд солихгүй.`
                : 'Гэрээний огноо мөн энэ өдөр болж, сарын гүйцэтгэл ба төлөвлөгөөний биелэлтэд орно. Хадгалсны дараа энд солихгүй.',
            confirmLabel: 'Хадгалах',
            cancelLabel: 'Болих',
        });
        if (!ok) return;
        setOrderDate.mutate(value, {
            onSuccess: () => { toast.success('Захиалга өгсөн огноо хадгалагдлаа'); setEditing(false); },
            onError: (e) => toast.error(e instanceof Error ? e.message : 'Хадгалж чадсангүй'),
        });
    };
    return (
        <span className="inline-flex flex-wrap items-center gap-1.5">
            <input type="date" value={value} min={ORDER_DATE_MIN} max={today} onChange={(e) => setValue(e.target.value)} aria-label="Захиалга өгсөн огноо"
                className="num h-7 rounded-md border border-control bg-surface px-1.5 text-xs text-foreground" />
            <button type="button" onClick={() => void save()} disabled={setOrderDate.isPending || !value} aria-label="Огноо хадгалах"
                className="inline-flex h-7 items-center gap-1 rounded-md bg-brand px-2 text-xs font-medium text-brand-fg hover:bg-brand-hover disabled:opacity-60 focus-ring">
                {setOrderDate.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Хадгалах
            </button>
            <button type="button" onClick={() => setEditing(false)} aria-label="Огноо оруулахыг болих" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-2 focus-ring"><X className="h-3.5 w-3.5" /></button>
        </span>
    );
}

/**
 * «Бартер тэмдэг» (`sales_channel`; 2026-12-08 хүртэл «Суваг» гэж нэрлэгддэг байв — шинэ «Суваг» нь `contract_channel`):
 * хязгааргүй, бичих эрхтэй хэрэглэгч гэрээг «Бартер» гэж тэмдэглэнэ / тэмдгийг авна (HUB жагсаалтад суваг ирдэггүй).
 * Бартер гэрээ Лхагвын тайлан, төлөвлөгөөний биелэлтэд орохгүй (`lib/contracts/barter.ts`); сервер аудитад бичнэ.
 */
function BarterField({ contract: c, canEdit }: { contract: ContractRow; canEdit: boolean }) {
    const setBarter = useSetContractBarter(c.id);
    const barter = isBarterChannel(c.sales_channel);
    const current = c.sales_channel ? <span>{c.sales_channel}</span> : <span className="text-muted-foreground">—</span>;
    if (!canEdit) return current;
    const toggle = async () => {
        const ok = await confirmToast(barter
            ? { title: 'Бартер тэмдгийг авах уу?', description: 'Гэрээ Лхагвын тайлан, сарын гүйцэтгэл, төлөвлөгөөний биелэлтэд борлуулалтаар орно. Өөрчлөлт түүхэнд бичигдэнэ.', confirmLabel: 'Тэмдэг авах', cancelLabel: 'Болих' }
            : { title: 'Бартер гэрээ гэж тэмдэглэх үү?', description: 'Давхрын зураглалд «Бартер» гэж харагдана. Бартер гэрээг борлуулалтад тооцдоггүй төсөлд (Удирдлага → Төслүүд) Лхагвын тайлан, сарын гүйцэтгэл, төлөвлөгөөний биелэлтэд орохгүй. Өөрчлөлт түүхэнд бичигдэнэ.', confirmLabel: 'Тэмдэглэх', cancelLabel: 'Болих' });
        if (!ok) return;
        setBarter.mutate(!barter, {
            onSuccess: () => toast.success(barter ? 'Бартер тэмдэг авагдлаа' : 'Бартер гэрээ гэж тэмдэглэлээ'),
            onError: (e) => toast.error(e instanceof Error ? e.message : 'Хадгалж чадсангүй'),
        });
    };
    return (
        <span className="inline-flex flex-wrap items-center gap-1.5">
            {current}
            <GhostButton onClick={() => void toggle()} disabled={setBarter.isPending} className="text-brand-strong hover:bg-brand-soft">
                {setBarter.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowLeftRight className="h-3.5 w-3.5" />} {barter ? 'Бартер биш' : 'Бартер гэрээ'}
            </GhostButton>
        </span>
    );
}

/**
 * «Менежер»: хязгааргүй, бичих эрхтэй хэрэглэгч багийн бүртгэл эсвэл гэрээнд бичигдсэн нэрээс сонгож солино
 * (HUB импортын шинэ гэрээнд менежер ирдэггүй). Сервер өөрчлөлтийг аудитад бичнэ; хоосон болгохгүй.
 */
function ManagerField({ contract: c, canEdit }: { contract: ContractRow; canEdit: boolean }) {
    const [editing, setEditing] = useState(false);
    const [value, setValue] = useState('');
    const options = useContractManagerOptions(editing);
    const setManager = useSetContractManager(c.id);
    const current = c.sales_manager
        ? <span className="inline-flex items-center gap-1.5"><Avatar name={c.sales_manager} />{c.sales_manager}</span>
        : <span className="text-muted-foreground">—</span>;
    if (!canEdit) return current;
    if (!editing) {
        return (
            <span className="inline-flex flex-wrap items-center gap-1.5">
                {current}
                <GhostButton onClick={() => { setValue(c.sales_manager ?? ''); setEditing(true); }} className="text-brand-strong hover:bg-brand-soft">
                    <Pencil className="h-3.5 w-3.5" /> {c.sales_manager ? 'Солих' : 'Менежер оруулах'}
                </GhostButton>
            </span>
        );
    }
    const save = async () => {
        if (!value) { toast.error('Менежерийг сонгоно уу'); return; }
        if (value === c.sales_manager) { setEditing(false); return; }
        const ok = await confirmToast({
            title: `Менежерийг «${value}» болгох уу?`,
            description: 'Лхагвын тайлан, давхрын зураглал, менежерийн гүйцэтгэлд энэ гэрээ энэ нэрээр орно. Өөрчлөлт түүхэнд бичигдэнэ.',
            confirmLabel: 'Хадгалах',
            cancelLabel: 'Болих',
        });
        if (!ok) return;
        setManager.mutate(value, {
            onSuccess: () => { toast.success('Менежер хадгалагдлаа'); setEditing(false); },
            onError: (e) => toast.error(e instanceof Error ? e.message : 'Хадгалж чадсангүй'),
        });
    };
    const names = options.data ?? [];
    return (
        <span className="inline-flex flex-wrap items-center gap-1.5">
            {options.isError ? <span className="text-xs text-status-danger">Нэрсийг уншиж чадсангүй</span> : (
                <select value={value} onChange={(e) => setValue(e.target.value)} aria-label="Менежер" disabled={options.isLoading}
                    className="h-7 max-w-[16rem] rounded-md border border-control bg-surface px-1.5 text-xs text-foreground">
                    <option value="">{options.isLoading ? 'Уншиж байна…' : 'Сонгох…'}</option>
                    {names.map(option => <option key={option.name} value={option.name}>{option.name}{option.roster ? '' : ` · гэрээнд ${option.contracts}`}</option>)}
                </select>
            )}
            <button type="button" onClick={() => void save()} disabled={setManager.isPending || !value} aria-label="Менежер хадгалах"
                className="inline-flex h-7 items-center gap-1 rounded-md bg-brand px-2 text-xs font-medium text-brand-fg hover:bg-brand-hover disabled:opacity-60 focus-ring">
                {setManager.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Хадгалах
            </button>
            <button type="button" onClick={() => setEditing(false)} aria-label="Менежер солихыг болих" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-2 focus-ring"><X className="h-3.5 w-3.5" /></button>
        </span>
    );
}

/**
 * «Сэжим (хаанаас ирсэн)»: бичих эрхтэй хэрэглэгч төслийн идэвхтэй жагсаалтаас сонгож солино эсвэл цэвэрлэнэ
 * (PATCH `referral_source_id`; сервер шалгаж аудитад бичнэ). Одоогийн архивласан сонголт жагсаалтад үлдэнэ.
 * Жагсаалт идэвхжээгүй (migration) бол зөвхөн «—».
 */
function ReferralField({ contract: c, canEdit }: { contract: ContractRow; canEdit: boolean }) {
    const [editing, setEditing] = useState(false);
    const [value, setValue] = useState('');
    const { data, isError } = useReferralSources({ inlineError: true });
    const setReferral = useSetContractReferral(c.id);
    const sources = data?.sources ?? [];
    const currentId = c.referral_source_id ?? null;
    const currentName = currentId ? sources.find(source => source.id === currentId)?.name ?? c.referral_source_name ?? null : null;
    const current = currentName ? <span>{currentName}</span> : <span className="text-muted-foreground">—</span>;
    const options = sources.filter(source => isActiveReferral(source) || source.id === currentId);
    if (!canEdit || data?.available === false || (!options.length && !isError)) return current;
    if (!editing) {
        return (
            <span className="inline-flex flex-wrap items-center gap-1.5">
                {current}
                {!isError && <GhostButton onClick={() => { setValue(currentId ?? ''); setEditing(true); }} className="text-brand-strong hover:bg-brand-soft">
                    <Pencil className="h-3.5 w-3.5" /> {currentId ? 'Солих' : 'Сонгох'}
                </GhostButton>}
            </span>
        );
    }
    const save = () => {
        const next = value || null;
        if (next === currentId) { setEditing(false); return; }
        setReferral.mutate(next, {
            onSuccess: () => { toast.success(next ? `${REFERRAL_FIELD_LABEL} хадгалагдлаа` : `${REFERRAL_FIELD_LABEL} цэвэрлэгдлээ`); setEditing(false); },
            onError: (e) => toast.error(e instanceof Error ? e.message : 'Хадгалж чадсангүй'),
        });
    };
    return (
        <span className="inline-flex flex-wrap items-center gap-1.5">
            <select value={value} onChange={(e) => setValue(e.target.value)} aria-label={REFERRAL_FIELD_LABEL}
                className="h-7 max-w-[16rem] rounded-md border border-control bg-surface px-1.5 text-xs text-foreground">
                <option value="">Сонгоогүй</option>
                {options.map(source => <option key={source.id} value={source.id}>{referralOptionLabel(source)}</option>)}
            </select>
            <button type="button" onClick={save} disabled={setReferral.isPending} aria-label={`${REFERRAL_FIELD_LABEL} хадгалах`}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-brand px-2 text-xs font-medium text-brand-fg hover:bg-brand-hover disabled:opacity-60 focus-ring">
                {setReferral.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Хадгалах
            </button>
            <button type="button" onClick={() => setEditing(false)} aria-label={`${REFERRAL_FIELD_LABEL} солихыг болих`} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-2 focus-ring"><X className="h-3.5 w-3.5" /></button>
        </span>
    );
}

/** Гэрээ уншиж чадаагүй — үүрд skeleton биш, шалтгаан + «Дахин оролдох» (404 бол «олдсонгүй»). */
function ContractLoadError({ error, retrying, onRetry }: { error: unknown; retrying: boolean; onRetry: () => void }) {
    const notFound = error instanceof DashboardApiError && error.status === 404;
    return (
        <div className="flex flex-col gap-4">
            <Link href="/dashboard/contracts" className="inline-flex h-[30px] w-fit items-center gap-1 rounded-md px-2 text-[12.5px] text-muted-foreground hover:bg-surface-2 hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Гэрээ</Link>
            <Alert variant="danger">
                <p className="font-medium">{notFound ? 'Гэрээ олдсонгүй' : 'Гэрээг уншиж чадсангүй'}</p>
                {!notFound && error instanceof Error && error.message && <p>{error.message}</p>}
                <p>{notFound
                    ? 'Энэ гэрээ устгагдсан эсвэл сонгосон төсөлд хамаарахгүй байж магадгүй.'
                    : 'Гэрээ байхгүй гэсэн үг биш — дахин оролдоно уу.'}</p>
                <div><Button size="sm" variant="secondary" disabled={retrying} onClick={onRetry}>Дахин оролдох</Button></div>
            </Alert>
        </div>
    );
}

function PaymentTr({ p, contractId, now, canWrite }: { p: PaymentRow; contractId: string; now: Date; canWrite: boolean }) {
    const update = useUpdatePayment(contractId);
    const [method, setMethod] = useState(p.payment_method || '');
    const [kind, setKind] = useState<keyof typeof RECEIPT_KIND_LABEL | ''>(p.receipt_kind || '');
    const [receivedAt, setReceivedAt] = useState(() => ubDateStr());
    const remaining = Number(p.amount) - Number(p.paid_amount || 0);
    const overdue = p.status !== 'paid' && p.status !== 'cancelled' && parseLocalDate(p.due_date) < new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const effective = overdue ? 'overdue' : p.status;
    const meta = PAYMENT_STATUS_META[effective] ?? PAYMENT_STATUS_META.pending;
    const daysTo = Math.round((parseLocalDate(p.due_date).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
    // Бичих эрхгүй хэрэглэгчид «Төлсөн» болон түүний талбарууд харагдахгүй (сервер мөн татгалзана).
    const payable = canWrite && remaining > 0 && p.status !== 'cancelled';

    const markPaid = async () => {
        if (!method || !kind || !receivedAt) { toast.error('Төлсөн огноо, төлбөрийн хэлбэр, төрлийг сонгоно уу'); return; }
        // Нэг товшилтоор бүтэн дүнгийн орлого бүртгэгдэхээс өмнө дүн, төрлийг батлуулна.
        const alreadyPaid = Number(p.paid_amount || 0);
        const ok = await confirmToast({
            title: `${formatMNT(remaining)} орлого бүртгэх үү?`,
            description: `${p.label || `${p.installment_number}-р төлөлт`} бүрэн төлөгдсөн болно${alreadyPaid > 0 ? ` (нийт ${formatMNT(Number(p.amount))}, өмнө ${formatMNT(alreadyPaid)} төлсөн)` : ''}. Төрөл: ${RECEIPT_KIND_LABEL[kind]} · Хэлбэр: ${PAYMENT_METHOD_LABEL[method] ?? method} · Огноо: ${receivedAt}.`,
            confirmLabel: 'Төлсөн гэж бүртгэх',
            cancelLabel: 'Болих',
        });
        if (!ok) return;
        update.mutate({ payment_id: p.id, paid_amount: Number(p.amount), amount: Number(p.amount), paid_date: receivedAt, payment_method: method, receipt_kind: kind }, {
            onSuccess: () => toast.success('Төлсөн гэж тэмдэглэв'),
            onError: (e) => toast.error(e instanceof Error ? e.message : 'Алдаа'),
        });
    };

    return (
        <tr className="group h-9 border-b border-border last:border-b-0 hover:bg-surface-2/60">
            <td className="px-3 text-fg-2">{p.label || p.installment_number}</td>
            <td className="mono-label px-2 text-foreground">{p.due_date}{p.status !== 'paid' && !overdue && daysTo >= 0 && daysTo <= 14 && <span className="ml-1.5 text-xs text-muted-foreground">{daysTo === 0 ? 'өнөөдөр' : `${daysTo} хоногийн дараа`}</span>}</td>
            <td className="num px-2 text-right text-foreground">{formatMNT(Number(p.amount))}</td>
            <td className="num px-2 text-right text-fg-2">{Number(p.paid_amount) > 0 ? formatMNT(Number(p.paid_amount)) : '—'}</td>
            <td className="px-2"><Pill tone={meta.tone}>{meta.label}</Pill></td>
            <td className="px-2 py-1 text-fg-2">
                {payable ? (
                    <div className="flex flex-col gap-1">
                        <input type="date" aria-label="Төлсөн огноо" value={receivedAt} onChange={e => setReceivedAt(e.target.value)} className="h-7 rounded border border-border bg-surface text-xs" />
                        <select aria-label="Төлбөрийн хэлбэр" value={method} onChange={e => setMethod(e.target.value)} className="h-7 rounded border border-border bg-surface text-xs">
                            <option value="">Хэлбэр сонгох</option>
                            {Object.entries(PAYMENT_METHOD_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                        <select aria-label="Төлбөрийн төрөл" value={kind} onChange={e => setKind(e.target.value as typeof kind)} className="h-7 rounded border border-border bg-surface text-xs">
                            <option value="">Төрөл сонгох</option>
                            {Object.entries(RECEIPT_KIND_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                    </div>
                ) : Number(p.paid_amount) > 0 || p.paid_date ? <><span className="mono-label">{p.paid_date || '—'}</span><span className="ml-1 text-xs text-muted-foreground">{p.payment_method ? PAYMENT_METHOD_LABEL[p.payment_method] ?? p.payment_method : 'Хэлбэр тодорхойгүй'} · {p.receipt_kind ? RECEIPT_KIND_LABEL[p.receipt_kind] : 'Төрөл тодорхойгүй'}</span></> : <span className="mono-label">—</span>}
            </td>
            <td className="px-2 text-right">
                {payable && (
                    <GhostButton onClick={() => void markPaid()} disabled={update.isPending || !method || !kind || !receivedAt} className="text-brand-strong hover:bg-brand-soft"><Check className="h-3.5 w-3.5" /> Төлсөн</GhostButton>
                )}
            </td>
        </tr>
    );
}

function AddPaymentRow({ contractId, next, onDone }: { contractId: string; next: number; onDone: () => void }) {
    const add = useAddPayment(contractId);
    const requestId = useRef<string | null>(null);
    const [label, setLabel] = useState(next === 1 ? 'Урьдчилгаа' : `${next}-р төлөлт`);
    const [due, setDue] = useState(() => ubDateStr());
    const [receivedAt, setReceivedAt] = useState(() => ubDateStr());
    // Дүнг таамаглахгүй (өмнө нь үлдэгдэл / 6 бөглөгддөг байв) — хэрэглэгч заавал оруулна.
    const [amount, setAmount] = useState('');
    const [paid, setPaid] = useState('');
    const [method, setMethod] = useState('bank_transfer');
    const [kind, setKind] = useState<keyof typeof RECEIPT_KIND_LABEL | ''>('');

    const submit = async () => {
        const a = Number(amount);
        const pa = paid.trim() ? Number(paid) : 0;
        if (!Number.isFinite(a) || a <= 0 || a > 1e15) { toast.error('Зөв төлөх дүн оруулна уу'); return; }
        if (!Number.isFinite(pa) || pa < 0 || pa > a) { toast.error('Төлсөн дүн 0-ээс төлөх дүнгийн хооронд байна'); return; }
        if (!due || (pa > 0 && !receivedAt)) { toast.error('Төлөх болон төлсөн огноог сонгоно уу'); return; }
        if (!kind) { toast.error('Төлбөрийн төрлийг сонгоно уу'); return; }
        requestId.current ??= crypto.randomUUID();
        try {
            await add.mutateAsync({ client_request_id: requestId.current, installment_number: next, label: label.trim() || null, due_date: due, amount: a, paid_amount: pa, paid_date: pa > 0 ? receivedAt : null, payment_method: method, receipt_kind: kind });
            toast.success('Төлбөр бүртгэгдлээ');
            onDone();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Хадгалж чадсангүй');
        }
    };
    const cls = 'h-7 w-full rounded-md border border-border-strong bg-surface px-2 text-[12.5px] outline-none focus:border-brand';
    return (
        <tr className="h-10 border-b border-brand/40 bg-brand-soft/30">
            <td className="px-2"><input value={label} onChange={(e) => setLabel(e.target.value)} className={cls} aria-label="Нэр" /></td>
            <td className="px-2"><input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={cn(cls, 'mono-label')} aria-label="Огноо" /></td>
            <td className="px-2"><input type="number" min="0.01" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="Заавал" className={cn(cls, 'num text-right')} aria-label="Дүн" /></td>
            <td className="px-2"><input type="number" min="0" step="0.01" value={paid} onChange={(e) => setPaid(e.target.value)} inputMode="decimal" placeholder="0" className={cn(cls, 'num text-right')} aria-label="Төлсөн" /></td>
            <td className="px-2" colSpan={2}>
                <div className="flex flex-col gap-1 py-1">
                    {Number(paid) > 0 && <label className="text-xs text-muted-foreground">Төлсөн огноо<input type="date" value={receivedAt} onChange={e => setReceivedAt(e.target.value)} className={cls} aria-label="Төлсөн огноо" /></label>}
                    <select value={method} onChange={(e) => setMethod(e.target.value)} className={cls} aria-label="Хэлбэр">
                        {Object.entries(PAYMENT_METHOD_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                    <select value={kind} onChange={e => setKind(e.target.value as typeof kind)} className={cls} aria-label="Төлбөрийн төрөл">
                        <option value="">Төрөл сонгох</option>
                        {Object.entries(RECEIPT_KIND_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                </div>
            </td>
            <td className="px-2 text-right">
                <span className="inline-flex gap-1">
                    <button type="button" onClick={() => void submit()} disabled={add.isPending} aria-label="Төлбөр хадгалах" className="inline-flex h-7 items-center gap-1 rounded-md bg-brand px-2 text-[12px] font-medium text-brand-fg hover:bg-brand-hover disabled:opacity-60">{add.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}</button>
                    <button type="button" onClick={onDone} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-2" aria-label="Болих"><X className="h-3.5 w-3.5" /></button>
                </span>
            </td>
        </tr>
    );
}
