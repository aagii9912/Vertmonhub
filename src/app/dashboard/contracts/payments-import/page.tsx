'use client';

import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, FileSpreadsheet } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useModuleAccess } from '@/hooks/useModuleAccess';
import { dashboardFetch } from '@/lib/api/dashboardFetch';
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
import type {
    ReceiptContractOption, ReceiptPlanRow, ReceiptSkipped, ReceiptStatus,
} from '@/lib/contracts/receipts-import';

/**
 * «Гэрээ» → «Орлого импорт» (харилцагчийн хүсэлт 2026-12-08): банкнаас 7 хоног бүр ирдэг орлогын хуулга (.xlsx, .csv).
 * 1 «Файл» → 2 «Шалгах» (юу ч бичихгүй: мөр бүрийн гэрээ, тулгасан арга, төлөв; «Тохироогүй» мөрөнд гэрээг гараар сонгоно)
 * → 3 «Бүртгэсэн». Батлахад «Шинэ» мөр бүр гэрээний орлого болно (кассын орлого, төлсөн дүн ↑, үлдэгдэл ↓); дахин оруулахад
 * давхардахгүй. Хаалт гэрээний «Төлбөр бүртгэх»-тэй ижил (`contracts` бичих эрх).
 */

// Төлөв, тулгалтын нэр `receipts-import.ts`-ийнхтэй ижил (тэр файл node:crypto-той тул энд утгыг импортлохгүй).
const STATUS_META: Record<ReceiptStatus, { label: string; tone: 'info' | 'pending' | 'success' | 'danger' | 'neutral' }> = {
    new: { label: 'Шинэ', tone: 'info' },
    duplicate: { label: 'Давхардсан', tone: 'neutral' },
    unmatched: { label: 'Тохироогүй', tone: 'pending' },
    error: { label: 'Алдаатай', tone: 'danger' },
};
const MATCH_LABEL = { number: 'дугаараар', registration: 'регистрээр', manual: 'гараар' } as const;

interface Preview {
    fileName: string;
    sheetName: string | null;
    rows: ReceiptPlanRow[];
    skipped: ReceiptSkipped[];
    counts: Record<ReceiptStatus, number>;
    newAmount: number;
    contracts: ReceiptContractOption[];
    planHash: string;
}
interface Saved { posted: number; postedAmount: number; failed: Array<{ row: number; error: string }>; skipped: number; duplicates: number }
type Step = 'file' | 'review' | 'done';

const STEPS: Array<[Step, string]> = [['file', 'Файл'], ['review', 'Шалгах'], ['done', 'Бүртгэсэн']];
/** Мөнгө хуулгын форматаар (#,##0.00). */
const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const READERS = ['contracts', 'director', 'operations-report', 'weekly-sales', 'weekly-manual', 'kpi-report', 'my-stats', 'plan-performance', 'admin-sales-targets'];

export default function ContractPaymentsImportPage() {
    const { shop, user } = useAuth();
    const { canWrite } = useModuleAccess();
    if (!shop) return <Spinner label="Уншиж байна…" />;
    if (!canWrite('contracts')) return <Alert variant="warning">Орлого импорт хийхэд «Гэрээ»-ний бичих эрх шаардлагатай.</Alert>;
    return <ImportWorkspace key={`${user?.id}:${shop.id}`} shopId={shop.id} />;
}

function ImportWorkspace({ shopId }: { shopId: string }) {
    const cache = useQueryClient();
    const [step, setStep] = useState<Step>('file');
    const [file, setFile] = useState<File | null>(null);
    const [preview, setPreview] = useState<Preview | null>(null);
    /** Мөр → гараар сонгосон гэрээ (ID) ба талбарт бичсэн текст. */
    const [assigned, setAssigned] = useState<Record<number, string>>({});
    const [typed, setTyped] = useState<Record<number, string>>({});
    /** Сонголт өөрчлөгдсөн — дахин шалгаж байж батална (hash, давхардлыг сервер тооцно). */
    const [dirty, setDirty] = useState(false);
    const [skip, setSkip] = useState<Set<number>>(new Set());
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ message: string; stale?: boolean } | null>(null);
    const [saved, setSaved] = useState<Saved | null>(null);

    async function send(action: 'preview' | 'commit') {
        const form = new FormData();
        form.set('file', file as File);
        form.set('action', action);
        form.set('assignments', JSON.stringify(assigned));
        if (action === 'commit' && preview) {
            form.set('planHash', preview.planHash);
            form.set('skip', JSON.stringify([...skip]));
        }
        const response = await dashboardFetch('/api/dashboard/contracts/payments-import', { method: 'POST', body: form, shopId });
        const body = await response.json().catch(() => ({})) as Record<string, unknown>;
        return { ok: response.ok, body };
    }

    async function check() {
        if (!file) return;
        setBusy(true); setError(null);
        try {
            const { ok, body } = await send('preview');
            if (!ok) { setError({ message: String(body.error ?? 'Файлыг шалгаж чадсангүй') }); return; }
            setPreview(body as unknown as Preview);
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
        const posts = preview.rows.filter(row => row.status === 'new' && !skip.has(row.row));
        const total = posts.reduce((sum, row) => sum + (row.amount ?? 0), 0);
        const ok = await confirmToast({
            title: `${posts.length} орлого (${money(total)}₮) бүртгэх үү?`,
            description: 'Мөр бүр тухайн гэрээний төлбөрийн графикт «Хуваарьт төлөлт · Банк шилжүүлэг» орлого болж, кассын орлого, гэрээний төлсөн дүн нэмэгдэж, үлдэгдэл буурна. Бүртгэсэн орлогыг энд буцаах боломжгүй — алдаатай бол санхүүгийн залруулгаар засна.',
            confirmLabel: 'Бүртгэх',
            cancelLabel: 'Болих',
        });
        if (!ok) return;
        setBusy(true); setError(null);
        try {
            const { ok: success, body } = await send('commit');
            if (!success) {
                setError({ message: String(body.error ?? 'Орлого бүртгэж чадсангүй'), stale: body.code === 'stale_preview' });
                return;
            }
            setSaved({
                posted: Number(body.posted ?? 0), postedAmount: Number(body.postedAmount ?? 0),
                failed: Array.isArray(body.failed) ? body.failed as Saved['failed'] : [],
                skipped: Number(body.skipped ?? 0), duplicates: Number(body.duplicates ?? 0),
            });
            setStep('done');
            toast.success('Орлого бүртгэгдлээ');
            for (const key of READERS) void cache.invalidateQueries({ queryKey: [key] });
        } catch {
            setError({ message: 'Хариу ирсэнгүй. Дахин шалгаад батлахад бүртгэгдсэн мөр «Давхардсан» болно — давхар бүртгэгдэхгүй.', stale: true });
        } finally {
            setBusy(false);
        }
    }

    function restart() {
        setStep('file'); setPreview(null); setSaved(null); setError(null); setFile(null);
        setAssigned({}); setTyped({}); setSkip(new Set()); setDirty(false);
    }

    function pick(row: number, text: string) {
        setTyped(current => ({ ...current, [row]: text }));
        const option = preview?.contracts.find(contract => contract.label === text.trim());
        setAssigned(current => {
            const next = { ...current };
            if (option) next[row] = option.id; else delete next[row];
            return next;
        });
        setDirty(true);
    }

    function toggleSkip(row: number, post: boolean) {
        setSkip(current => {
            const next = new Set(current);
            if (post) next.delete(row); else next.add(row);
            return next;
        });
    }

    return (
        <div className="flex min-w-0 flex-col gap-5">
            <PageHeader title="Орлого импорт" className="mb-0"
                subtitle="Банкны 7 хоногийн орлогын хуулгыг оруулж, гэрээ бүрт орлого бүртгэнэ: мөнгөн урсгал, гэрээний төлсөн дүн нэмэгдэнэ." />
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

            {error && (
                <Alert variant="danger">
                    <AlertTitle>{error.message}</AlertTitle>
                    {error.stale && <div><Button size="sm" variant="secondary" disabled={busy} onClick={() => void check()}>Дахин шалгах</Button></div>}
                </Alert>
            )}

            {step === 'file' && (
                <SectionCard title="Файл" icon={FileSpreadsheet} description="Банкны орлогын хуулга (.xlsx, .csv), 4 MB хүртэл. «Огноо», «Харилцагч», «Харилцагчийн регистр», «Гүйлгээний утга», «Төгрөгөөр» баганаар танигдана; доод талын нийт дүнгийн мөрийг алгасна.">
                    <label className="mt-4 grid min-w-0 gap-1.5 text-sm">Файл
                        <Input className="cursor-pointer pl-1 file:mr-3 file:cursor-pointer file:rounded-md file:bg-surface-2 file:px-3" type="file" accept=".xlsx,.csv" disabled={busy}
                            onChange={event => { setFile(event.target.files?.[0] ?? null); setError(null); }} />
                    </label>
                    <p className="mt-2 text-xs text-muted-foreground">Гэрээг «Гүйлгээний утга» доторх гэрээний дугаараар, олдохгүй бол регистрээр (төслийн ганц гэрээтэй таарвал) тулгана. Шалгахад юу ч бүртгэгдэхгүй.</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                        <Button disabled={!file || busy} isLoading={busy} onClick={() => void check()}>Файл шалгах</Button>
                        <Button variant="ghost" href="/dashboard/contracts">Болих</Button>
                    </div>
                </SectionCard>
            )}

            {step === 'review' && preview && (
                <ReviewStep preview={preview} busy={busy} dirty={dirty} typed={typed} assigned={assigned} skip={skip}
                    onPick={pick} onToggleSkip={toggleSkip} onRecheck={() => void check()} onCommit={() => void commit()} onCancel={restart} />
            )}

            {step === 'done' && saved && (
                <SectionCard title="Бүртгэсэн">
                    <p className="mt-3 text-sm">
                        <span className="num">{saved.posted}</span> орлого · <span className="num">{money(saved.postedAmount)}</span>₮ бүртгэгдлээ
                        {saved.duplicates > 0 && <> · <span className="num">{saved.duplicates}</span> давхардсан (бүртгээгүй)</>}
                        {saved.skipped > 0 && <> · <span className="num">{saved.skipped}</span> алгассан</>}
                    </p>
                    {saved.failed.length > 0 && (
                        <Alert variant="danger" className="mt-3">
                            <AlertTitle><span className="num">{saved.failed.length}</span> мөр бүртгэгдсэнгүй</AlertTitle>
                            <AlertDescription>
                                <ul className="max-h-64 list-disc space-y-0.5 overflow-auto pl-5 text-[13px]">{saved.failed.map(item => <li key={item.row}>Мөр {item.row}: {item.error}</li>)}</ul>
                                <p className="mt-1">Файлаа дахин шалгаж батлахад бүртгэгдсэн мөр «Давхардсан» болж, үлдсэн нь бүртгэгдэнэ.</p>
                            </AlertDescription>
                        </Alert>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">«Төлбөр хоцролт» нь HUB гэрээний жагсаалтын огноотой утга — дараагийн HUB импортоор шинэчлэгдэнэ.</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                        <Button href="/dashboard/contracts">Гэрээ харах</Button>
                        <Button variant="ghost" onClick={restart}>Өөр файл импортлох</Button>
                    </div>
                </SectionCard>
            )}
        </div>
    );
}

function ReviewStep({ preview, busy, dirty, typed, assigned, skip, onPick, onToggleSkip, onRecheck, onCommit, onCancel }: {
    preview: Preview; busy: boolean; dirty: boolean; typed: Record<number, string>; assigned: Record<number, string>; skip: Set<number>;
    onPick: (row: number, text: string) => void; onToggleSkip: (row: number, post: boolean) => void;
    onRecheck: () => void; onCommit: () => void; onCancel: () => void;
}) {
    const { counts } = preview;
    const posts = useMemo(() => preview.rows.filter(row => row.status === 'new' && !skip.has(row.row)), [preview.rows, skip]);
    const postAmount = posts.reduce((sum, row) => sum + (row.amount ?? 0), 0);
    const parsedTotal = preview.rows.reduce((sum, row) => sum + (row.amount ?? 0), 0);
    const fileTotal = preview.skipped.filter(item => item.amount !== null).at(-1)?.amount ?? null;
    const unmatchedAmount = preview.rows.filter(row => row.status === 'unmatched').reduce((sum, row) => sum + (row.amount ?? 0), 0);
    return (
        <>
            <p className="text-sm text-muted-foreground">
                {preview.fileName}{preview.sheetName ? ` · ${preview.sheetName}` : ''} · <span className="num">{preview.rows.length}</span> мөр · уншсан дүн <span className="num">{money(parsedTotal)}</span>₮
                {fileTotal !== null && <> · файлын нийт мөр <span className={cn('num', Math.abs(fileTotal - parsedTotal) >= 0.005 && 'text-status-danger')}>{money(fileTotal)}</span>₮</>}
            </p>

            <StatBar columns={4} className="mb-0">
                <StatTile label="Шинэ" value={counts.new} helper={`${money(preview.newAmount)}₮ бүртгэгдэнэ`} />
                <StatTile label="Давхардсан" value={counts.duplicate} helper="Өмнө бүртгэгдсэн — дахин бүртгэхгүй" />
                <StatTile label="Тохироогүй" value={<span className={counts.unmatched ? 'text-status-pending' : undefined}>{counts.unmatched}</span>} helper={counts.unmatched ? `${money(unmatchedAmount)}₮ · гэрээг гараар сонгоно` : undefined} />
                <StatTile label="Алдаатай" value={<span className={counts.error ? 'text-status-danger' : undefined}>{counts.error}</span>} helper="Бүртгэхгүй" />
            </StatBar>

            <SectionCard title="Мөрүүд" description="Төрөл «Хуваарьт төлөлт», хэлбэр «Банк шилжүүлэг», огноо нь хуулгын «Огноо». «Тохироогүй» мөрийн гэрээг дугаар эсвэл нэрээр хайж сонгоод «Дахин шалгах» дарна; сонгоогүй мөр бүртгэгдэхгүй.">
                <datalist id="receipt-import-contracts">{preview.contracts.map(contract => <option key={contract.id} value={contract.label} />)}</datalist>
                {preview.contracts.length === 0 && <p className="mt-2 text-xs text-muted-foreground">Энэ төсөлд орлого хүлээн авах (идэвхтэй, төлсөн дүн нь мэдэгдэж буй) гэрээ алга.</p>}
                <div className="mt-3 max-h-[560px] overflow-auto rounded-xl border border-border">
                    <table className="w-full border-separate border-spacing-0 text-[13px]">
                        <thead>
                            <tr>{['Мөр', 'Огноо', 'Харилцагч', 'Регистр', 'Гүйлгээний утга', 'Дүн', 'Гэрээ', 'Тохирсон', 'Төлөв', 'Бүртгэх'].map((label, index) => (
                                <th key={label} className={cn('sticky top-0 z-10 border-b border-border bg-surface-2 px-3 py-2 text-xs font-medium text-muted-foreground', index === 5 ? 'text-right' : 'text-left')}>{label}</th>
                            ))}</tr>
                        </thead>
                        <tbody>
                            {preview.rows.map(row => {
                                const meta = STATUS_META[row.status];
                                const choose = !row.error && (row.status === 'unmatched' || row.match === 'manual' || assigned[row.row] !== undefined);
                                return (
                                    <tr key={row.row} className={cn(row.status === 'duplicate' && 'text-muted-foreground')}>
                                        <td className="num border-b border-border px-3 py-2 align-top">{row.row}</td>
                                        <td className="mono-label whitespace-nowrap border-b border-border px-3 py-2 align-top">{row.date ?? '—'}</td>
                                        <td className="border-b border-border px-3 py-2 align-top">{row.customer ?? '—'}</td>
                                        <td className="mono-label border-b border-border px-3 py-2 align-top">{row.registration ?? '—'}</td>
                                        <td className="min-w-[220px] border-b border-border px-3 py-2 align-top">{row.description ?? '—'}</td>
                                        <td className="num whitespace-nowrap border-b border-border px-3 py-2 text-right align-top">{row.amount === null ? '—' : money(row.amount)}</td>
                                        <td className="min-w-[220px] border-b border-border px-3 py-2 align-top">
                                            {choose ? (
                                                <Input list="receipt-import-contracts" className="h-8 text-[12.5px]" placeholder="Гэрээ сонгох" aria-label={`Мөр ${row.row}-ийн гэрээ`} disabled={busy}
                                                    value={typed[row.row] ?? (row.match === 'manual' ? row.contractLabel ?? '' : '')} onChange={event => onPick(row.row, event.target.value)} />
                                            ) : row.contractLabel ?? '—'}
                                        </td>
                                        <td className="whitespace-nowrap border-b border-border px-3 py-2 align-top">{row.match ? MATCH_LABEL[row.match] : '—'}</td>
                                        <td className="border-b border-border px-3 py-2 align-top">
                                            <Pill tone={meta.tone}>{meta.label}</Pill>
                                            {row.message && <p className="mt-1 max-w-[260px] text-xs text-muted-foreground">{row.message}</p>}
                                        </td>
                                        <td className="border-b border-border px-3 py-2 align-top">
                                            {row.status === 'new' && <Checkbox aria-label={`Мөр ${row.row}-ийг бүртгэх`} checked={!skip.has(row.row)} disabled={busy}
                                                onCheckedChange={value => onToggleSkip(row.row, value === true)} />}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </SectionCard>

            {preview.skipped.length > 0 && (
                <SectionCard title="Алгассан мөр" description="Огноо, гүйлгээний утгагүй (нийт дүн гэх мэт) мөр орлого биш.">
                    <ul className="mt-2 space-y-0.5 text-[13px]">{preview.skipped.map(item => (
                        <li key={item.row}>Мөр <span className="num">{item.row}</span>: {item.reason}{item.amount !== null && <> · <span className="num">{money(item.amount)}</span>₮</>}</li>
                    ))}</ul>
                </SectionCard>
            )}

            <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted-foreground">
                    {dirty ? 'Гэрээний сонголт өөрчлөгдсөн — «Дахин шалгах» дарж давхардал, төлвийг шинэчилнэ.'
                        : <><span className="num">{posts.length}</span> орлого · <span className="num">{money(postAmount)}</span>₮ бүртгэгдэнэ. «Төлбөр хоцролт» (HUB файлын огноотой) энэ импортоор өөрчлөгдөхгүй.</>}
                </p>
                <div className="flex flex-wrap gap-2">
                    <Button variant="ghost" disabled={busy} onClick={onCancel}>Болих</Button>
                    {dirty
                        ? <Button isLoading={busy} disabled={busy} onClick={onRecheck}>Дахин шалгах</Button>
                        : <Button isLoading={busy} disabled={busy || posts.length === 0} onClick={onCommit}>Батлах</Button>}
                </div>
            </div>
        </>
    );
}
