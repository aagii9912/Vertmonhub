'use client';

import { type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { usePageTitle } from '@/lib/navigation/pageTitle';
import { MoreMenu, type MoreMenuEntry } from '@/components/ui/MoreMenu';

interface BreadcrumbItem {
    label: string;
    href?: string;
}

interface PageHeaderProps {
    title: string;
    /** Нэг өгүүлбэр: энд юу хийдэг вэ. Урт тайлбарыг `Explain`-д. */
    subtitle?: string;
    /** Жагсаалтын нийт тоо — гарчгийн хажууд. Мэдэгдэхгүй бол бүү дамжуул. */
    count?: number | null;
    /** @deprecated Header замын мөрийг өөрөө харуулна */
    eyebrow?: string;
    /** Дэлгэцийн ганц ногоон товч. */
    primaryAction?: ReactNode;
    /** Байнга хэрэгтэй 1–2 туслах үйлдэл. Үлдсэнийг `moreActions`-д. */
    secondaryActions?: ReactNode;
    /** Ховор үйлдлүүд (экспорт, импорт, тохиргоо) — «Бусад» цэсэнд. */
    moreActions?: MoreMenuEntry[];
    /** @deprecated Header замын мөрийг nav.ts-ээс өөрөө гаргана */
    breadcrumbs?: BreadcrumbItem[];
    className?: string;
}

/**
 * Хуудасны толгой: том гарчиг, нэг өгүүлбэр, нэг гол товч.
 * `usePageTitle` нь shell-ийн замын мөрийг тохируулна; h1 энд нэг удаа гарна.
 */
export function PageHeader({ title, subtitle, count, primaryAction, secondaryActions, moreActions, className }: PageHeaderProps) {
    usePageTitle(title);
    const hasMore = !!moreActions?.some(Boolean);
    const hasActions = !!(primaryAction || secondaryActions || hasMore);
    return (
        <header className={cn('mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-4', className)}>
            <div className="min-w-0 flex-1 basis-80">
                <div className="flex flex-wrap items-baseline gap-x-3">
                    <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
                    {count != null && <span className="num text-lg text-muted-foreground">{count.toLocaleString('en-US')}</span>}
                </div>
                {subtitle && <p className="mt-1.5 max-w-3xl text-sm text-muted-foreground">{subtitle}</p>}
            </div>
            {hasActions && (
                <div className="flex flex-wrap items-center gap-2.5">
                    {secondaryActions}
                    {hasMore && <MoreMenu items={moreActions ?? []} />}
                    {primaryAction}
                </div>
            )}
        </header>
    );
}
