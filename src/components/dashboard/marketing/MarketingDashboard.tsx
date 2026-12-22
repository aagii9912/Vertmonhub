'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { userCanDelete } from '@/lib/rbac';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, ImageIcon, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Panel, Progress, Pill, Skeleton } from '@/components/dashboard/v2/primitives';
import { TextLink } from '@/components/ui/TextLink';
import { StatBar, StatTile } from '@/components/dashboard/StatBar';
import { ubMonth } from '@/components/marketing/MetaAdsParts';
import { ContentItemDialog } from '@/components/marketing/ContentItemDialog';
import { useAuth } from '@/contexts/AuthContext';
import { useModuleAccess } from '@/hooks/useModuleAccess';
import { useDashboardQuery } from '@/hooks/useDashboardQuery';
import { dashboardJson, dashboardMutate } from '@/lib/api/dashboardFetch';
import { useRegisterAiContext } from '@/lib/ai/context';
import { shiftReviewDate } from '@/lib/dashboard/weekly-review';
import { CONTENT_STATUS_LABEL, CONTENT_TYPE_LABEL, contentPlatformLabel, type ContentItem, type ContentStatus } from '@/lib/marketing/content-plan';
import { buildMarketingHome, marketingDayLabel, marketingHomeWindow, OVERDUE_LOOKBACK_DAYS } from '@/lib/marketing/marketing-home';
import type { BudgetOverview } from '@/lib/marketing/budget';
import type { SocialWeek, SocialWeekMetric } from '@/lib/marketing/social-week';
import { formatMetaNative, formatMetaPending, hasMetaSpend, type MetaAdsReport } from '@/lib/marketing/meta-ads-report';
import { formatMNT, formatMNTShort } from '@/lib/utils/currency';
import { formatWorkdayDate, ubDateStr } from '@/lib/utils/date';
import { cn } from '@/lib/utils';

/**
 * Маркетингийн самбар — маркетингийн менежерийн эхний дэлгэц (борлуулалтын менежерийн «Өнөөдөр»-тэй
 * ижил үүрэгтэй) ба `/marketing` «Тойм». Дээд зурвас: сарын контент төлөвлөгөөний гүйцэтгэл (гол тоо),
 * хоцорсон, ирэх 7 хоног, Facebook хуудасны үзэлт, Meta зарын зардал (зарын дансны валютаар). Доор нь
 * өнөөдрийн ажил ба дэлгэрэнгүй. Лид, гэрээ, борлуулалтын хөрвөлтийг ЭНД харуулахгүй — маркетинг
 * өөрийн контент төлөвлөгөөгөөр хэмжигдэнэ (лид, гэрээ нь «Өгөөж (ROI)» хэсэгт).
 */

const STATUS_TONE: Record<ContentStatus, 'info' | 'pending' | 'success' | 'danger' | 'neutral'> = {
    planned: 'neutral', in_progress: 'pending', ready: 'info', published: 'success', cancelled: 'neutral',
};
const count = (value: number | null) => value === null ? '—' : value.toLocaleString('en-US');
type BudgetResponse = { year: number; available: boolean; error?: string; overview?: BudgetOverview; spendQuality?: { missingFx: number } };
type Editing = { item: ContentItem } | { date: string } | null;

/** Таб шөнөжин нээлттэй байсан ч «өнөөдөр» шинэчлэгдэнэ. */
function useToday() {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const tick = () => setNow(new Date());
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
    return now;
}

export interface MarketingDashboardHeader {
    /** Өнөөдрийн огноонд контент нэмэх цонх нээнэ. */
    addContent: () => void;
    canWrite: boolean;
    today: Date;
}

export function MarketingDashboard({ header }: { header?: (ctx: MarketingDashboardHeader) => ReactNode } = {}) {
    useRegisterAiContext({ type: 'marketing' });
    const { user } = useAuth();
    const { canWrite } = useModuleAccess();
    const queryClient = useQueryClient();
    const now = useToday();
    const today = ubDateStr(now);
    const range = marketingHomeWindow(today).fetch;
    const writable = canWrite('marketing-roi');
    const deletable = writable && userCanDelete(user, 'marketing-roi');
    const [editing, setEditing] = useState<Editing>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const content = useDashboardQuery<{ items: ContentItem[] }>(['marketing-calendar', 'home'],
        `/api/marketing/content-plan?from=${range.from}&to=${range.to}`, { keepPreviousData: true });
    const home = useMemo(() => content.data ? buildMarketingHome(content.data.items, today) : null, [content.data, today]);

    const refresh = () => Promise.all([
        queryClient.invalidateQueries({ queryKey: ['marketing-calendar'] }),
        queryClient.invalidateQueries({ queryKey: ['content-plan'] }),
    ]);
    async function patch(item: ContentItem, body: Record<string, unknown>, done: string) {
        setBusy(item.id);
        try {
            await dashboardMutate(`/api/marketing/content-plan/${item.id}`, 'PATCH', body);
            toast.success(done);
            await refresh();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Алдаа гарлаа');
        } finally {
            setBusy(null);
        }
    }
    const rowActions = writable ? {
        busy,
        onPublish: (item: ContentItem) => void patch(item, { status: 'published' }, 'Нийтэлсэн гэж тэмдэглэв'),
        onTomorrow: (item: ContentItem) => void patch(item, { scheduledDate: shiftReviewDate(today, 1) }, 'Маргааш руу шилжүүлэв'),
    } : null;

    const top = header?.({ addContent: () => setEditing({ date: today }), canWrite: writable, today: now });
    if (content.isError && !content.data) {
        return <div className="flex min-w-0 flex-col gap-6">{top}<Alert variant="danger">
            {content.error instanceof Error ? content.error.message : 'Контент төлөвлөгөөг ачаалж чадсангүй.'}
            <Button size="sm" variant="secondary" disabled={content.isFetching} onClick={() => void content.refetch()}>Дахин оролдох</Button>
        </Alert></div>;
    }

    const openCount = home ? home.overdue.length + home.today.filter(item => item.status !== 'published').length : 0;
    return (
        <div className="flex min-w-0 flex-col gap-6">
        {top}
        <MarketingStrip home={home} today={today} />
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="flex min-w-0 flex-col gap-6">
                <Panel
                    title="Өнөөдрийн контент"
                    sub={!home ? undefined : home.overdue.length > 0
                        ? <span className="text-status-danger">{home.overdue.length} хоцорсон</span>
                        : formatWorkdayDate(now)}
                    right={writable && <Button type="button" onClick={() => setEditing({ date: today })}><Plus aria-hidden="true" />Контент нэмэх</Button>}
                >
                    {!home ? (
                        <div className="flex flex-col gap-2 px-5 pb-5">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
                    ) : !home.overdue.length && !home.today.length ? (
                        <div className="flex flex-col items-center gap-2 px-6 pb-12 pt-8 text-center">
                            <div className="text-lg font-semibold text-foreground">Өнөөдөр нийтлэх контент төлөвлөөгүй</div>
                            <p className="max-w-md text-sm text-muted-foreground">Пост, reel, story-гоо Контент календарьт огноотой нь бүртгэвэл энд өдөр бүр гарна.</p>
                            {writable && <Button type="button" variant="secondary" className="mt-3" onClick={() => setEditing({ date: today })}><Plus aria-hidden="true" />Өнөөдрийн контент нэмэх</Button>}
                        </div>
                    ) : (
                        <div className="flex flex-col">
                            {home.overdue.length > 0 && <Group label={`Хоцорсон · сүүлийн ${OVERDUE_LOOKBACK_DAYS} хоног`} count={home.overdue.length} danger>
                                {home.overdue.map(item => <ContentRow key={item.id} item={item} today={today} actions={rowActions} onOpen={() => setEditing({ item })} />)}
                            </Group>}
                            {home.today.length > 0 && <Group label="Өнөөдөр" count={home.today.length}>
                                {home.today.map(item => <ContentRow key={item.id} item={item} today={today} actions={rowActions} onOpen={() => setEditing({ item })} />)}
                            </Group>}
                        </div>
                    )}
                    {home && openCount === 0 && home.today.length > 0 && <p className="flex items-center gap-2 px-5 py-3 text-sm font-medium text-status-success"><Check aria-hidden="true" className="size-4" />Өнөөдрийн контент бүгд нийтлэгдсэн.</p>}
                </Panel>

                <Panel
                    title="Ирэх 7 хоног"
                    sub={home ? home.emptyDays ? <span className="text-status-pending">{home.emptyDays} өдөр контентгүй</span> : 'Өдөр бүр контенттой' : undefined}
                    right={<TextLink href="/marketing/calendar">Контент календарь</TextLink>}
                >
                    {!home ? (
                        <div className="flex flex-col gap-2 px-5 pb-5">{Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div>
                    ) : (
                        <ul className="flex flex-col border-t border-border">
                            {home.upcoming.map(day => (
                                <li key={day.day} className="flex min-h-14 items-center gap-4 border-b border-border px-5 py-2 last:border-b-0">
                                    <span className="num w-28 shrink-0 text-sm font-medium text-foreground">{marketingDayLabel(day.day)}</span>
                                    {day.items.length ? (
                                        <div className="flex min-w-0 flex-1 flex-wrap gap-2">
                                            {day.items.map(item => (
                                                <button key={item.id} type="button" onClick={() => setEditing({ item })}
                                                    className="inline-flex min-h-9 max-w-full items-center gap-2 rounded-sm border border-border-strong bg-surface px-3 text-sm text-foreground transition-colors hover:bg-surface-2">
                                                    <span className="text-muted-foreground">{CONTENT_TYPE_LABEL[item.type]}</span>
                                                    <span className="truncate">{item.title}</span>
                                                    {item.status === 'ready' && <Check className="size-4 shrink-0 text-status-success" aria-label="Бэлэн" />}
                                                </button>
                                            ))}
                                        </div>
                                    ) : (
                                        <span className="flex-1 text-sm text-muted-foreground">Контентгүй</span>
                                    )}
                                    {writable && <Button type="button" size="sm" variant="ghost" onClick={() => setEditing({ date: day.day })} aria-label={`Нэмэх: ${marketingDayLabel(day.day)}-нд контент нэмэх`}><Plus aria-hidden="true" />Нэмэх</Button>}
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>
            </div>

            <div className="grid min-w-0 items-start gap-6 md:grid-cols-2 xl:grid-cols-1">
                <MonthPlan home={home} month={Number(today.slice(5, 7))} />
                <FacebookWeek />
                <MonthBudget today={today} />
            </div>

            </div>
            {editing && <ContentItemDialog
                key={'item' in editing ? editing.item.id : editing.date}
                item={'item' in editing ? editing.item : undefined}
                defaultDate={'date' in editing ? editing.date : today}
                canWrite={writable} canDelete={deletable}
                onClose={() => setEditing(null)}
                onSaved={() => { setEditing(null); void refresh(); }} />}
        </div>
    );
}

/** Дээд зурвас: нэг гадаргуу, 1px зураасаар тусгаарласан 5 тоо; гол тоо нь сарын контент төлөвлөгөө. */
function MarketingStrip({ home, today }: { home: ReturnType<typeof buildMarketingHome> | null; today: string }) {
    const month = Number(today.slice(5, 7));
    const plan = home?.month;
    const week = useLatestSocialWeek();
    const views = week.data?.metrics.find(row => row.metric === 'page_media_view') ?? null;
    const range = ubMonth();
    const ads = useDashboardQuery<{ report: MetaAdsReport }>(['marketing-ads', 'home', range.from],
        `/api/marketing/meta-ads?${new URLSearchParams(range)}`);
    const spend = ads.data?.report?.spend;
    const pending = <Skeleton className="h-8 w-24" />;
    const upcoming = home ? home.upcoming.reduce((sum, day) => sum + day.items.length, 0) : 0;
    return (
        <StatBar columns={5} className="mb-0" aria-label="Маркетингийн тойм">
            <StatTile emphasis label={`${month}-р сарын контент`}
                value={!plan ? pending : plan.planned ? <>{plan.published}<span className="text-muted-foreground">/{plan.planned}</span></> : '—'}
                helper={!plan ? undefined : plan.planned ? `${plan.pct}% нийтэлсэн · ${Math.max(0, plan.planned - plan.published - plan.overdue - plan.cancelled)} үлдсэн` : 'Энэ сард контент төлөвлөөгүй'} />
            <StatTile label="Хоцорсон контент"
                value={!home ? pending : <span className={home.overdue.length ? 'text-status-danger' : undefined}>{home.overdue.length}</span>}
                helper={`Сүүлийн ${OVERDUE_LOOKBACK_DAYS} хоногт нийтлэгдээгүй`} />
            <StatTile label="Ирэх 7 хоног"
                value={!home ? pending : upcoming}
                helper={!home ? undefined : home.emptyDays ? `${home.emptyDays} өдөр контентгүй` : 'Өдөр бүр контенттой'} />
            <StatTile label="Facebook үзэлт · 7 хоног"
                value={week.isPending ? pending : views ? count(views.value) : '—'}
                helper={week.isError ? 'Ачаалж чадсангүй' : week.isPending ? undefined : !week.data.page ? 'Хуудас холбогдоогүй' : !views || views.value === null ? 'Meta өгөөгүй' : socialDelta(views)} />
            {/* Бүх зардал ханшгүй бол дүнг доор давтахгүй; зөвхөн хэсэг нь ханшгүй бол тэр хэсгийг эх валютаар. */}
            <StatTile label={`Meta зар · ${month}-р сар`}
                value={ads.isPending ? pending : ads.isError ? '—' : formatMetaNative(spend)}
                helper={ads.isError ? 'Ачаалж чадсангүй' : ads.isPending ? undefined : !hasMetaSpend(spend) ? 'Зардал бүртгэгдээгүй'
                    : spend.complete ? `${formatMNT(spend.mnt, { compact: true })} · хадгалсан ханшаар`
                    : Object.keys(spend.native).every(c => (spend.pending[c] ?? 0) >= spend.native[c]) ? 'Ханшгүй — төгрөгт ороогүй'
                    : `${formatMetaPending(spend)} ханшгүй — төгрөгт ороогүй`} />
        </StatBar>
    );
}

/** «+12% · өмнөх 7 хоногоос» — сайн чиглэлд ногоон, муу чиглэлд улаан, өөрчлөлтгүй бол саарал. */
function socialDelta(metric: SocialWeekMetric): ReactNode {
    if (metric.delta === null) return 'Харьцуулах өгөгдөлгүй';
    const sign = metric.delta > 0 ? '+' : '';
    const value = metric.kind === 'latest' || metric.deltaPct === null ? `${sign}${count(metric.delta)}` : `${sign}${metric.deltaPct}%`;
    return <><span className={metric.delta > 0 ? 'text-status-success' : metric.delta < 0 ? 'text-status-danger' : undefined}>{value}</span>
        {metric.comparison === 'same-days' ? ' · өмнөх 7 хоногийн мөн өдрүүдээс' : ' · өмнөх 7 хоногоос'}</>;
}

function Group({ label, count, danger, children }: { label: string; count: number; danger?: boolean; children: React.ReactNode }) {
    return <div>
        <h3 className={cn('flex items-center gap-2 border-y border-border bg-surface-2 px-5 py-2 text-xs font-semibold', danger ? 'text-status-danger' : 'text-fg-2')}>
            {label}<span className="num ml-auto font-medium">{count}</span>
        </h3>
        {children}
    </div>;
}

function ContentRow({ item, today, actions, onOpen }: {
    item: ContentItem; today: string; onOpen: () => void;
    actions: { busy: string | null; onPublish: (item: ContentItem) => void; onTomorrow: (item: ContentItem) => void } | null;
}) {
    const overdue = item.scheduled_date < today && item.status !== 'published';
    const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${item.scheduled_date}T00:00:00Z`)) / 86_400_000);
    const meta = [CONTENT_TYPE_LABEL[item.type], contentPlatformLabel(item.platform), item.assigned_to].filter(Boolean).join(' · ');
    const open = item.status !== 'published' && item.status !== 'cancelled';
    const [top, bottom] = overdue ? [`${days} хоног`, 'хоцорсон'] : [item.scheduled_time?.slice(0, 5) ?? 'Цаггүй', 'өнөөдөр'];
    return (
        <div className="group flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-5 py-3.5 last:border-b-0">
            <span className={cn('w-20 shrink-0', overdue ? 'text-status-danger' : 'text-foreground')}>
                <span className="num block text-base font-semibold">{top}</span>
                <span className={cn('block text-2xs', !overdue && 'text-muted-foreground')}>{bottom}</span>
            </span>
            <div className="min-w-0 flex-1 basis-40">
                <button type="button" onClick={onOpen} className="line-clamp-2 rounded-xs text-left text-base font-medium text-foreground hover:text-brand-strong hover:underline">{item.title}</button>
                <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                    {meta || '—'}
                    {item.image_paths.length > 0 && <span className="num inline-flex items-center gap-1" title="Хавсаргасан зураг"><ImageIcon className="size-4" aria-hidden />{item.image_paths.length}</span>}
                </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
                {!overdue && <Pill tone={STATUS_TONE[item.status]} className="mr-1">{CONTENT_STATUS_LABEL[item.status]}</Pill>}
                {actions && open && <>
                    <Button type="button" size="sm" variant="tertiary" onClick={() => actions.onPublish(item)} disabled={actions.busy === item.id}><Check aria-hidden="true" />Нийтэлсэн</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => actions.onTomorrow(item)} disabled={actions.busy === item.id}><ArrowRight aria-hidden="true" />Маргааш</Button>
                </>}
            </div>
        </div>
    );
}

function MonthPlan({ home, month }: { home: ReturnType<typeof buildMarketingHome> | null; month: number }) {
    const plan = home?.month;
    return (
        <Panel title={`${month}-р сарын контент төлөвлөгөө`}
            right={<TextLink href="/marketing/calendar">Календарь</TextLink>}
            bodyClassName="flex flex-col gap-4 px-5 pb-5">
            {!plan ? <Skeleton className="h-28" /> : !plan.planned ? (
                <p className="text-sm text-muted-foreground">Энэ сард контент төлөвлөөгүй байна. Сарын пост, reel, story-гоо календарьт оруулбал гүйцэтгэл энд бодогдоно.</p>
            ) : <>
                <div>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="text-muted-foreground">Нийтэлсэн</span>
                        <span className="font-semibold text-foreground"><span className="num">{plan.published}/{plan.planned}</span> · {plan.pct}%</span>
                    </div>
                    <Progress value={plan.published} max={plan.planned} className="mt-2" />
                </div>
                {plan.byType.length > 0 && <ul className="flex flex-col gap-2.5 border-t border-border pt-3">
                    {plan.byType.map(row => (
                        <li key={row.type} className="grid grid-cols-[4.5rem_minmax(0,1fr)_3rem] items-center gap-3 text-sm">
                            <span className="text-fg-2">{row.label}</span>
                            <Progress value={row.published} max={row.planned} />
                            <span className="num text-right text-muted-foreground">{row.published}/{row.planned}</span>
                        </li>
                    ))}
                </ul>}
                {(plan.overdue > 0 || plan.cancelled > 0) && <p className="text-sm text-muted-foreground">
                    {[plan.overdue > 0 && `Хоцорсон ${plan.overdue}`, plan.cancelled > 0 && `цуцалсан ${plan.cancelled}`].filter(Boolean).join(' · ')}
                </p>}
            </>}
        </Panel>
    );
}

const FB_METRICS = ['page_media_view', 'page_post_engagements', 'page_daily_follows_unique', 'page_follows'] as const;

const shortDay = (day: string) => `${day.slice(5, 7)}.${day.slice(8)}`;

/** Сүүлд синк хийсэн Meta-гийн өдрөөр дуусах 7 хоног — явж буй долоо хоногийн өгөгдөл хараахан ирээгүй байдаг. */
function useLatestSocialWeek() {
    const { shop, user } = useAuth();
    return useQuery<SocialWeek>({
        queryKey: ['social-week', shop?.id, user?.id, 'latest'],
        queryFn: async ({ signal }) => (await dashboardJson<{ week: SocialWeek }>('/api/dashboard/marketing/social-week?latest=1', { signal, shopId: shop?.id })).week,
        enabled: !!shop?.id, staleTime: 60_000, retry: 1,
    });
}

function FacebookWeek() {
    const week = useLatestSocialWeek();
    const link = <TextLink href="/marketing/social">Сошиал</TextLink>;
    const sub = week.data?.page && week.data.syncedTo ? `7 хоног · ${shortDay(week.data.range.from)}–${shortDay(week.data.range.to)}` : undefined;
    return (
        <Panel title="Facebook хуудас" sub={sub} right={link} bodyClassName="px-5 pb-5">
            {week.isPending ? <Skeleton className="h-28" />
                : week.isError ? <p className="text-sm text-status-danger">{week.error.message}</p>
                : !week.data.page ? <p className="text-sm text-muted-foreground">Facebook хуудас холбогдоогүй. Маркетинг → Сошиал хэсэгт холбовол хуудасны долоо хоногийн үзүүлэлт энд гарна.</p>
                : !week.data.syncedTo ? <p className="text-sm text-muted-foreground">Хуудасны үзүүлэлт хараахан синк хийгдээгүй. Өдөр бүрийн синкийн дараа энд гарна.</p>
                : <>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-4">
                        {FB_METRICS.map(key => {
                            const metric = week.data.metrics.find(row => row.metric === key);
                            return metric ? <SocialMetric key={key} metric={metric} /> : null;
                        })}
                    </div>
                    <p className="mt-3 text-xs text-muted-foreground">{comparisonNote(week.data.metrics)}</p>
                    <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">
                        Нийтэлсэн пост {week.data.posts.length}{typeof week.data.posts[0]?.views === 'number' ? ` · хамгийн их үзэлттэй ${count(week.data.posts[0].views)}` : ''}
                        {' · '}{week.data.syncedTo ? `синк ${week.data.syncedTo} хүртэл` : 'синк хийгдээгүй'}
                    </p>
                </>}
        </Panel>
    );
}

/** Өөрчлөлтийг юутай харьцуулснаа нэг мөрөөр (дутуу долоо хоногт өмнөх долоо хоногийн мөн өдрүүдтэй). */
function comparisonNote(metrics: SocialWeekMetric[]) {
    const partial = metrics.some(metric => metric.comparison === 'same-days');
    return `Өөрчлөлт: ${partial ? 'өмнөх 7 хоногийн мөн өдрүүдээс' : 'өмнөх 7 хоногоос'}, дагагч 7 хоногийн өмнөхөөс.`;
}

function SocialMetric({ metric }: { metric: SocialWeekMetric }) {
    const sign = metric.delta !== null && metric.delta > 0 ? '+' : '';
    return <div className="min-w-0">
        <div className="truncate text-xs text-muted-foreground">{metric.label}</div>
        <div className="num text-lg font-semibold text-foreground">{count(metric.value)}</div>
        <div className="truncate text-xs text-muted-foreground">
            {metric.value === null ? 'Meta өгөөгүй' : metric.delta === null ? 'харьцуулах өгөгдөлгүй' : <>
                <span className={metric.delta > 0 ? 'text-status-success' : metric.delta < 0 ? 'text-status-danger' : ''}>
                    {metric.kind === 'latest' || metric.deltaPct === null ? `${sign}${count(metric.delta)}` : `${sign}${metric.deltaPct}%`}
                </span>
                {metric.kind === 'latest' ? '' : metric.days < 7 ? ` · ${metric.days}/7 өдөр` : ''}
            </>}
        </div>
    </div>;
}

function MonthBudget({ today }: { today: string }) {
    const { shop, user } = useAuth();
    const year = Number(today.slice(0, 4));
    const month = Number(today.slice(5, 7));
    const query = useQuery<BudgetResponse>({
        queryKey: ['marketing-budget', 'home', shop?.id, user?.id, year],
        queryFn: ({ signal }) => dashboardJson(`/api/marketing/budget?year=${year}`, { signal, shopId: shop?.id }),
        enabled: !!shop?.id, staleTime: 60_000, retry: 1,
    });
    const row = query.data?.overview?.months[month - 1];
    return (
        <Panel title={`${month}-р сарын төсөв`}
            right={<TextLink href="/marketing/budget">Төсөв</TextLink>}
            bodyClassName="flex flex-col gap-2 px-5 pb-5">
            {query.isPending ? <Skeleton className="h-16" />
                : query.isError ? <p className="text-sm text-status-danger">{query.error.message}</p>
                : !query.data.available || !row ? <p className="text-sm text-muted-foreground">{query.data.error || 'Төсвийн мэдээлэл алга.'}</p>
                : <>
                    <div className="flex items-baseline justify-between gap-2">
                        <span className="num text-2xl font-semibold tracking-tight text-foreground">{formatMNTShort(row.spend)}</span>
                        <span className="text-xs text-muted-foreground">{row.budget ? <>төсөв {formatMNTShort(row.budget)} · <span className={cn('font-medium', row.status === 'over' ? 'text-status-danger' : row.status === 'warn' ? 'text-status-pending' : 'text-foreground')}>{row.pct}%</span></> : 'сарын төсөв оруулаагүй'}</span>
                    </div>
                    {row.budget > 0 && <Progress value={row.spend} max={row.budget} overColor={false} />}
                    <p className="text-xs text-muted-foreground">Зарцуулалт = гар бүртгэл + Meta-гийн өдрийн зардал (ханштай нь төгрөгөөр).{query.data.spendQuality?.missingFx ? ` Ханшгүй ${query.data.spendQuality.missingFx} мөр нийтэд ороогүй.` : ''}</p>
                </>}
        </Panel>
    );
}
