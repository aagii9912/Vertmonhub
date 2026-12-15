'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, FileSpreadsheet, History } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useModuleAccess } from '@/hooks/useModuleAccess';
import { useDashboardMode } from '@/hooks/useDashboardMode';
import { dashboardFetch, dashboardJson } from '@/lib/api/dashboardFetch';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { StatBar, StatTile } from '@/components/dashboard/StatBar';
import { Pill } from '@/components/dashboard/v2/primitives';
import { SectionCard } from '@/components/ui/SectionCard';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Checkbox } from '@/components/ui/Checkbox';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/Alert';
import { Spinner } from '@/components/ui/Spinner';
import { confirmToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import { CASH_MATCH_LABEL, cashRangeText, type CashRange } from '@/lib/finance/cash-report';
import type { ReceiptContractOption, ReceiptPlanIssue, ReceiptPlanRow, ReceiptSkipped, ReceiptStatus } from '@/lib/contracts/receipts-import';

/**
 * «Гэрээ» → «Орлого импорт» (эзэмшигчийн шийдвэр 2026-12-15): ERP-ийн «Касс, харилцахын тайлан» (.xlsx, .csv) — Мягмар
 * бүр оруулдаг мөнгөн урсгалын ганц эх. 1 «Файл» → 2 «Шалгах» (юу ч бичихгүй: хугацаа, мөр бүрийн гэрээ, асуудал, орлох
 * өмнөх файл) → 3 «Хадгалсан». Гэрээний төлсөн дүн, санхүүгийн дэвтэрт юу ч бичихгүй; тайлангууд энэ файлаас уншина.
 * Хаалт: «Гэрээ» бичих + санхүүгийн эрх, удирдлага (сервер ч мөн шалгана).
 */

type Step = 'file' | 'review' | 'done';
type PeriodSource = 'input' | 'titles' | 'file_name' | 'title' | 'rows';

interface Preview {
    fileName: string;
    sheetName: string | null;
    period: CashRange;
    periodSource: PeriodSource;
    rows: ReceiptPlanRow[];
    skipped: ReceiptSkipped[];
    fileTotal: number | null;
    counts: Record<ReceiptStatus, number>;
    review: number;
    duplicates: number;
    total: number;
    matchedTotal: number;
    unmatchedTotal: number;
    issues: ReceiptPlanIssue[];
    contracts: ReceiptContractOption[];
    replaces: { rows: number; total: number; coveredDays: number; files: Array<{ periodFrom: string; periodTo: string; fileName: string | null }> };
    duplicateOf: { id: string; createdAt: string } | null;
    planHash: string;
}
interface Saved { period: CashRange; total: number; rows: number; matched: number; unmatched: number; duplicate: boolean }
interface StoredFile { id: string; periodFrom: string; periodTo: string; fileName: string | null; rowCount: number; total: number; createdAt: string; createdByName: string | null }

const STEPS: Array<[Step, string]> = [['file', 'Файл'], ['review', 'Шалгах'], ['done', 'Хадгалсан']];
const PERIOD_SOURCE: Record<PeriodSource, string> = {
    input: 'гараар оруулсан',
    titles: 'нэгтгэсэн файлын гарчгуудаас',
    file_name: 'файлын нэрээс',
    title: 'тайлангийн гарчгаас',
    rows: 'мөрийн эхний, сүүлийн огнооноос',
};
const NO_CONTRACT = 'Гэрээгүй';
/** Мөнгө тайлангийн форматаар (бутархай байвал 2 орон). */
const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const dateTime = (value: string) => new Date(value).toLocaleString('mn-MN', { timeZone: 'Asia/Ulaanbaatar', dateStyle: 'short', timeStyle: 'short' });
/** Мөнгөн урсгал уншдаг хуудаснууд — хадгалах, буцаахад шинэчилнэ. */
const READERS = ['contracts', 'director', 'operations-report', 'weekly-sales', 'weekly-manual', 'kpi-report', 'my-stats', 'plan-performance', 'admin-sales-targets', 'cash-reports', 'customers'];
const HISTORY_KEY = 'cash-reports';

export default function ContractPaymentsImportPage() {
    const { shop, user } = useAuth();
    const { can, canWrite } = useModuleAccess();
    const { data: mode, isPending: modePending } = useDashboardMode();
    if (!shop) return <Spinner label="Уншиж байна…" />;
    if (!canWrite('contracts') || !can('finance')) {
        return <Alert variant="warning">Мөнгөн урсгалын тайлан оруулахад «Гэрээ»-ний бичих эрх болон санхүүгийн эрх шаардлагатай.</Alert>;
    }
    if (modePending) return <Spinner label="Уншиж байна…" />;
    if (mode?.isManager) return <Alert variant="warning">Орлого импортыг удирдлага (админ, санхүү) хийнэ.</Alert>;
    return <ImportWorkspace key={`${user?.id}:${shop.id}`} shopId={shop.id} />;
}

function ImportWorkspace({ shopId }: { shopId: string }) {
    const cache = useQueryClient();
    const { canDelete } = useModuleAccess();
    const [step, setStep] = useState<Step>('file');
    const [file, setFile] = useState<File | null>(null);
    /** Хэрэглэгчийн оруулсан хугацаа (хоосон бол файлаас танина). */
    const [period, setPeriod] = useState<{ from: string; to: string }>({ from: '', to: '' });
    const [preview, setPreview] = useState<Preview | null>(null);
    const [requestId, setRequestId] = useState('');
    /** Мөр → гараар сонгосон гэрээ (ID; null = «Гэрээгүй») ба талбарт бичсэн текст. */
    const [assigned, setAssigned] = useState<Record<number, string | null>>({});
    const [typed, setTyped] = useState<Record<number, string>>({});
    /** Сонголт, хугацаа өөрчлөгдсөн — дахин шалгаж байж хадгална (hash-ийг сервер тооцно). */
    const [dirty, setDirty] = useState(false);
    const [reviewed, setReviewed] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ message: string; stale?: boolean } | null>(null);
    const [saved, setSaved] = useState<Saved | null>(null);
    const history = useQuery({
        queryKey: [HISTORY_KEY, shopId],
        queryFn: () => dashboardJson<{ installed: boolean; files: StoredFile[] }>('/api/dashboard/contracts/payments-import', { shopId }),
        retry: false,
    });
    const periodPartial = !!period.from !== !!period.to;

    async function send(action: 'preview' | 'commit', id?: string) {
        const form = new FormData();
        form.set('file', file as File);
        form.set('action', action);
        form.set('assignments', JSON.stringify(assigned));
        if (period.from && period.to) { form.set('periodFrom', period.from); form.set('periodTo', period.to); }
        if (action === 'commit' && preview) {
            form.set('planHash', preview.planHash);
            form.set('requestId', id ?? requestId);
            form.set('reviewed', reviewed ? 'true' : 'false');
        }
        const response = await dashboardFetch('/api/dashboard/contracts/payments-import', { method: 'POST', body: form, shopId });
        const body = await response.json().catch(() => ({})) as Record<string, unknown>;
        return { ok: response.ok, body };
    }

    async function check() {
        if (!file || periodPartial) return;
        setBusy(true); setError(null);
        try {
            const { ok, body } = await send('preview');
            if (!ok) {
                // Хугацаа буруу бол сервер тогтоосон хугацааг буцаана — засахад тус.
                const at = body.period as CashRange | undefined;
                if (body.code === 'invalid_period' && at && !period.from) setPeriod({ from: at.from, to: at.to });
                setError({ message: String(body.error ?? 'Файлыг шалгаж чадсангүй') });
                return;
            }
            const next = body as unknown as Preview;
            setPreview(next);
            setPeriod(current => (current.from && current.to ? current : { from: next.period.from, to: next.period.to }));
            setRequestId(crypto.randomUUID());
            setReviewed(false);
            setDirty(false);
            setStep('review');
        } catch {
            setError({ message: 'Сүлжээний алдаа. Дахин оролдоно уу.' });
        } finally {
            setBusy(false);
        }
    }

    async function commit() {
        if (!preview) return;
        const ok = await confirmToast({
            title: `${cashRangeText(preview.period)}: ${preview.rows.filter(row => row.status !== 'error').length} орлого (${money(preview.total)}₮) хадгалах уу?`,
            description: 'Энэ хугацааны мөнгөн урсгалыг (төлөвлөгөөний биелэлт, Лхагвын тайлан, KPI, үйл ажиллагааны тайлан) энэ файлаас уншина; '
                + 'өмнө оруулсан файлын давхцах өдрүүдийг орлоно (нэмэхгүй). Гэрээний төлсөн дүн өөрчлөгдөхгүй. Буруу бол «Оруулсан файлууд»-аас буцаана.',
            confirmLabel: 'Хадгалах',
            cancelLabel: 'Болих',
        });
        if (!ok) return;
        setBusy(true); setError(null);
        try {
            const { ok: success, body } = await send('commit');
            if (!success) {
                setError({ message: String(body.error ?? 'Тайланг хадгалж чадсангүй'), stale: body.code === 'stale_preview' });
                return;
            }
            setSaved({
                period: (body.period as CashRange | undefined) ?? preview.period,
                total: Number(body.total ?? preview.total),
                rows: Number(body.rows ?? 0),
                matched: Number(body.matched ?? preview.counts.matched),
                unmatched: Number(body.unmatched ?? preview.counts.unmatched),
                duplicate: body.duplicate === true,
            });
            setStep('done');
            toast.success(body.duplicate === true ? 'Энэ файл өмнө орсон байна' : 'Мөнгөн урсгалын тайлан хадгалагдлаа');
            for (const key of READERS) void cache.invalidateQueries({ queryKey: [key] });
        } catch {
            setError({ message: 'Хариу ирсэнгүй. Дахин шалгахад файл аль хэдийн орсон бол «Өмнө орсон» гэж харагдана — давхар хадгалагдахгүй.', stale: true });
        } finally {
            setBusy(false);
        }
    }

    function restart() {
        setStep('file'); setPreview(null); setSaved(null); setError(null); setFile(null); setPeriod({ from: '', to: '' });
        setAssigned({}); setTyped({}); setReviewed(false); setDirty(false); setRequestId('');
    }

    function pick(row: number, text: string) {
        setTyped(current => ({ ...current, [row]: text }));
        const value = text.trim();
        const option = preview?.contracts.find(contract => contract.label === value);
        setAssigned(current => {
            const next = { ...current };
            if (value === NO_CONTRACT) next[row] = null;
            else if (option) next[row] = option.id;
            else delete next[row];
            return next;
        });
        setDirty(true);
    }

    function choose(row: number, option: ReceiptContractOption | null) {
        pick(row, option ? option.label : NO_CONTRACT);
    }

    function changePeriod(next: { from: string; to: string }) {
        setPeriod(next);
        if (step === 'review') setDirty(true);
    }

    async function remove(item: StoredFile) {
        const ok = await confirmToast({
            title: `${cashRangeText({ from: item.periodFrom, to: item.periodTo })} файлыг буцаах уу?`,
            description: 'Энэ файлын мөрүүд мөнгөн урсгалаас хасагдана. Энэ хугацааг өмнө хамарсан файл байвал тэр дахин уншигдана, үгүй бол өдрүүд нь тодорхойгүй («—») болно.',
            confirmLabel: 'Буцаах',
            cancelLabel: 'Болих',
            destructive: true,
        });
        if (!ok) return;
        try {
            const response = await dashboardFetch(`/api/dashboard/contracts/payments-import?id=${encodeURIComponent(item.id)}`, { method: 'DELETE', shopId });
            const body = await response.json().catch(() => ({})) as Record<string, unknown>;
            if (!response.ok) { toast.error(String(body.error ?? 'Файлыг буцааж чадсангүй')); return; }
            toast.success('Файл буцаагдлаа');
            for (const key of READERS) void cache.invalidateQueries({ queryKey: [key] });
        } catch {
            toast.error('Сүлжээний алдаа. Дахин оролдоно уу.');
        }
    }

    const installed = history.data?.installed !== false;
    return (
        <div className="flex min-w-0 flex-col gap-5">
            <PageHeader title="Орлого импорт" className="mb-0"
                subtitle="ERP-ийн «Касс, харилцахын тайлан» — мөнгөн урсгалын эх. Мягмар бүр оруулна; тайлангууд мөнгөн урсгалыг энэ файлаас уншина." />
            <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Импортын алхам">
                {STEPS.map(([key, label], index) => {
                    const current = step === key;
                    const done = STEPS.findIndex(([k]) => k === step) > index;
                    return (
                        <li key={key} className="flex items-center gap-2" aria-current={current ? 'step' : undefined}>
                            {index > 0 && <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />}
                            <span className={cn('inline-flex size-6 items-center justify-center rounded-full border text-xs num',
                                current ? 'border-brand bg-brand text-brand-fg' : done ? 'border-border-strong text-foreground' : 'border-border text-muted-foreground')}>{index + 1}</span>
                            <span className={current ? 'font-medium text-foreground' : 'text-muted-foreground'}>{label}</span>
                        </li>
                    );
                })}
            </ol>

            {!installed && (
                <Alert variant="warning">Мөнгөн урсгалын хүснэгт системд хараахан суугаагүй (migration 20261215120000) — админд хандана уу.</Alert>
            )}

            {error && (
                <Alert variant="danger">
                    <AlertTitle>{error.message}</AlertTitle>
                    {error.stale && <div><Button size="sm" variant="secondary" disabled={busy} onClick={() => void check()}>Дахин шалгах</Button></div>}
                </Alert>
            )}

            {step === 'file' && (
                <SectionCard title="Файл" icon={FileSpreadsheet}
                    description="«Касс, харилцахын тайлан» (.xlsx, .csv), 4 MB хүртэл. «Огноо», «Харилцагч», «Харилцагчийн регистр», «Гүйлгээний утга», «Төгрөгөөр» баганаар танигдана; доод талын нийт дүнгийн мөрийг нийлбэртэй тулгана.">
                    <label className="mt-4 grid min-w-0 gap-1.5 text-sm">Файл
                        <Input className="cursor-pointer pl-1 file:mr-3 file:cursor-pointer file:rounded-md file:bg-surface-2 file:px-3" type="file" accept=".xlsx,.csv" disabled={busy}
                            onChange={event => { setFile(event.target.files?.[0] ?? null); setError(null); }} />
                    </label>
                    <PeriodInputs period={period} disabled={busy} onChange={changePeriod}
                        hint="Заавал биш: хугацааг файлын нэрээс («2026.12.01-2026.12.14…») эсвэл тайлангийн гарчгаас танина. Аль нь ч байхгүй бол энд оруулна." />
                    <p className="mt-2 text-xs text-muted-foreground">Мөр бүрийг гэрээний дугаар, регистр, өмнөх файлын холболт, тоот + нэрээр гэрээтэй тулгана (блок, менежерийг тодорхойлно). Шалгахад юу ч хадгалагдахгүй.</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                        <Button disabled={!file || busy || periodPartial || !installed} isLoading={busy} onClick={() => void check()}>Файл шалгах</Button>
                        <Button variant="ghost" href="/dashboard/contracts">Болих</Button>
                    </div>
                </SectionCard>
            )}

            {step === 'review' && preview && (
                <ReviewStep preview={preview} busy={busy} dirty={dirty} typed={typed} reviewed={reviewed} period={period} periodPartial={periodPartial}
                    onPick={pick} onChoose={choose} onPeriod={changePeriod} onReviewed={setReviewed}
                    onRecheck={() => void check()} onCommit={() => void commit()} onCancel={restart} />
            )}

            {step === 'done' && saved && (
                <SectionCard title="Хадгалсан">
                    <p className="mt-3 text-sm">
                        {saved.duplicate
                            ? <>Энэ файл ({cashRangeText(saved.period)}) өмнө ижил агуулгаар орсон тул дахин хадгалаагүй.</>
                            : <>{cashRangeText(saved.period)}: <span className="num">{saved.rows}</span> орлого · <span className="num">{money(saved.total)}</span>₮ мөнгөн урсгалд орлоо
                                {' '}(<span className="num">{saved.matched}</span> гэрээтэй, <span className="num">{saved.unmatched}</span> блок тодорхойгүй).</>}
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">Төлөвлөгөөний биелэлт, Лхагвын тайлан, KPI, үйл ажиллагааны тайлангийн мөнгөн урсгал энэ хугацаанд энэ файлаас уншигдана. Гэрээний төлсөн дүн өөрчлөгдөөгүй.</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                        <Button href="/dashboard/reports/plan">Төлөвлөгөөний биелэлт</Button>
                        <Button variant="ghost" onClick={restart}>Өөр файл импортлох</Button>
                    </div>
                </SectionCard>
            )}

            <SectionCard title="Оруулсан файлууд" icon={History}
                description="Өдөр бүрийн орлогыг тэр өдрийг хамарсан хамгийн сүүлд оруулсан файлаас уншина; давхцсан файлуудыг нэмэхгүй. Ямар ч файл хамраагүй өдөр тодорхойгүй («—»), 0₮ биш.">
                {history.isPending ? <Spinner label="Уншиж байна…" /> : history.isError ? (
                    <p className="mt-3 text-sm text-status-danger">Түүх уншиж чадсангүй.</p>
                ) : !history.data?.files.length ? (
                    <p className="mt-3 text-sm text-muted-foreground">Одоогоор файл оруулаагүй — мөнгөн урсгал өмнөх эх үүсвэрээс (гараар, HUB, бүртгэл) уншигдана.</p>
                ) : (
                    <div className="mt-3 overflow-auto rounded-xl border border-border">
                        <table className="w-full border-separate border-spacing-0 text-[13px]">
                            <thead>
                                <tr>{['Хугацаа', 'Файл', 'Мөр', 'Дүн', 'Оруулсан', ''].map((label, index) => (
                                    <th key={index} className={cn('border-b border-border bg-surface-2 px-3 py-2 text-xs font-medium text-muted-foreground', index === 2 || index === 3 ? 'text-right' : 'text-left')}>{label}</th>
                                ))}</tr>
                            </thead>
                            <tbody>
                                {history.data.files.map(item => (
                                    <tr key={item.id}>
                                        <td className="num whitespace-nowrap border-b border-border px-3 py-2">{cashRangeText({ from: item.periodFrom, to: item.periodTo })}</td>
                                        <td className="border-b border-border px-3 py-2">{item.fileName ?? '—'}</td>
                                        <td className="num border-b border-border px-3 py-2 text-right">{item.rowCount}</td>
                                        <td className="num whitespace-nowrap border-b border-border px-3 py-2 text-right">{money(item.total)}₮</td>
                                        <td className="whitespace-nowrap border-b border-border px-3 py-2 text-muted-foreground">{dateTime(item.createdAt)}{item.createdByName ? ` · ${item.createdByName}` : ''}</td>
                                        <td className="border-b border-border px-3 py-2 text-right">
                                            {canDelete('contracts') && <Button size="sm" variant="ghost" onClick={() => void remove(item)}>Буцаах</Button>}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </SectionCard>
        </div>
    );
}

function PeriodInputs({ period, disabled, hint, onChange }: {
    period: { from: string; to: string }; disabled: boolean; hint?: string; onChange: (next: { from: string; to: string }) => void;
}) {
    return (
        <div className="mt-4">
            <div className="flex flex-wrap items-end gap-3">
                <label className="grid gap-1.5 text-sm">Эхлэх өдөр
                    <Input type="date" className="w-44" value={period.from} disabled={disabled} onChange={event => onChange({ ...period, from: event.target.value })} />
                </label>
                <label className="grid gap-1.5 text-sm">Дуусах өдөр
                    <Input type="date" className="w-44" value={period.to} disabled={disabled} onChange={event => onChange({ ...period, to: event.target.value })} />
                </label>
            </div>
            {hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
            {!!period.from !== !!period.to && <p className="mt-1 text-xs text-status-pending">Эхлэх, дуусах өдрийг хоёуланг нь оруулна уу.</p>}
        </div>
    );
}

function statusOf(row: ReceiptPlanRow): { label: string; tone: 'info' | 'pending' | 'success' | 'danger' | 'neutral' } {
    if (row.status === 'error') return { label: 'Алдаатай', tone: 'danger' };
    if (row.noContract) return { label: NO_CONTRACT, tone: 'neutral' };
    if (row.status === 'unmatched') return { label: 'Тохироогүй', tone: 'pending' };
    return row.match === 'number' || row.match === 'registration' || row.match === 'manual' ? { label: 'Холбосон', tone: 'success' } : { label: 'Шалгах', tone: 'info' };
}

function ReviewStep({ preview, busy, dirty, typed, reviewed, period, periodPartial, onPick, onChoose, onPeriod, onReviewed, onRecheck, onCommit, onCancel }: {
    preview: Preview; busy: boolean; dirty: boolean; typed: Record<number, string>; reviewed: boolean;
    period: { from: string; to: string }; periodPartial: boolean;
    onPick: (row: number, text: string) => void; onChoose: (row: number, option: ReceiptContractOption | null) => void;
    onPeriod: (next: { from: string; to: string }) => void; onReviewed: (value: boolean) => void;
    onRecheck: () => void; onCommit: () => void; onCancel: () => void;
}) {
    const { counts } = preview;
    const labels = useMemo(() => new Map(preview.contracts.map(option => [option.id, option.label])), [preview.contracts]);
    const blocked = preview.issues.length > 0;
    const needsReview = preview.review > 0 && !reviewed;
    const valid = counts.matched + counts.unmatched;
    return (
        <>
            <p className="text-sm text-muted-foreground">
                {preview.fileName}{preview.sheetName ? ` · ${preview.sheetName}` : ''} · хугацаа <span className="num font-medium text-foreground">{cashRangeText(preview.period)}</span>
                {' '}({PERIOD_SOURCE[preview.periodSource]}) · <span className="num">{preview.rows.length}</span> мөр
                {preview.fileTotal !== null && <> · файлын нийт <span className="num">{money(preview.fileTotal)}</span>₮</>}
            </p>

            {preview.periodSource === 'rows' && (
                <Alert variant="warning">
                    <AlertTitle>Хугацааг мөрийн огнооноос тогтоосон</AlertTitle>
                    <AlertDescription>Тайлангийн жинхэнэ хугацааг (ERP-ээс гаргасан эхлэх, дуусах өдөр) доор оруулна уу — сүүлийн орлогын дараах өдрүүд эс бөгөөс тодорхойгүй үлдэнэ.</AlertDescription>
                </Alert>
            )}
            {blocked && (
                <Alert variant="danger">
                    <AlertTitle>Хадгалах боломжгүй</AlertTitle>
                    <AlertDescription><ul className="list-disc space-y-0.5 pl-5">{preview.issues.map(issue => <li key={issue.code}>{issue.message}</li>)}</ul></AlertDescription>
                </Alert>
            )}
            {preview.duplicates > 0 && (
                <Alert variant="warning">
                    <AlertTitle>Файлд яг ижил <span className="num">{preview.duplicates}</span> мөр байна</AlertTitle>
                    <AlertDescription>
                        Огноо, харилцагч, регистр, утга, дүн нь өөр мөртэй яг ижил. Файлуудыг нэгтгэхдээ давхар хуулсан бол Excel-ээс хасаад дахин
                        оруулна уу — эс бөгөөс тэр мөнгө хоёр дахин тоологдоно. Жинхэнэ тусдаа хоёр төлбөр бол доор «шалгасан» гэж тэмдэглэнэ.
                    </AlertDescription>
                </Alert>
            )}
            {preview.duplicateOf && (
                <Alert variant="info">Энэ хугацааны ижил файл {dateTime(preview.duplicateOf.createdAt)}-д орсон — дахин хадгалахад өөрчлөлт гарахгүй.</Alert>
            )}
            {!preview.duplicateOf && preview.replaces.files.length > 0 && (
                <Alert variant="info">
                    Энэ хугацааг өмнө {preview.replaces.files.map(item => cashRangeText({ from: item.periodFrom, to: item.periodTo })).join(', ')} файл хамарсан
                    ({preview.replaces.coveredDays} өдөр, <span className="num">{preview.replaces.rows}</span> мөр, <span className="num">{money(preview.replaces.total)}</span>₮).
                    Хадгалахад энэ хугацааны өдрүүдийг шинэ файлаас уншина — нэмэхгүй.
                </Alert>
            )}

            <StatBar columns={4} className="mb-0">
                <StatTile label="Нийт орлого" value={<span className="num">{money(preview.total)}₮</span>} helper={`${valid} мөр`} />
                <StatTile label="Гэрээтэй" value={counts.matched} helper={`${money(preview.matchedTotal)}₮ · блок, менежер тодорхой`} />
                <StatTile label="Гэрээгүй / тохироогүй" value={<span className={counts.unmatched ? 'text-status-pending' : undefined}>{counts.unmatched}</span>}
                    helper={counts.unmatched ? `${money(preview.unmatchedTotal)}₮ · нийтэд орно, блок тодорхойгүй` : undefined} />
                <StatTile label="Алдаатай" value={<span className={counts.error ? 'text-status-danger' : undefined}>{counts.error}</span>} helper={counts.error ? 'Засаж байж хадгална' : undefined} />
            </StatBar>

            <SectionCard title="Хугацаа" description="Файл хамрах хугацаа: энэ хугацааны өдөр бүрийн мөнгөн урсгалыг энэ файлаас уншина (орлогогүй өдөр 0₮).">
                <PeriodInputs period={period} disabled={busy} onChange={onPeriod} />
            </SectionCard>

            <SectionCard title="Мөрүүд" description="Гэрээ нь мөнгөн урсгалын блок, менежерийг тодорхойлно. Гэрээг дугаар эсвэл нэрээр хайж сонгох, «Гэрээгүй» гэж бичих эсвэл санал болгосон гэрээг дарна; дараа нь «Дахин шалгах». Талбарыг хоосолбол автомат тулгалтад буцна.">
                <datalist id="cash-report-contracts">
                    <option value={NO_CONTRACT} />
                    {preview.contracts.map(contract => <option key={contract.id} value={contract.label} />)}
                </datalist>
                <div className="mt-3 max-h-[620px] overflow-auto rounded-xl border border-border">
                    <table className="w-full border-separate border-spacing-0 text-[13px]">
                        <thead>
                            <tr>{['Мөр', 'Огноо', 'Харилцагч', 'Регистр', 'Гүйлгээний утга', 'Дүн', 'Гэрээ', 'Төлөв'].map((label, index) => (
                                <th key={label} className={cn('sticky top-0 z-10 border-b border-border bg-surface-2 px-3 py-2 text-xs font-medium text-muted-foreground', index === 5 ? 'text-right' : 'text-left')}>{label}</th>
                            ))}</tr>
                        </thead>
                        <tbody>
                            {preview.rows.map(row => {
                                const meta = statusOf(row);
                                const current = row.noContract ? NO_CONTRACT : row.contractId ? labels.get(row.contractId) ?? row.contractLabel ?? '' : '';
                                return (
                                    <tr key={row.row}>
                                        <td className="num border-b border-border px-3 py-2 align-top">{row.row}</td>
                                        <td className="num whitespace-nowrap border-b border-border px-3 py-2 align-top">{row.date ?? '—'}</td>
                                        <td className="border-b border-border px-3 py-2 align-top">{row.customer ?? '—'}</td>
                                        <td className="mono-label border-b border-border px-3 py-2 align-top">{row.registration ?? '—'}</td>
                                        <td className="min-w-[220px] border-b border-border px-3 py-2 align-top">{row.description ?? '—'}</td>
                                        <td className="num whitespace-nowrap border-b border-border px-3 py-2 text-right align-top">{row.amount === null ? '—' : money(row.amount)}</td>
                                        <td className="min-w-[260px] border-b border-border px-3 py-2 align-top">
                                            {row.status === 'error' ? '—' : (
                                                <>
                                                    <Input list="cash-report-contracts" className="h-8 text-[12.5px]" placeholder="Гэрээ хайх эсвэл «Гэрээгүй»" aria-label={`Мөр ${row.row}-ийн гэрээ`} disabled={busy}
                                                        value={typed[row.row] ?? current} onChange={event => onPick(row.row, event.target.value)} />
                                                    {row.match && !row.noContract && <p className="mt-1 text-xs text-muted-foreground">Тулгасан: {CASH_MATCH_LABEL[row.match]}</p>}
                                                    {row.status === 'unmatched' && !row.noContract && (
                                                        <div className="mt-1.5 flex flex-wrap gap-1">
                                                            {row.candidates.map(option => (
                                                                <Button key={option.id} size="sm" variant="secondary" className="h-7 text-xs" disabled={busy} onClick={() => onChoose(row.row, option)}>{option.label}</Button>
                                                            ))}
                                                            <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy} onClick={() => onChoose(row.row, null)}>{NO_CONTRACT}</Button>
                                                        </div>
                                                    )}
                                                </>
                                            )}
                                        </td>
                                        <td className="border-b border-border px-3 py-2 align-top">
                                            <Pill tone={meta.tone}>{meta.label}</Pill>
                                            {row.message && <p className="mt-1 max-w-[260px] text-xs text-muted-foreground">{row.message}</p>}
                                            {row.warning && <p className="mt-1 max-w-[260px] text-xs text-status-pending">{row.warning}</p>}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </SectionCard>

            {preview.skipped.length > 0 && (
                <SectionCard title="Алгассан мөр" description="Нийт дүн, гарчиг, давтагдсан толгой зэрэг огноо эсвэл дүнгүй мөр орлого биш.">
                    <ul className="mt-2 space-y-0.5 text-[13px]">{preview.skipped.map(item => (
                        <li key={item.row}>Мөр <span className="num">{item.row}</span>: {item.reason}{item.amount !== null && <> · <span className="num">{money(item.amount)}</span>₮</>}</li>
                    ))}</ul>
                </SectionCard>
            )}

            <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
                {preview.review > 0 && !dirty && (
                    <label className="flex items-start gap-2 text-sm">
                        <Checkbox checked={reviewed} disabled={busy} onCheckedChange={value => onReviewed(value === true)} aria-label="Мөрүүдийг шалгасан" />
                        <span>Тоот, нэрээр эсвэл өмнөх файлаар тулгасан, тохироогүй{preview.duplicates > 0 ? ', давхардсан' : ''} <span className="num">{preview.review}</span> мөрийг шалгасан (тохироогүй мөр нийт мөнгөн урсгалд орж, блок нь тодорхойгүй болно{preview.duplicates > 0 ? '; давхардсан мөр тус бүр тоологдоно' : ''}).</span>
                    </label>
                )}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-sm text-muted-foreground">
                        {dirty ? 'Гэрээ эсвэл хугацаа өөрчлөгдсөн — «Дахин шалгах» дарж тулгалт, асуудлыг шинэчилнэ.'
                            : blocked ? 'Асуудлыг засаж (ERP-ээс дахин экспортлох эсвэл хугацааг засах) байж хадгална.'
                                : <>{cashRangeText(preview.period)}: <span className="num">{valid}</span> орлого · <span className="num">{money(preview.total)}</span>₮ мөнгөн урсгалд орно. Гэрээний төлсөн дүн өөрчлөгдөхгүй.</>}
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="ghost" disabled={busy} onClick={onCancel}>Болих</Button>
                        {dirty
                            ? <Button isLoading={busy} disabled={busy || periodPartial} onClick={onRecheck}>Дахин шалгах</Button>
                            : <Button isLoading={busy} disabled={busy || blocked || needsReview || !!preview.duplicateOf} onClick={onCommit}>Хадгалах</Button>}
                    </div>
                </div>
            </div>
        </>
    );
}
