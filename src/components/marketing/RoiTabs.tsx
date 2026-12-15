'use client';

import Link from 'next/link';
import { cn } from '@/lib/utils';

/** «Өгөөж (ROI)» хэсгийн дотоод табууд: Meta зарын өгөөж ба маркетингийн лид, гэрээний тайлан. */
export const ROI_TABS = [
    { key: 'meta', label: 'Meta зарын өгөөж', href: '/dashboard/marketing-roi' },
    { key: 'overview', label: 'Лид ба гэрээ', href: '/marketing/performance' },
    { key: 'department', label: 'Албаны KPI', href: '/marketing/performance?tab=department' },
    { key: 'team', label: 'Багийн гүйцэтгэл', href: '/marketing/performance?tab=team' },
    { key: 'records', label: 'Бүртгэл', href: '/marketing/performance?tab=records' },
] as const;

export type RoiTabKey = typeof ROI_TABS[number]['key'];

/**
 * `onSelect` өгвөл «Лид ба гэрээ»-ийн табууд хуудсаа дахин ачаалахгүй (сонгосон хугацаа үлдэнэ);
 * Meta зарын таб үргэлж холбоос.
 */
export function RoiTabs({ active, onSelect }: { active: RoiTabKey; onSelect?: (key: Exclude<RoiTabKey, 'meta'>) => void }) {
    return (
        <nav aria-label="Өгөөжийн тайлан" className="flex min-w-0 gap-1 overflow-x-auto">
            {ROI_TABS.map((tab) => {
                const selected = tab.key === active;
                const className = cn(
                    'inline-flex min-h-9 shrink-0 items-center rounded-lg px-3 text-[13px] font-medium transition-colors',
                    selected ? 'bg-surface-2 text-foreground' : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
                );
                const key = tab.key;
                if (onSelect && key !== 'meta') {
                    return <button key={key} type="button" aria-pressed={selected} className={className} onClick={() => onSelect(key)}>{tab.label}</button>;
                }
                return <Link key={key} href={tab.href} aria-current={selected ? 'page' : undefined} className={className}>{tab.label}</Link>;
            })}
        </nav>
    );
}
