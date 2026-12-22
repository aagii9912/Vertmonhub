'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Check, ChevronDown, ClipboardCheck, Clock, Phone, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { formatMNTShort } from '@/lib/utils/currency';
import { formatTime, formatWorkdayDate, ubDateStr, ubParts } from '@/lib/utils/date';
import { normalizePhone } from '@/lib/utils/phone';
import { leadDisplayName, sourceLabel } from '@/lib/leads/labels';
import { dashboardMutate } from '@/lib/api/dashboardFetch';
import { openQuickCreate } from '@/lib/navigation/commandPalette';
import { useMyStats, type MyStatsTask, type MyStatsLead } from '@/hooks/useMyStats';
import { useManagerActivity } from '@/hooks/useManagerActivity';
import { attainmentTone, type ManagerActivity } from '@/lib/sales/activity';
import { planPctText } from '@/lib/sales/plan-performance';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { CallButton, formatPhone } from '@/components/ui/CallButton';
import { TextLink } from '@/components/ui/TextLink';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/Dropdown';
import { Panel, Progress, Pill, EmptyRow, Skeleton } from '@/components/dashboard/v2/primitives';
import { useRegisterAiContext } from '@/lib/ai/context';
import { AiAsk } from './AiAsk';

/**
 * «Өнөөдөр» — менежерийн эхний дэлгэц: дараагийн НЭГ ажил том товчтойгоо дээр, үлдсэн нь
 * цагийн дарааллаар доор. Мөр бүр дээр Залгах / Дууссан / Хойшлуулах үргэлж ил.
 * Тоон үзүүлэлт баруун баганад, хоёрдугаарт.
 */

const DAY = 86_400_000;
const SNOOZES = [
    { ms: 3_600_000, label: '1 цаг', done: '1 цагаар хойшлуулав' },
    { ms: DAY, label: 'Маргааш', done: 'Маргааш руу хойшлуулав' },
    { ms: 3 * DAY, label: '3 хоног', done: '3 хоногоор хойшлуулав' },
] as const;
type Snooze = (typeof SNOOZES)[number];

export function TodayDashboard({ managerName, embedded = false }: { managerName?: string | null; embedded?: boolean }) {
    const { data, isLoading, isError, error, isFetching, refetch } = useMyStats('today', managerName ?? undefined);
    useRegisterAiContext(embedded ? null : { type: 'today' });
    const qc = useQueryClient();
    const [busy, setBusy] = useState<string | null>(null);

    // Таб шөнөжин нээлттэй байсан ч «өнөөдөр» шинэчлэгдэнэ (идэвхийн тайлан, бүлэглэлт УБ өдрөөр).
    const [clock, setClock] = useState(() => Date.now());
    useEffect(() => {
        const tick = () => setClock(Date.now());
        const timer = setInterval(tick, 60_000);
        const refresh = () => { if (!document.hidden) tick(); };
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            clearInterval(timer);
            window.removeEventListener('focus', refresh);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, []);
    const now = useMemo(() => new Date(clock), [clock]);
    const today = ubDateStr(now);
    // «Өнөөдрийн идэвх»: хувийн горимд сервер зөвхөн өөрийн мөрийг, админы drill-in-д сонгосон менежерийг буцаана.
    const activity = useManagerActivity({ from: today, to: today, group: 'day', manager: managerName ?? null });
    const ownActivity = activity.data && (activity.data.personal || managerName)
        ? activity.data.managers.find((row) => !managerName || row.manager === managerName) ?? null
        : null;
    const tasks = data?.tasks ?? [];
    const missing = data?.missing ?? [];
    const incompleteTasks = ['leads', 'viewings', 'tasks'].some((source) => missing.includes(source));
    const missingSales = missing.includes('sales');
    const missingTargets = missing.includes('targets');
    const total = data?.taskTotals?.all ?? tasks.length;
    const overdueCount = data?.taskTotals?.overdue ?? tasks.filter((t) => t.overdue).length;
    const [next, ...later] = tasks;

    const invalidate = () => {
        void qc.invalidateQueries({ queryKey: ['my-stats'] });
        void qc.invalidateQueries({ queryKey: ['nav-counts'] });
        void qc.invalidateQueries({ queryKey: ['my-tasks'] });
        void qc.invalidateQueries({ queryKey: ['manager-activity'] });
        void qc.invalidateQueries({ queryKey: ['sales-kpi'] });
    };

    async function complete(t: MyStatsTask) {
        setBusy(t.id);
        try {
            let warning: string | undefined;
            if (t.type === 'viewing') {
                const result = await dashboardMutate<{ warning?: string }>(`/api/dashboard/viewings/${t.id}`, 'PATCH', { status: 'completed' });
                warning = result.warning;
            }
            else if (t.type === 'personal') await dashboardMutate(`/api/dashboard/tasks/${t.id}`, 'PATCH', { status: 'done' });
            else if (managerName || t.contactedToday) {
                // Захирал менежерийн самбарыг харж байгаа (өөрөө залгаагүй), эсвэл өнөөдөр дуудлага аль хэдийн
                // бүртгэгдсэн: зөвхөн follow-up-ийг цэвэрлэнэ — KPI-д худал/давхар дуудлага нэмэхгүй.
                await dashboardMutate(`/api/dashboard/leads/${t.id}`, 'PATCH', { next_followup_at: null });
                void qc.invalidateQueries({ queryKey: ['leads'] });
            } else {
                // Өөрийн «Залгах» ажлыг дуусгах = дуудлага: түүхэнд менежерийн нэрээр бүртгэгдэж өдрийн KPI-д тоологдоно
                // (last_contact_at, next_followup_at-г recordLeadContact хамт шинэчилнэ).
                await dashboardMutate(`/api/dashboard/leads/${t.id}/activities`, 'POST', { type: 'call', content: 'Залгасан («Өнөөдөр» жагсаалтаас)', next_followup_at: null });
                void qc.invalidateQueries({ queryKey: ['leads'] });
            }
            if (warning) toast.warning(warning);
            else toast.success('Дууссан');
            invalidate();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Алдаа гарлаа');
        } finally {
            setBusy(null);
        }
    }

    async function snooze(t: MyStatsTask, by: Snooze) {
        setBusy(t.id);
        try {
            const next = new Date(t.dueAt);
            if (next.getTime() < now.getTime()) next.setTime(now.getTime());
            next.setTime(next.getTime() + by.ms);
            const iso = next.toISOString();
            let warning: string | undefined;
            if (t.type === 'viewing') {
                const result = await dashboardMutate<{ warning?: string }>(`/api/dashboard/viewings/${t.id}`, 'PATCH', { scheduled_at: iso });
                warning = result.warning;
            }
            else if (t.type === 'personal') await dashboardMutate(`/api/dashboard/tasks/${t.id}`, 'PATCH', { dueAt: iso });
            else await dashboardMutate(`/api/dashboard/leads/${t.id}`, 'PATCH', { next_followup_at: iso });
            if (warning) toast.warning(warning);
            else toast.success(by.done);
            invalidate();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Алдаа гарлаа');
        } finally {
            setBusy(null);
        }
    }

    const month = data?.target?.periods.month;
    const monthLabel = `${ubParts(now).month}-р сар`;
    const todayLeads = (data?.recentLeads ?? []).filter((l) => isSameDay(new Date(l.created_at), now));
    const row = (t: MyStatsTask) => ({ task: t, now, busy: busy === t.id, onDone: () => void complete(t), onSnooze: (by: Snooze) => void snooze(t, by) });

    if (!isLoading && !data) {
        return <Alert variant="danger">
            {error instanceof Error ? error.message : 'Самбарын мэдээллийг ачаалж чадсангүй.'}
            <Button size="sm" variant="secondary" disabled={isFetching} onClick={() => void refetch()}>Дахин оролдох</Button>
        </Alert>;
    }

    return (
        <div className={cn('grid items-start gap-6', !embedded && 'xl:grid-cols-[minmax(0,1fr)_20rem]')}>
            {(isError || !!data?.missing?.length) && <Alert variant="warning" className="col-span-full">
                {isError ? 'Мэдээллийг шинэчилж чадсангүй. Өмнө ачаалсан мэдээлэл харагдаж байна.' : 'Зарим мэдээллийг ачаалж чадсангүй. Ажлын жагсаалт болон үзүүлэлтүүд дутуу байж болно.'}
                <Button size="sm" variant="secondary" disabled={isFetching} onClick={() => void refetch()}>Дахин оролдох</Button>
            </Alert>}

            {/* ---------------- Одоо, дараа нь ---------------- */}
            <div className="flex min-w-0 flex-col gap-6">
                {isLoading ? (
                    <><Skeleton className="h-56 rounded-xl" /><Skeleton className="h-80 rounded-xl" /></>
                ) : !next ? (
                    <section className="flex flex-col items-center gap-2 rounded-xl border border-border bg-surface px-6 py-14 text-center shadow-xs">
                        <h2 className="text-xl font-semibold text-foreground">{incompleteTasks ? 'Ажлын жагсаалтын мэдээлэл дутуу байна' : 'Өнөөдөр төлөвлөсөн ажил алга'}</h2>
                        <p className="max-w-md text-sm text-muted-foreground">
                            {incompleteTasks ? 'Бүрэн ачаалсны дараа өнөөдрийн ажлыг шалгана уу.' : 'Лиддээ дараагийн холбогдох өдрийг тавихад энд цагийн дарааллаар гарна.'}
                        </p>
                        <div className="mt-4 flex flex-wrap justify-center gap-2">
                            {incompleteTasks
                                ? <Button type="button" onClick={() => void refetch()}>Дахин оролдох</Button>
                                : <>
                                    <Button type="button" onClick={() => openQuickCreate('lead')}><Plus aria-hidden="true" />Шинэ лид</Button>
                                    <Button href="/dashboard/leads?queue=no_followup" variant="secondary">Дараагийн алхамгүй лид</Button>
                                </>}
                        </div>
                    </section>
                ) : (
                    <>
                        <NextTask {...row(next)} />
                        <Panel
                            title="Дараа нь"
                            sub={<>Өнөөдөр {total} ажилтай{overdueCount > 0 && <>, <span className="font-medium text-status-danger">{overdueCount} нь хоцорсон</span></>}</>}
                            right={!managerName && <Button type="button" variant="ghost" size="sm" onClick={() => openQuickCreate('task')}><Plus aria-hidden="true" />Ажил нэмэх</Button>}
                        >
                            {later.length === 0 ? <EmptyRow>Үүний дараа өөр ажил алга</EmptyRow> : (
                                <ul className="border-t border-border">
                                    {later.map((t) => <TaskRow key={`${t.type}-${t.id}`} {...row(t)} />)}
                                </ul>
                            )}
                            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border px-5 py-3 text-xs text-muted-foreground">
                                <span>{total > tasks.length ? `${total} ажлаас ${tasks.length}-г харуулав. Өнөөдрийн уулзалт бүгд орсон.` : formatWorkdayDate(now)}</span>
                                <span className="flex items-center gap-1">
                                    {total > tasks.length && <TextLink href="/dashboard/leads?queue=overdue">Хоцорсон бүх лид</TextLink>}
                                    <TextLink href="/dashboard/tasks">Миний ажлууд</TextLink>
                                </span>
                            </div>
                        </Panel>
                    </>
                )}
            </div>

            {/* ---------------- Баруун багана ---------------- */}
            <div className={cn('grid min-w-0 items-start gap-6 md:grid-cols-2', !embedded && 'xl:grid-cols-1')}>
                <Panel title="Өнөөдөр ирсэн лид" sub={isLoading ? undefined : missing.includes('leads') ? '—' : todayLeads.length > 0 ? `${todayLeads.length} шинэ` : undefined}>
                    {isLoading ? (
                        <div className="flex flex-col gap-2 px-5 pb-5">{Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
                    ) : todayLeads.length === 0 ? (
                        <p className="px-5 pb-5 text-sm text-muted-foreground">{missing.includes('leads') ? 'Өнөөдрийн лидийн мэдээлэл түр боломжгүй' : 'Өнөөдөр шинэ лид ирээгүй'}</p>
                    ) : (
                        <ul className="border-t border-border">{todayLeads.slice(0, 6).map((l) => <LeadRow key={l.id} lead={l} />)}</ul>
                    )}
                    {todayLeads.length > 0 && <div className="border-t border-border px-5 py-3"><TextLink href="/dashboard/leads">Бүх лид</TextLink></div>}
                </Panel>

                <Panel title={`Миний ${monthLabel}`} right={<TextLink href="/dashboard/reports/kpi">KPI тайлан</TextLink>} bodyClassName="flex flex-col gap-4 px-5 pb-5">
                    {isLoading || !data ? (
                        <Skeleton className="h-40" />
                    ) : (
                        <>
                            <div>
                                {missingSales
                                    ? <p className="text-base font-medium text-foreground">Борлуулалт түр боломжгүй</p>
                                    : <><p className="num text-2xl font-semibold tracking-tight text-foreground">{formatMNTShort(data.kpis.salesThisMonth)}</p>
                                        <p className="text-xs text-muted-foreground">миний борлуулалт</p></>}
                            </div>
                            <dl className="divide-y divide-border border-y border-border">
                                <Stat label="Идэвхтэй гэрээ" value={missing.includes('contracts') ? '—' : data.kpis.activeContracts} />
                                <Stat label="Уулзалт, 7 хоногт" value={missing.includes('viewings') ? '—' : data.kpis.viewingsThisWeek} />
                                <Stat label="Шинэ лид, өнөөдөр" value={missing.includes('leads') ? '—' : data.kpis.newLeads} />
                            </dl>
                            {missingTargets || missingSales ? (
                                <p className="text-xs text-muted-foreground">{missingTargets ? 'Сарын зорилтын мэдээлэл түр боломжгүй' : 'Зорилтын гүйцэтгэлийг тооцох мэдээлэл дутуу байна'}</p>
                            ) : month && month.target !== null && month.target > 0 ? (
                                <div title="Багийн гүйцэтгэл — төслийн төлөвлөгөөнд хамаарах бүх гэрээ">
                                    <p className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
                                        <span>Төслийн зорилт {formatMNTShort(month.target)}</span>
                                        <span className={cn('num text-sm font-semibold', month.pct !== null && month.pct >= 100 ? 'text-status-success' : 'text-foreground')}>{planPctText(month.pct, month.lowerBound)}</span>
                                    </p>
                                    {month.actual !== null && <Progress value={month.actual} max={month.target} className="mt-2" />}
                                </div>
                            ) : (
                                <p className="text-xs text-muted-foreground">Сарын зорилт тохируулаагүй</p>
                            )}
                        </>
                    )}
                </Panel>

                <TodayActivity
                    loading={activity.isPending}
                    failed={!activity.data && !activity.isPending}
                    onboarding={!!activity.data?.onboarding}
                    targetDays={activity.data?.targetDays ?? 0}
                    row={ownActivity}
                    hidden={!!activity.data && !activity.data.personal && !managerName}
                />
                {!embedded && <AiAsk layout="card" />}
            </div>
        </div>
    );
}

/* ------------------------------------------------------------------ */

interface TaskProps {
    task: MyStatsTask;
    now: Date;
    busy: boolean;
    onDone: () => void;
    onSnooze: (by: Snooze) => void;
}

const KIND = {
    followup: { now: 'Одоо залгах', label: 'Залгах', open: 'Лид нээх', done: 'Дууссан', icon: Phone },
    viewing: { now: 'Уулзалт', label: 'Уулзалт', open: 'Уулзалт нээх', done: 'Болсон', icon: CalendarDays },
    personal: { now: 'Одоо хийх', label: 'Миний ажил', open: 'Ажил нээх', done: 'Дууссан', icon: Clock },
} as const;

/** Хамгийн түрүүнд хийх ганц ажил. Утасны дугаар том: ширээний компьютерээс хараад гар утсаараа залгана. */
function NextTask({ task, now, busy, onDone, onSnooze }: TaskProps) {
    const kind = KIND[task.type];
    const phone = normalizePhone(task.phone);
    const detail = taskDetail(task);
    // Цаг нь өнгөрсөн уулзалт: гол ажил нь үр дүнг нь бүртгэх.
    const recordOutcome = task.type === 'viewing' && task.overdue;
    return (
        <section aria-labelledby="next-task" className="rounded-xl border border-border bg-surface p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <DueLabel task={task} now={now} inline />
                <TextLink href={task.href}>{kind.open}</TextLink>
            </div>
            <h2 id="next-task" className="mt-3 text-2xl font-semibold text-foreground">
                <span className="mr-2.5 rounded-xs bg-marker box-decoration-clone px-2 py-0.5 text-on-marker">{recordOutcome ? 'Үр дүн бүртгэх' : kind.now}</span>
                <span>{task.title}</span>
            </h2>
            {detail && <p className="mt-2 text-sm text-muted-foreground">{detail}</p>}
            {phone && <p className="num mt-3 text-4xl font-semibold tracking-tight text-foreground">{formatPhone(phone)}</p>}
            <div className="mt-6 flex flex-wrap items-center gap-3">
                {task.type === 'personal'
                    ? <Button type="button" size="lg" onClick={onDone} disabled={busy}><Check aria-hidden="true" />{kind.done}</Button>
                    : <>
                        {recordOutcome
                            ? <Button size="lg" href={task.href}><ClipboardCheck aria-hidden="true" />Үр дүн бүртгэх</Button>
                            : phone
                                ? <CallButton phone={phone} size="lg" variant="primary" showNumber={false} className="min-w-44" />
                                : <Button size="lg" href={task.href}>{kind.open}</Button>}
                        <Button type="button" size="lg" variant="secondary" onClick={onDone} disabled={busy}><Check aria-hidden="true" />{kind.done}</Button>
                    </>}
                <div role="group" aria-label="Хойшлуулах" className="ml-auto flex flex-wrap items-center gap-2">
                    <span className="mr-1 text-sm text-muted-foreground">Хойшлуулах:</span>
                    {SNOOZES.map((by) => <Button key={by.label} type="button" variant="secondary" disabled={busy} onClick={() => onSnooze(by)}>{by.label}</Button>)}
                </div>
            </div>
        </section>
    );
}

function TaskRow({ task, now, busy, onDone, onSnooze }: TaskProps) {
    const kind = KIND[task.type];
    const phone = normalizePhone(task.phone);
    const detail = taskDetail(task);
    const outcome = task.type === 'viewing' && task.overdue;
    return (
        <li className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border px-5 py-3.5 last:border-b-0">
            <DueLabel task={task} now={now} className="w-24" />
            <div className="min-w-0 flex-1 basis-40">
                <Link href={task.href} className="line-clamp-2 rounded-xs text-base font-medium text-foreground hover:text-brand-strong hover:underline">{task.title}</Link>
                {(phone || detail) && <p className="truncate text-xs text-muted-foreground">
                    {phone && <span className="num text-fg-2">{formatPhone(phone)}</span>}{phone && detail && ' · '}{detail}
                </p>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
                {outcome
                    ? <Button size="sm" variant="tertiary" href={task.href}><ClipboardCheck aria-hidden="true" />Үр дүн бүртгэх</Button>
                    : phone && <CallButton phone={phone} variant="tertiary" showNumber={false} />}
                <Button type="button" size="sm" variant="ghost" onClick={onDone} disabled={busy} className="w-28"><Check aria-hidden="true" />{kind.done}</Button>
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button type="button" size="sm" variant="ghost" disabled={busy}>Хойшлуулах<ChevronDown aria-hidden="true" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                        {SNOOZES.map((by) => <DropdownMenuItem key={by.label} onSelect={() => onSnooze(by)}>{by.label}</DropdownMenuItem>)}
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>
        </li>
    );
}

/** Хэзээ: «2 хоног хоцорсон» (улаан), «11:00 · цаг өнгөрсөн», эсвэл цаг + ажлын төрөл. */
function DueLabel({ task, now, inline = false, className }: { task: MyStatsTask; now: Date; inline?: boolean; className?: string }) {
    const due = new Date(task.dueAt);
    const late = task.overdue ? lateDays(due, now) : 0;
    const kind = KIND[task.type];
    const [top, bottom] = late > 0 ? [`${late} хоног`, 'хоцорсон'] : [formatTime(due), task.overdue ? 'цаг өнгөрсөн' : kind.label];
    if (inline) return (
        <Pill tone={task.overdue ? 'danger' : task.type === 'viewing' ? 'info' : 'neutral'}>
            <kind.icon aria-hidden="true" className="size-4" />{late > 0 ? `${top} ${bottom}` : `Өнөөдөр ${top}${task.overdue ? ` · ${bottom}` : ''}`}
        </Pill>
    );
    return (
        <span className={cn('shrink-0', task.overdue ? 'text-status-danger' : 'text-foreground', className)}>
            <span className="num block text-base font-semibold">{top}</span>
            <span className={cn('block text-2xs', !task.overdue && (task.type === 'viewing' ? 'font-medium text-status-info' : 'text-muted-foreground'))}>{bottom}</span>
        </span>
    );
}

function LeadRow({ lead }: { lead: MyStatsLead }) {
    return (
        <li className="flex items-center gap-3 border-b border-border px-5 py-3 last:border-b-0">
            <div className="min-w-0 flex-1">
                <Link href={`/dashboard/leads?lead=${lead.id}`} className="block truncate rounded-xs text-sm font-medium text-foreground hover:text-brand-strong hover:underline">{leadDisplayName(lead)}</Link>
                <p className="truncate text-xs text-muted-foreground">
                    {[lead.customer_phone ? formatPhone(lead.customer_phone) : null, lead.source ? sourceLabel(lead.source) : null].filter(Boolean).join(' · ')}
                </p>
            </div>
            <CallButton phone={lead.customer_phone} variant="tertiary" showNumber={false} />
        </li>
    );
}

/** «Өнөөдрийн идэвх»: CRM-ийн дуудлага, болсон уулзалт (өдрийн зорилттой), хэтэрсэн санал хүсэлт. */
function TodayActivity({ loading, failed, onboarding, targetDays, row, hidden }: {
    loading: boolean;
    failed: boolean;
    onboarding: boolean;
    targetDays: number;
    row: ManagerActivity | null;
    hidden: boolean;
}) {
    if (hidden) return null;
    const total = row?.totals;
    const targetText = (target: number | null) => target !== null ? `/ ${target}` : targetDays === 0 ? 'ажлын бус өдөр' : 'зорилтгүй';
    const item = 'flex items-center gap-3 py-2.5';
    const value = 'num order-2 ml-auto text-base font-semibold text-foreground';
    const name = 'order-1 text-sm text-fg-2';
    return (
        <Panel title="Өнөөдрийн идэвх" bodyClassName="px-5 pb-4">
            {loading ? <Skeleton className="h-24" />
                : failed ? <p className="text-sm text-muted-foreground">Өнөөдрийн идэвхийг ачаалж чадсангүй.</p>
                    : onboarding || !total ? <p className="text-sm text-muted-foreground">Менежерийн бүртгэлд холбогдоогүй тул идэвх тооцогдохгүй.</p>
                        : (
                            <div className="divide-y divide-border border-t border-border" role="group" aria-label="Өнөөдрийн идэвх">
                                <div className={item}>
                                    <span className={value}>{total.calls} <span className="text-xs font-normal text-muted-foreground">{targetText(total.target.calls)}</span></span>
                                    <span className={name}>дуудлага</span>
                                    {total.attainment.calls !== null && <Pill tone={attainmentTone(total.attainment.calls)} className="order-3">{total.attainment.calls}%</Pill>}
                                </div>
                                <div className={item}>
                                    <span className={value}>{total.meetingsHeld} <span className="text-xs font-normal text-muted-foreground">{targetText(total.target.meetings)}</span></span>
                                    <span className={name}>болсон уулзалт</span>
                                    {total.attainment.meetings !== null && <Pill tone={attainmentTone(total.attainment.meetings)} className="order-3">{total.attainment.meetings}%</Pill>}
                                </div>
                                <div className={item}>
                                    <span className={cn(value, row.openOverdue > 0 && 'text-status-danger')}>{row.openOverdue}</span>
                                    <span className={name}>хэтэрсэн санал хүсэлт</span>
                                </div>
                            </div>
                        )}
        </Panel>
    );
}

function Stat({ label, value }: { label: string; value: number | string }) {
    return (
        <div className="flex items-center justify-between gap-3 py-2.5">
            <dt className="text-sm text-fg-2">{label}</dt>
            <dd className="num text-base font-semibold text-foreground">{value}</dd>
        </div>
    );
}

/* ------------------------------------------------------------------ */

/** Тайлбар мөр: ажлын төрөл, утасны дугаар өөр газар харагддаг тул давтахгүй. */
function taskDetail(task: MyStatsTask): string | null {
    const text = task.subtitle.split(' · ')
        .filter((part) => !['Холбогдох', 'Уулзалт', 'Миний ажил'].includes(part) && part !== task.title && (!task.phone || normalizePhone(part) !== normalizePhone(task.phone)))
        .join(' · ');
    return [text, task.type === 'followup' && task.contactedToday ? 'Өнөөдөр холбогдсон' : ''].filter(Boolean).join(' · ') || null;
}

function isSameDay(a: Date, b: Date) {
    return ubDateStr(a) === ubDateStr(b);
}
/** Хуанлийн өдрөөр (УБ): өнөөдрийн цаг нь өнгөрсөн ажил 0 хоног. */
function lateDays(due: Date, now: Date) {
    return Math.max(0, Math.round((Date.parse(ubDateStr(now)) - Date.parse(ubDateStr(due))) / DAY));
}
