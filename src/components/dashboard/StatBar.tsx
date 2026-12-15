import { type ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface StatBarProps {
    children: ReactNode;
    columns?: 2 | 3 | 4 | 5;
    className?: string;
    'aria-label'?: string;
}

const colsMap: Record<NonNullable<StatBarProps['columns']>, string> = {
    2: 'grid-cols-2',
    3: 'grid-cols-2 md:grid-cols-3',
    4: 'grid-cols-2 md:grid-cols-4',
    5: 'grid-cols-2 md:grid-cols-5',
};

/** Тоон тойм: нэг гадаргуу (v3 картын 14px радиус), 1px зураасаар тусгаарласан үзүүлэлтүүд. */
export function StatBar({ children, columns = 4, className, 'aria-label': label }: StatBarProps) {
    return <div role={label ? 'group' : undefined} aria-label={label} className={cn('mb-4 grid gap-px overflow-hidden rounded-xl border border-border bg-border [&>div]:rounded-none [&>div]:border-0', colsMap[columns], className)}>{children}</div>;
}

interface StatTileProps {
    label: string;
    value: ReactNode;
    helper?: ReactNode;
    icon?: ReactNode;
    accent?: 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';
    /** Хуудасны асуултад хариулах гол тоо — бусдаасаа том. */
    emphasis?: boolean;
    className?: string;
}

const accentMap: Record<NonNullable<StatTileProps['accent']>, string> = {
    brand: 'text-brand-strong',
    success: 'text-status-success',
    warning: 'text-status-pending',
    danger: 'text-status-danger',
    info: 'text-status-info',
    neutral: 'text-muted-foreground',
};

export function StatTile({ label, value, helper, icon, accent = 'neutral', emphasis = false, className }: StatTileProps) {
    return (
        <div className={cn('flex min-w-0 flex-col gap-2 bg-surface p-4 sm:p-5', className)}>
            <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-muted-foreground">{label}</span>
                {icon && <span className={cn('shrink-0 [&>svg]:h-4 [&>svg]:w-4', accentMap[accent])}>{icon}</span>}
            </div>
            <div className={cn('num break-words font-semibold tracking-tight text-foreground', emphasis ? 'text-[28px] leading-tight sm:text-[32px]' : 'text-xl sm:text-[24px]')}>{value}</div>
            {helper && <div className="text-[13px] leading-relaxed text-muted-foreground">{helper}</div>}
        </div>
    );
}
