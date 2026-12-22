import React, { forwardRef } from 'react';
import { cn } from '@/lib/utils';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
    children: React.ReactNode;
    hover?: boolean;
    interactive?: boolean;
    variant?: 'default' | 'elevated' | 'ghost' | 'muted';
}

const variantClasses: Record<NonNullable<CardProps['variant']>, string> = {
    default: 'bg-surface border border-border shadow-xs',
    elevated: 'bg-surface border border-border shadow-md',
    ghost: 'bg-transparent border border-transparent',
    muted: 'bg-surface-2 border border-transparent',
};

/** Цагаан карт: 16px булан, нимгэн хүрээ, агаартай дотор зай. Карт дотор карт бүү тавь. */
export const Card = forwardRef<HTMLDivElement, CardProps>(
    ({ children, className = '', hover = false, interactive = false, variant = 'default', ...props }, ref) => {
        return (
            <div
                ref={ref}
                className={cn(
                    'rounded-xl',
                    variantClasses[variant],
                    hover && 'transition-colors duration-150 hover:border-border-strong',
                    interactive &&
                        'cursor-pointer transition-[border-color,background-color] duration-150 hover:border-brand hover:bg-surface-2/50 outline-none',
                    className,
                )}
                {...props}
            >
                {children}
            </div>
        );
    }
);

Card.displayName = 'Card';

export function CardHeader({ children, className = '' }: { children: React.ReactNode; className?: string }) {
    return <div className={cn('flex flex-wrap items-center gap-3 px-5 pt-5 pb-1', className)}>{children}</div>;
}

export function CardContent({ children, className = '' }: { children: React.ReactNode; className?: string }) {
    return <div className={cn('p-5', className)}>{children}</div>;
}

export function CardTitle({ children, className = '' }: { children: React.ReactNode; className?: string }) {
    return <h3 className={cn('text-lg font-semibold text-foreground [&_svg]:size-5', className)}>{children}</h3>;
}

export function CardDescription({ children, className = '' }: { children: React.ReactNode; className?: string }) {
    return <p className={cn('text-sm text-muted-foreground', className)}>{children}</p>;
}
