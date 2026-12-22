'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatMNTShort } from '@/lib/utils/currency';
import { sourceLabel } from '@/lib/leads/labels';
import { unitCategoryLabel } from '@/lib/inventory/labels';
import { useDirector } from '@/hooks/useDirector';
import { usePageTitle } from '@/lib/navigation/pageTitle';
import { useRegisterAiContext } from '@/lib/ai/context';
import type { FunnelRow, LeaderboardRow, BlockRemaining } from '@/lib/dashboard/director';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Explain } from '@/components/ui/Explain';
import { MonthStepper, type YearMonth } from '@/components/ui/MonthStepper';
import { TextLink } from '@/components/ui/TextLink';
import { Panel, Progress, Avatar, Pill, EmptyRow, Skeleton, Rank } from '@/components/dashboard/v2/primitives';

/**
 * Захирлын самбар — нэвтрэх эхний секундэд «энэ сар ямар байна» гэдэгт хариулна:
 * борлуулалт ба зорилт (том тоо), хоцорсон төлбөр, менежерүүд, лидийн эх үүсвэр, үлдсэн байр.
 * Бүх өгөгдөл /api/dashboard/director нэг дуудлагаар; сар солиход өмнөх өгөгдөл хэвээр.
 * Тооцооны дүрэм «Тайлбар» дотор.
 */

type DirectorData = ReturnType<typeof useDirector>['data'];

/** `lead` — мөрийн эхэнд (самбар сэлгэгч); `actions` — баруун талд (менежер сонгогч). */
export function DirectorDashboard({ lead, actions }: { lead?: React.ReactNode; actions?: React.ReactNode }) {
    usePageTitle('Самбар');
    useRegisterAiContext({ type: 'dashboard' });
    const now = new Date();
    const thisMonth: YearMonth = { year: now.getFullYear(), month: now.getMonth() + 1 };
    const [ym, setYm] = useState(thisMonth);
    const { data, isLoading, isFetching, isError, error, refetch } = useDirector(ym.year, ym.month);

    if (!isLoading && !data) {
        return <Alert variant="danger">
            {error instanceof Error ? error.message : 'Самбарын мэдээллийг ачаалж чадсангүй.'}
            <Button size="sm" variant="secondary" disabled={isFetching} onClick={() => void refetch()}>Дахин оролдох</Button>
        </Alert>;
    }

    return (
        <div className="flex flex-col gap-6">
            {isError && <Alert variant="warning">
                Мэдээллийг шинэчилж чадсангүй. Өмнө ачаалсан мэдээлэл харагдаж байна.
                <Button size="sm" variant="secondary" disabled={isFetching} onClick={() => void refetch()}>Дахин оролдох</Button>
            </Alert>}
            <div className="flex flex-wrap items-center gap-3">
                {lead}
                <MonthStepper value={ym} onChange={setYm} current={thisMonth} max={thisMonth} />
                <div className="ml-auto flex flex-wrap items-center gap-2">
                    {actions}
                    <Button href="/dashboard/tasks" variant="ghost">Миний ажлууд</Button>
                    <Button type="button" variant="ghost" onClick={() => void refetch()} disabled={isFetching}>
                        <RefreshCw aria-hidden="true" className={cn(isFetching && 'animate-spin')} />Шинэчлэх
                    </Button>
                </div>
            </div>

            {data?.missing?.length ? (
                <Alert variant="warning">
                    Зарим хэсгийн мэдээллийг ачаалж чадсангүй. Үзүүлэлтүүд дутуу байж болно.
                    <Button size="sm" variant="secondary" disabled={isFetching} onClick={() => void refetch()}>Дахин оролдох</Button>
                </Alert>
            ) : null}

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
                <SalesVsTarget data={data} loading={isLoading} month={ym.month} />
                <Overdue data={data} loading={isLoading} />
            </div>
            <Leaderboard rows={data?.leaderboard} loading={isLoading} />
            <div className="grid items-start gap-6 xl:grid-cols-2">
                <LeadSources data={data?.funnel} loading={isLoading} />
                <Inventory data={data} loading={isLoading} />
            </div>
        </div>
    );
}

/* ================================================================== */

function SalesVsTarget({ data, loading, month }: { data?: DirectorData; loading: boolean; month: number }) {
    const s = data?.sales;
    return (
        <Panel
            title={`${month}-р сарын борлуулалт`}
            right={<TextLink href="/dashboard/reports/plan">Төлөвлөгөөний биелэлт</TextLink>}
            bodyClassName="flex flex-col gap-5 px-5 pb-5"
        >
            {loading || !s ? (
                <><Skeleton className="h-16 w-72" /><Skeleton className="h-56" /></>
            ) : (
                <>
                    <div>
                        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                            <span className="num text-4xl font-semibold tracking-tight text-foreground">{s.actual === null ? '—' : `${formatMNTShort(s.actual)}${s.lowerBound ? '+' : ''}`}</span>
                            {s.target !== null && s.target > 0 ? (
                                <span className="text-base text-muted-foreground">
                                    {s.attainmentPct !== null && <><b className={cn('num font-semibold', s.attainmentPct >= 100 ? 'text-status-success' : 'text-foreground')}>{s.attainmentPct}%{s.lowerBound ? '+' : ''}</b> · </>}
                                    зорилт {formatMNTShort(s.target)}
                                </span>
                            ) : data?.missing?.includes('sales') ? (
                                <span role="alert" className="text-sm font-medium text-status-danger">Борлуулалт, зорилтыг уншиж чадсангүй</span>
                            ) : (
                                <Link href="/admin/sales-targets" className="rounded-xs text-sm font-medium text-brand-strong hover:underline">Сарын зорилт тохируулах</Link>
                            )}
                        </div>
                        {s.target !== null && s.target > 0 && s.actual !== null && <Progress value={s.actual} max={s.target} className="mt-3 h-3" />}
                        <p className="mt-3 text-sm text-muted-foreground">
                            <b className="num font-semibold text-foreground">{s.units} байр</b>
                            {s.unitsByType.length > 0 && ` · ${s.unitsByType.map((u) => `${unitCategoryLabel(u.type)} ${u.count}`).join(', ')}`}
                            {s.momDeltaPct !== null && <> · өнгөрсөн сараас <span className={cn('num font-medium', s.momDeltaPct >= 0 ? 'text-status-success' : 'text-status-danger')}>{s.momDeltaPct >= 0 ? '+' : ''}{s.momDeltaPct}%</span></>}
                        </p>
                    </div>
                    <TrendChart actual={s.trendActual} target={s.trendTarget} lowerBound={s.trendLowerBound} current={month} />
                    <Explain label="Хэрхэн тооцсон бэ">
                        <p>
                            Төслийн төлөвлөгөөнд хамаарах гэрээ (Агуулах, Үйлчилгээг хассан; төлөвлөгөө блокоор задлаагүй сард бусад блокийн орон сууц орно), захиалга өгсөн огноогоор, цуцлагдсаныг хассан.
                            {s.undated > 0 && ` Огноогүй ${s.undated} гэрээ сарын дүнд ороогүй («+»).`}
                        </p>
                    </Explain>
                </>
            )}
        </Panel>
    );
}

const isNum = (value: number | null): value is number => value !== null;

/** 12 сарын багана — бодит (ногоон багана) + зорилт (хар зураас). Inline SVG, санг ашиглахгүй.
 *  Өргөнийг контейнерээс хэмжинэ — текст хэзээ ч томорч/жижгэрэхгүй.
 *  Тодорхойгүй сар (огноогүй гэрээтэй, дүнгүй) «—»; доод хязгаартай сарын дүн «+» — хэзээ ч 0 мэт зурахгүй. */
function TrendChart({ actual, target, lowerBound, current }: { actual: (number | null)[]; target: (number | null)[]; lowerBound: boolean[]; current: number }) {
    const ref = useRef<HTMLDivElement>(null);
    const [W, setW] = useState(760);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.floor(e.contentRect.width))));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    const H = 220, padL = 44, padR = 4, padB = 28, padT = 20;
    const max = Math.max(1, ...actual.filter(isNum), ...target.filter(isNum));
    const nice = niceMax(max);
    const unit = nice >= 1_000_000_000 ? 1_000_000_000 : 1_000_000;
    const unitLabel = unit === 1_000_000_000 ? 'тэрбум ₮' : 'сая ₮';
    const innerW = W - padL - padR, innerH = H - padT - padB;
    const slot = innerW / 12;
    const barW = Math.min(24, slot * 0.42);
    const y = (v: number) => padT + innerH - (v / nice) * innerH;
    const ticks = [0, nice / 2, nice];
    const tick = (v: number) => {
        const n = v / unit;
        return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
    };
    const describe = (i: number) => {
        const value = actual[i] ?? null, plan = target[i] ?? null;
        return `${i + 1}-р сар: ${value === null ? 'тодорхойгүй' : `${tick(value)}${lowerBound[i] ? '+' : ''} ${unitLabel}`}${plan !== null && plan > 0 ? `, зорилт ${tick(plan)} ${unitLabel}` : ''}`;
    };

    return (
        <div>
            <div className="mb-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
                <span>Сараар, {unitLabel}</span>
                <span className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="h-3 w-3 rounded-[3px] bg-brand" />Бодит</span>
                <span className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="h-0.5 w-4 bg-fg-2" />Зорилт</span>
            </div>
            <div ref={ref} className="w-full">
                <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="num block" role="img" aria-label="12 сарын борлуулалт ба зорилт">
                    {ticks.map((t) => (
                        <g key={t}>
                            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
                            <text x={padL - 10} y={y(t) + 4} textAnchor="end" fontSize={13} fill="var(--muted)">{tick(t)}</text>
                        </g>
                    ))}
                    {Array.from({ length: 12 }).map((_, i) => {
                        const cx = padL + slot * i + slot / 2;
                        const isCur = i === current - 1;
                        const plan = target[i] ?? null;
                        const value = actual[i] ?? null;
                        const partial = !!lowerBound[i];
                        const top = value === null ? null : y(value);
                        return (
                            <g key={i}>
                                <title>{describe(i)}</title>
                                <rect x={padL + slot * i + 2} y={padT - 14} width={slot - 4} height={innerH + 14} fill={isCur ? 'var(--surface-2)' : 'transparent'} rx={6} />
                                {top !== null && value !== null && value > 0 && (
                                    <path d={roundedTop(cx - barW / 2, top, barW, Math.max(1, innerH + padT - top))} fill="var(--brand)" fillOpacity={partial ? 0.7 : 1} />
                                )}
                                {plan !== null && plan > 0 && (
                                    <line x1={cx - barW / 2 - 5} x2={cx + barW / 2 + 5} y1={y(plan)} y2={y(plan)} stroke="var(--fg-2)" strokeWidth={2} strokeLinecap="round" />
                                )}
                                {value === null && partial && (
                                    <text x={cx} y={innerH + padT - 6} textAnchor="middle" fontSize={14} fill="var(--muted)" data-unknown-month={i + 1}>—</text>
                                )}
                                {isCur && value !== null && value > 0 && (
                                    <text x={cx} y={y(value) - 7} textAnchor="middle" fontSize={13} fontWeight={600} fill="var(--fg)">{`${tick(value)}${partial ? '+' : ''}`}</text>
                                )}
                                <text x={cx} y={H - 8} textAnchor="middle" fontSize={13} fill={isCur ? 'var(--fg)' : 'var(--muted)'} fontWeight={isCur ? 600 : 400}>{slot >= 62 ? `${i + 1}-р сар` : i + 1}</text>
                            </g>
                        );
                    })}
                </svg>
            </div>
        </div>
    );
}

/** Дээд хоёр буланг нь дугуйлсан багана (суурь нь шулуун). */
function roundedTop(x: number, y: number, w: number, h: number) {
    const r = Math.min(4, h, w / 2);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
function niceMax(v: number) {
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    const m = n <= 1 ? 1 : n <= 1.5 ? 1.5 : n <= 2 ? 2 : n <= 3 ? 3 : n <= 5 ? 5 : 10;
    return m * p;
}

/* ================================================================== */

/** Хугацаа хэтэрсэн төлбөр — захирал хамгийн түрүүнд асуух жагсаалт. */
function Overdue({ data, loading }: { data?: DirectorData; loading: boolean }) {
    const r = data?.receivables;
    const failed = data?.missing?.includes('receivables');
    return (
        <Panel title="Хоцорсон төлбөр" sub="Төлбөрийн хуваариар, өнөөдрийн байдлаар" right={<TextLink href="/dashboard/contracts">Гэрээ</TextLink>}>
            {loading || !r ? (
                <div className="flex flex-col gap-2 px-5 pb-5"><Skeleton className="h-10" /><Skeleton className="h-40" /></div>
            ) : failed ? (
                <p role="alert" className="px-5 pb-5 text-sm font-medium text-status-danger">Төлбөрийн хуваарийг уншиж чадсангүй. Хоцролтыг тооцоогүй.</p>
            ) : (
                <>
                    {r.count > 0 ? (
                        <>
                            <p className="px-5 pb-4">
                                <span className="num block text-3xl font-semibold tracking-tight text-status-danger">{formatMNTShort(r.total)}</span>
                                <span className="text-sm text-muted-foreground">{r.count} гэрээ хугацаа хэтэрсэн</span>
                            </p>
                            <ul className="border-t border-border">
                                {r.items.map((it) => (
                                    <li key={it.contractId} className="border-b border-border last:border-b-0">
                                        <Link href={`/dashboard/contracts/${it.contractId}`} className="flex min-h-14 items-center gap-3 px-5 py-2.5 hover:bg-surface-2">
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-sm font-medium text-foreground">{it.customer}</span>
                                                <span className="num block text-xs text-muted-foreground">{formatMNTShort(it.amount)}</span>
                                            </span>
                                            <Pill tone="danger">{it.daysOverdue} хоног</Pill>
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </>
                    ) : (
                        <p className="px-5 pb-4 text-sm text-muted-foreground">Төлбөрийн хуваарьт хоцролт бүртгэгдээгүй</p>
                    )}
                    <div className="border-t border-border px-5 py-3">
                        {r.outstandingTotal > 0 && (
                            <p className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
                                Нийт авлага <span className="num font-semibold text-foreground">{formatMNTShort(r.outstandingTotal)}</span>
                            </p>
                        )}
                        <Explain><p>Зөвхөн бүртгэсэн төлбөрийн хуваарийг тооцов. Гэрээнд өмнө бүртгэсэн хоцролтоос ялгаатай байж болно. Нийт авлага нь идэвхтэй гэрээнүүдийн үлдэгдэл.</p></Explain>
                    </div>
                </>
            )}
        </Panel>
    );
}

/* ================================================================== */

function Inventory({ data, loading }: { data?: DirectorData; loading: boolean }) {
    const inv = data?.inventory;
    return (
        <Panel
            title="Үлдсэн байр"
            sub={inv && inv.total > 0 ? `Нийт ${inv.total.toLocaleString('en-US')} байрнаас ${inv.sold.toLocaleString('en-US')} зарагдсан (${Math.round((inv.sold / inv.total) * 100)}%)` : undefined}
            right={<TextLink href="/dashboard/properties/blocks">Бүх блок</TextLink>}
            bodyClassName="px-5 pb-5"
        >
            {loading || !inv ? <Skeleton className="h-40" /> : (
                <>
                    <p className="num text-3xl font-semibold tracking-tight text-foreground">{inv.available.toLocaleString('en-US')}</p>
                    {inv.blocks.length === 0 ? (
                        <p className="mt-2 text-sm text-muted-foreground">Блокийн мэдээлэл алга (байрны нэгжүүд импортлогдоогүй)</p>
                    ) : (
                        <>
                            <div className="mt-3 flex items-center justify-between text-2xs text-muted-foreground"><span>Блок · ногоон хэсэг нь зарагдсан</span><span>үлдсэн / нийт</span></div>
                            <ul className="mt-1 divide-y divide-border">{inv.blocks.slice(0, 6).map((b) => <BlockRow key={`${b.phase}|${b.block}`} b={b} />)}</ul>
                            {inv.blocks.length > 6 && <p className="mt-2 text-xs text-muted-foreground">Өөр {inv.blocks.length - 6} блок байна.</p>}
                        </>
                    )}
                </>
            )}
        </Panel>
    );
}

function BlockRow({ b }: { b: BlockRemaining }) {
    const soldPct = b.total > 0 ? ((b.total - b.available) / b.total) * 100 : 0;
    const name = b.phase ? `${b.phase} ${b.block}` : `Блок ${b.block}`;
    return (
        <li className="grid min-h-11 grid-cols-[8.5rem_minmax(0,1fr)_5.5rem] items-center gap-3">
            <span className="truncate text-sm text-fg-2" title={name}>{name}</span>
            <Progress value={soldPct} overColor={false} />
            <span className="num text-right text-sm text-muted-foreground"><b className="font-semibold text-foreground">{b.available}</b> / {b.total}</span>
        </li>
    );
}

/* ================================================================== */

const TH = 'px-3 text-xs font-medium text-muted-foreground';
const TD = 'num px-3 text-right text-sm text-fg-2';

function Leaderboard({ rows, loading }: { rows?: LeaderboardRow[]; loading: boolean }) {
    return (
        <Panel title="Менежерүүд" sub="Борлуулалтын дүнгээр эрэмбэлсэн" right={<TextLink href="/dashboard/reports/manager-performance">Дэлгэрэнгүй тайлан</TextLink>}>
            {loading || !rows ? (
                <div className="flex flex-col gap-2 px-5 pb-5">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-11" />)}</div>
            ) : rows.length === 0 ? (
                <EmptyRow>Энэ сард гүйцэтгэл бүртгэгдээгүй</EmptyRow>
            ) : (
                <div className="overflow-x-auto pb-2">
                    <table className="w-full">
                        <thead>
                            <tr className="h-10 border-y border-border bg-surface-2">
                                <th scope="col" className={cn(TH, 'w-14 pl-5 text-left')}>№</th>
                                <th scope="col" className={cn(TH, 'text-left')}>Менежер</th>
                                <th scope="col" className={cn(TH, 'text-right')}>Борлуулалт</th>
                                <th scope="col" className={cn(TH, 'text-right')}>Гэрээ</th>
                                <th scope="col" className={cn(TH, 'text-right')}>Уулзалт</th>
                                <th scope="col" className={cn(TH, 'text-right')}>Лид</th>
                                <th scope="col" className={cn(TH, 'w-56 pr-5 text-left')}>Зорилтын биелэлт</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r) => (
                                <tr key={r.name} className="h-14 border-b border-border last:border-b-0">
                                    <td className="pl-5"><Rank n={r.rank} /></td>
                                    <td className="px-3"><span className="flex items-center gap-3"><Avatar name={r.name} /><span className="truncate text-sm font-medium text-foreground">{r.name}</span></span></td>
                                    <td className={cn(TD, 'whitespace-nowrap font-semibold text-foreground')}>{formatMNTShort(r.sales)}</td>
                                    <td className={TD}>{r.contracts}</td>
                                    <td className={TD}>{r.viewings}</td>
                                    <td className={TD}>{r.leads}</td>
                                    <td className="px-3 pr-5">
                                        {r.target > 0 ? (
                                            <div className="flex items-center gap-3">
                                                <Progress value={r.targetPct} />
                                                <span className={cn('num w-12 shrink-0 text-right text-sm', r.targetPct >= 100 ? 'font-semibold text-status-success' : 'text-fg-2')}>{r.targetPct}%</span>
                                            </div>
                                        ) : <span className="text-sm text-muted-foreground">Зорилтгүй</span>}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </Panel>
    );
}

/* ================================================================== */

/** Лид хаанаас ирж, хэд нь гэрээ болсон. Багана нь зөвхөн лидийн тоо; бусад нь тоогоороо. */
function LeadSources({ data, loading }: { data?: { rows: FunnelRow[]; totals: { leads: number; viewings: number; contracts: number } }; loading: boolean }) {
    const max = Math.max(1, ...(data?.rows.map((r) => r.leads) ?? [1]));
    return (
        <Panel title="Лид хаанаас ирсэн" sub={!loading && data && data.rows.length > 0 ? `${data.totals.leads} лидээс ${data.totals.viewings} уулзалт, ${data.totals.contracts} гэрээ` : undefined}>
            {loading || !data ? (
                <div className="flex flex-col gap-3 px-5 pb-5">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-9" />)}</div>
            ) : data.rows.length === 0 ? (
                <EmptyRow>Энэ сард лид бүртгэгдээгүй</EmptyRow>
            ) : (
                <div className="overflow-x-auto pb-2">
                    <table className="w-full">
                        <thead>
                            <tr className="h-10 border-y border-border bg-surface-2">
                                <th scope="col" className={cn(TH, 'pl-5 text-left')}>Эх үүсвэр</th>
                                <th scope="col" className={cn(TH, 'w-2/5 text-left')}>Лид</th>
                                <th scope="col" className={cn(TH, 'text-right')}>Уулзалт</th>
                                <th scope="col" className={cn(TH, 'text-right')}>Гэрээ</th>
                                <th scope="col" className={cn(TH, 'pr-5 text-right')} title="Гэрээ / лид">Хувь</th>
                            </tr>
                        </thead>
                        <tbody>
                            {data.rows.map((r) => (
                                <tr key={r.source} className="h-12 border-b border-border last:border-b-0">
                                    <td className="whitespace-nowrap px-3 pl-5 text-sm font-medium text-foreground">{sourceLabel(r.source)}</td>
                                    <td className="px-3">
                                        <span className="flex items-center gap-2.5">
                                            <span className="num w-9 shrink-0 text-right text-sm text-foreground">{r.leads}</span>
                                            <span aria-hidden="true" className="h-3 min-w-0.5 rounded-r-xs bg-brand" style={{ width: `calc((100% - 2.875rem) * ${r.leads / max})` }} />
                                        </span>
                                    </td>
                                    <td className={TD}>{r.viewings}</td>
                                    <td className={TD}>{r.contracts}</td>
                                    <td className={cn(TD, 'pr-5 font-semibold', r.conversionPct > 0 ? 'text-foreground' : 'text-muted-foreground')}>{r.conversionPct}%</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </Panel>
    );
}
