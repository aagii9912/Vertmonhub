'use client';

import { useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import { ChoicePills } from '@/components/ui/ChoicePills';
import { nextMeetingDate } from '@/lib/dashboard/weekly-review';
import { formatWorkdayDate, ubDateStr } from '@/lib/utils/date';
import { cn } from '@/lib/utils';
import { AiAsk } from './AiAsk';

export type DashboardView = 'sales' | 'marketing';

/**
 * Нүүрийн толгой: огноо, мэндчилгээ, Лхагвагийн хурлын сануулга. Менежерт (`personal`) үүнээс
 * цааш шууд «Одоо залгах» гарна; захирал, маркетингт AI-аас асуух нэг мөр нэмэгдэнэ.
 */
export function WorkspaceIntro({ variant = 'sales', personal = false }: { variant?: DashboardView; personal?: boolean } = {}) {
    const { user } = useAuth();
    const [now] = useState(() => new Date());
    const name = user?.fullName?.trim();

    return (
        <section className={cn('flex flex-col gap-5', personal ? 'mb-5' : 'mb-6')}>
            <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
                <div className="min-w-0">
                    <p className="text-sm text-muted-foreground">{formatWorkdayDate(now)}</p>
                    <h1 className="mt-1 text-3xl font-semibold tracking-tight text-foreground">{name ? `Сайн байна уу, ${name}.` : 'Өнөөдрийн ажлаа цэгцэлье.'}</h1>
                </div>
                <MeetingReminder now={now} />
            </div>
            {!personal && <AiAsk variant={variant} />}
        </section>
    );
}

/** Захирлын «Борлуулалт / Маркетинг» самбар сэлгэгч. */
export function DashboardSwitch({ value, onChange }: { value: DashboardView; onChange: (view: DashboardView) => void }) {
    return <ChoicePills label="Самбар" variant="segmented" value={value} onChange={onChange}
        options={[{ key: 'sales', label: 'Борлуулалт' }, { key: 'marketing', label: 'Маркетинг' }]} />;
}

/** Дараагийн Лхагвагийн хурал — нэг мөр. Бэлтгэлийн алхмууд нь хурлын хуудсандаа байгаа. */
function MeetingReminder({ now }: { now: Date }) {
    const meeting = nextMeetingDate(now);
    const days = Math.round((Date.parse(meeting) - Date.parse(ubDateStr(now))) / 86_400_000);
    const soon = days <= 1;
    return (
        <aside aria-label="Дараагийн хурал" className="flex items-center gap-4 rounded-xl border border-border bg-surface py-2.5 pl-4 pr-2.5 shadow-xs">
            <CalendarDays aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            <div>
                <p className="text-sm font-medium text-foreground">Лхагва гарагийн хурал</p>
                <p className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="num">{Number(meeting.slice(5, 7))}.{meeting.slice(8)}</span>
                    <span className={cn(soon && 'rounded-full bg-marker-soft px-2 font-medium text-marker-ink')}>{days === 0 ? 'Өнөөдөр' : days === 1 ? 'Маргааш' : `${days} хоногийн дараа`}</span>
                </p>
            </div>
            <Button href="/dashboard/weekly" variant="tertiary">Хурлын бэлтгэл нээх</Button>
        </aside>
    );
}
