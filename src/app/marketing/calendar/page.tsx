'use client';

import React, { useState } from 'react';
import { userCanDelete } from '@/lib/rbac';
import { useQueryClient } from '@tanstack/react-query';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { CalendarDays, Check, Plus, ChevronLeft, ChevronRight } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useDashboardQuery } from '@/hooks/useDashboardQuery';
import { useModuleAccess } from '@/hooks/useModuleAccess';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { Spinner } from '@/components/ui/Spinner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/Alert';
import { ContentItemDialog } from '@/components/marketing/ContentItemDialog';
import { CONTENT_STATUS_LABEL, summarizeContentPlan, type ContentItem } from '@/lib/marketing/content-plan';
import { StatBar, StatTile } from '@/components/dashboard/StatBar';
import { ubDateStr } from '@/lib/utils/date';
import { cn } from '@/lib/utils';

/** Локал календарийн `YYYY-MM-DD` (toISOString нь UTC руу шилжиж УБ-д нэг өдөр хасдаг). */
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Төлөвөөр нэг утгатай өнгө: нийтэлсэн = амжилт, хоцорсон = аюул, бусад нь саарал (хэрэглэгчийн дурын өнгө биш). */
function chipTone(item: ContentItem, today: string) {
    if (item.status === 'published') return 'bg-status-success-soft text-status-success';
    if (item.status === 'cancelled') return 'bg-surface-2 text-muted-foreground line-through';
    if (item.scheduled_date < today) return 'bg-status-danger-soft text-status-danger';
    if (item.status === 'ready') return 'bg-status-info-soft text-status-info';
    return 'bg-surface-2 text-foreground';
}

/** Маркетингийн албаны өөрийн төлөвлөгөө: контент бүрийн огноо, төлөв, хариуцагч, постер. */
export default function CalendarPage() {
    const { user } = useAuth();
    const { canWrite } = useModuleAccess();
    const queryClient = useQueryClient();
    const [currentDate, setCurrentDate] = useState(new Date());
    const [editing, setEditing] = useState<ContentItem | { date: string } | null>(null);
    const writable = canWrite('marketing-roi');
    const deletable = writable && userCanDelete(user, 'marketing-roi');

    const startOfMonth = ymd(new Date(currentDate.getFullYear(), currentDate.getMonth(), 1));
    const endOfMonth = ymd(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0));
    // Сар солиход өмнөх сарын мөрүүд түр үлдэнэ (шинэ сарын өдрүүдтэй таарахгүй тул нүдэнд гарахгүй) — хуудас бүхэлдээ spinner болж анивчихгүй.
    const { data, isLoading, isPlaceholderData, error, isFetching, refetch } = useDashboardQuery<{ items: ContentItem[] }>(
        ['marketing-calendar', startOfMonth, endOfMonth],
        `/api/marketing/content-plan?from=${startOfMonth}&to=${endOfMonth}`,
        { keepPreviousData: true },
    );
    const items = data?.items ?? [];
    const today = ubDateStr();
    const month = summarizeContentPlan(items, { from: startOfMonth, to: endOfMonth }, today);

    const daysInMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
    const firstDayOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getDay();
    // Хөтөч бүр mn-MN сарын нэргүй байж болно («December 2026») — шууд бичнэ.
    const monthName = `${currentDate.getFullYear()} оны ${currentDate.getMonth() + 1}-р сар`;

    const prevMonth = () => setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
    const nextMonth = () => setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));

    const getItemsForDay = (day: number) => {
        const dateStr = ymd(new Date(currentDate.getFullYear(), currentDate.getMonth(), day));
        return items.filter(item => item.scheduled_date === dateStr);
    };

    if (isLoading) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <div className="flex items-center gap-3">
                    <Spinner />
                    <span className="text-muted-foreground">Татаж байна...</span>
                </div>
            </div>
        );
    }

    return (
        <div>
            <PageHeader
                title="Контент календарь"
                subtitle="Маркетингийн албаны контент төлөвлөгөө ба гүйцэтгэл"
                primaryAction={writable ? (
                    <Button onClick={() => setEditing({ date: ymd(new Date()) })}>
                        <Plus className="w-4 h-4" />
                        Шинэ контент
                    </Button>
                ) : undefined}
            />

            <Card>
                <CardContent className="p-4">
                    {/* Month navigation */}
                    <div className="flex items-center justify-between mb-6">
                        <Button variant="ghost" size="iconSm" aria-label="Өмнөх сар" onClick={prevMonth}>
                            <ChevronLeft className="w-5 h-5" />
                        </Button>
                        <h2 className="heading-section flex items-center gap-2 text-lg text-foreground capitalize">
                            {monthName}
                            {isPlaceholderData && <Spinner size="sm" label="Сарын контент ачаалж байна" />}
                        </h2>
                        <Button variant="ghost" size="iconSm" aria-label="Дараах сар" onClick={nextMonth}>
                            <ChevronRight className="w-5 h-5" />
                        </Button>
                    </div>

                    {error && !data ? (
                        <Alert variant="danger">
                            <AlertTitle>Контент календарь татахад алдаа гарлаа</AlertTitle>
                            <AlertDescription>{error.message}</AlertDescription>
                            <Button variant="secondary" size="sm" className="mt-1 self-start" disabled={isFetching} onClick={() => void refetch()}>Дахин оролдох</Button>
                        </Alert>
                    ) : (
                        <>
                            {!isPlaceholderData && month.planned > 0 && <>
                                <StatBar columns={4} className="mb-4">
                                    <StatTile emphasis label="Нийтэлсэн" value={<>{month.published}<span className="text-muted-foreground">/{month.planned}</span></>}
                                        helper={month.pct !== null ? `${month.pct}% · сарын төлөвлөгөөнөөс` : undefined} />
                                    <StatTile label="Хоцорсон" value={<span className={month.overdue ? 'text-status-danger' : undefined}>{month.overdue}</span>} helper="Огноо нь өнгөрсөн, нийтлэгдээгүй" />
                                    <StatTile label="Нийтлэх үлдсэн" value={Math.max(0, month.planned - month.published - month.overdue)} helper="Өнөөдрөөс сарын эцэс хүртэл" />
                                    <StatTile label="Цуцалсан" value={month.cancelled} />
                                </StatBar>
                                <p className="sr-only" aria-label="Сарын гүйцэтгэл">
                                    Төлөвлөсөн {month.planned} · Нийтэлсэн {month.published}{month.pct !== null ? ` (${month.pct}%)` : ''}{month.overdue > 0 ? ` · Хоцорсон ${month.overdue}` : ''}
                                </p>
                            </>}
                            {/* Calendar grid */}
                            <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-border bg-border">
                                {['Даваа', 'Мягмар', 'Лхагва', 'Пүрэв', 'Баасан', 'Бямба', 'Ням'].map(d => (
                                    <div key={d} className="bg-surface px-2 py-2 text-2xs font-medium text-muted-foreground">{d}</div>
                                ))}
                                {Array.from({ length: firstDayOfMonth === 0 ? 6 : firstDayOfMonth - 1 }).map((_, i) => (
                                    <div key={`empty-${i}`} className="min-h-[104px] bg-surface-2/40 p-2" />
                                ))}
                                {Array.from({ length: daysInMonth }).map((_, i) => {
                                    const day = i + 1;
                                    const dayItems = getItemsForDay(day);
                                    const isToday = new Date().getDate() === day && new Date().getMonth() === currentDate.getMonth() && new Date().getFullYear() === currentDate.getFullYear();
                                    return (
                                        <div key={day} className="group/day min-h-[104px] bg-surface p-2">
                                            <div className="flex items-center justify-between">
                                                <span className={cn('inline-flex size-6 items-center justify-center rounded-full text-[13px] tabular-nums', isToday ? 'bg-brand font-semibold text-brand-fg' : 'text-fg-2')}
                                                    aria-current={isToday ? 'date' : undefined}>{day}</span>
                                                {writable && <button type="button" aria-label={`${day}-нд контент нэмэх`} onClick={() => setEditing({ date: ymd(new Date(currentDate.getFullYear(), currentDate.getMonth(), day)) })}
                                                    className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-surface-2 hover:text-foreground focus:opacity-100 group-hover/day:opacity-100 focus-ring">
                                                    <Plus className="size-3.5" />
                                                </button>}
                                            </div>
                                            <div className="mt-1 space-y-1">
                                                {dayItems.slice(0, 3).map(item => (
                                                    <button key={item.id} type="button" onClick={() => setEditing(item)}
                                                        title={`${item.title} · ${item.status !== 'published' && item.status !== 'cancelled' && item.scheduled_date < today ? 'Хоцорсон' : CONTENT_STATUS_LABEL[item.status]}`}
                                                        className={cn('flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left text-2xs font-medium focus-ring', chipTone(item, today))}>
                                                        {item.status === 'published' && <Check className="size-3 shrink-0" aria-label="Нийтэлсэн" />}
                                                        <span className="truncate">{item.title}</span>
                                                    </button>
                                                ))}
                                                {dayItems.length > 3 && <p className="text-2xs text-muted-foreground">+{dayItems.length - 3}</p>}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            {!isPlaceholderData && items.length === 0 && (
                                <div className="flex flex-col items-center justify-center py-8 mt-4">
                                    <CalendarDays className="mb-3 size-8 text-muted-foreground" />
                                    <p className="text-muted-foreground">Энэ сард контент төлөвлөгдөөгүй байна</p>
                                </div>
                            )}
                        </>
                    )}
                </CardContent>
            </Card>

            {editing && <ContentItemDialog key={'id' in editing ? editing.id : 'new'} item={'id' in editing ? editing : undefined} defaultDate={'date' in editing ? editing.date : ymd(new Date())}
                canWrite={writable} canDelete={deletable} onClose={() => setEditing(null)}
                onSaved={() => { setEditing(null); void queryClient.invalidateQueries({ queryKey: ['marketing-calendar'] }); void queryClient.invalidateQueries({ queryKey: ['content-plan'] }); }} />}
        </div>
    );
}
