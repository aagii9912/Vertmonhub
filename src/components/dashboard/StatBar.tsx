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

/** Тоон тойм: нэг цагаан гадаргуу, нимгэн зураасаар тусгаарласан хэдхэн тоо. Дээд тал нь 4. */
export function StatBar({ children, columns = 4, className, 'aria-label': label }: StatBarProps) {
    return <div role={label ? 'group' : undefined} aria-label={label} className={cn('mb-5 grid gap-px overflow-hidden rounded-xl border border-border bg-border shadow-xs [&>div]:rounded-none [&>div]:border-0 [&>div]:shadow-none', colsMap[columns], className)}>{children}</div>;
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
        <div className={cn('flex min-w-0 flex-col gap-1 bg-surface p-5', className)}>
            <div className="flex items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">{label}</span>
                {icon && <span className={cn('shrink-0 [&>svg]:size-5', accentMap[accent])}>{icon}</span>}
            </div>
            <div className={cn('num break-words font-semibold tracking-tight text-foreground', emphasis ? 'text-3xl' : 'text-2xl')}>{value}</div>
            {helper && <div className="text-xs text-muted-foreground">{helper}</div>}
        </div>
    );
}
