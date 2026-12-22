import React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import Link from 'next/link';
import { cn } from '@/lib/utils';

/**
 * Товчны гурван хүч — «ногоон = дарна»:
 *  primary   — дүүргэсэн ногоон: дэлгэцийн ганц гол алхам;
 *  secondary — хүрээтэй цагаан: туслах үйлдэл; tertiary — зөөлөн ногоон: хажуугийн санал болгох үйлдэл;
 *  ghost     — хүрээгүй: мөр доторх жижиг үйлдэл, link — текстэн холбоос, danger — буцаахгүй устгах.
 */
const buttonVariants = cva(
    'inline-flex items-center justify-center rounded-md font-medium whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 disabled:pointer-events-none [&_svg]:shrink-0',
    {
        variants: {
            variant: {
                primary:
                    'bg-brand text-brand-fg hover:bg-brand-hover active:bg-brand-hover',
                secondary:
                    'bg-surface text-foreground border border-border-strong hover:border-control hover:bg-surface-2 active:bg-surface-3',
                tertiary:
                    'bg-brand-soft text-brand-strong hover:bg-surface-3 active:bg-surface-3',
                danger:
                    'bg-destructive text-destructive-foreground hover:opacity-90 active:opacity-80',
                ghost:
                    'text-muted-foreground hover:bg-surface-2 hover:text-foreground active:bg-surface-3',
                outline:
                    'border border-border-strong bg-transparent text-foreground hover:border-control hover:bg-surface-2 active:bg-surface-3',
                link:
                    'text-brand-strong underline-offset-4 hover:underline px-0 min-h-0',
            },
            size: {
                // 36 / 40 / 48; нарийн дэлгэцэд (нэвтрэх, нийтийн хуудас) 44.
                sm: 'h-11 px-3.5 text-xs gap-1.5 md:h-9 [&_svg]:size-4',
                md: 'h-11 px-4 text-sm gap-2 md:h-10 [&_svg]:size-[18px]',
                lg: 'h-12 px-6 text-base gap-2 [&_svg]:size-5',
                icon: 'h-11 w-11 p-0 md:size-10 [&_svg]:size-5',
                iconSm: 'size-9 p-0 [&_svg]:size-[18px]',
            },
        },
        defaultVariants: {
            variant: 'primary',
            size: 'md',
        },
    }
);

export interface ButtonProps
    extends React.ButtonHTMLAttributes<HTMLButtonElement>,
        VariantProps<typeof buttonVariants> {
    href?: string;
    isLoading?: boolean;
}

const SpinnerIcon = () => (
    <svg
        className="animate-spin h-4 w-4"
        fill="none"
        viewBox="0 0 24 24"
        role="status"
        aria-label="Ачаалж байна"
    >
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
    </svg>
);

/**
 * API route (OAuth эхлэл, татах файл) руу next/link ашиглавал prefetch эсвэл клиент навигаци
 * route-ийг дахин ажиллуулж OAuth state cookie-г дарж бичдэг. Тиймээс энгийн <a> — бүтэн навигаци.
 */
export const isApiHref = (href: string) => href.startsWith('/api/');
/** Утас, имэйлийн холбоос: клиент навигаци биш, төхөөрөмжийн өөрийн үйлдэл. */
const isDeviceHref = (href: string) => /^(tel|mailto):/.test(href);

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
    ({ className, variant, size, isLoading, href, children, ...props }, ref) => {
        if (href) {
            const classes = cn(buttonVariants({ variant, size, className }));
            // Товчны нэр, тайлбар холбоос хэлбэрт ч хадгалагдана.
            const shared = { className: classes, title: props.title, 'aria-label': props['aria-label'] };
            if (isApiHref(href) || isDeviceHref(href)) {
                return (
                    <a href={href} {...shared}>
                        {isLoading && <SpinnerIcon />}
                        {children}
                    </a>
                );
            }
            return (
                <Link href={href} {...shared}>
                    {isLoading && <SpinnerIcon />}
                    {children}
                </Link>
            );
        }

        return (
            <button
                className={cn(buttonVariants({ variant, size, className }))}
                ref={ref}
                aria-busy={isLoading}
                {...props}
                disabled={isLoading || props.disabled}
            >
                {isLoading && <SpinnerIcon />}
                {children}
            </button>
        );
    }
);
Button.displayName = 'Button';

export { Button, buttonVariants };
