'use client';

import { Check, ChevronsUpDown } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuTrigger,
} from '@/components/ui/Dropdown';

/** Төслийн нэрээс 2 үсэг: «Мандала Гарден» → «МГ», «Elysium Residence» → «ER». */
function projectInitials(name: string): string {
    const words = name.split(/[\s&·-]+/).filter(Boolean);
    if (!words.length) return '—';
    return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
}

/**
 * Одоо ямар төсөл дээр ажиллаж байгаа — зүүн цэсний хамгийн дээр. Shop = төсөл: төсөл бүр
 * тусдаа ажлын орчин (лид, маркетинг, менежер, тайлан) тул хамгийн чухал чиг баримжаа.
 * Хэд хэдэн төсөлтэй бол дарж солино, ганц төсөлтэй бол зөвхөн нэр.
 */
export function ProjectSwitcher({ collapsed = false }: { collapsed?: boolean }) {
    const { shop, shops, switchShop } = useAuth();
    const name = shop?.name || 'Төсөл';
    const single = shops.length <= 1;
    const body = (
        <>
            <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-md bg-sidebar-primary text-sm font-semibold leading-none text-sidebar-primary-foreground">
                {projectInitials(name)}
            </span>
            {!collapsed && (
                <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-base font-semibold text-sidebar-title">{name}</span>
                    <span aria-hidden="true" className="block truncate text-2xs text-sidebar-muted">{single ? 'Vertmon Hub' : 'Төсөл солих'}</span>
                </span>
            )}
        </>
    );

    if (single) {
        return <div title={collapsed ? name : undefined} className={cn('flex min-w-0 flex-1 items-center gap-3 px-1', collapsed && 'justify-center px-0')}>{body}</div>;
    }

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <button
                    type="button"
                    aria-label={`Төсөл солих. Одоогийн төсөл: ${name}`}
                    title={collapsed ? name : undefined}
                    className={cn(
                        'flex h-[3.25rem] min-w-0 flex-1 items-center gap-3 rounded-lg px-1.5 text-left transition-colors hover:bg-sidebar-hover',
                        collapsed && 'justify-center px-0',
                    )}
                >
                    {body}
                    {!collapsed && <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-sidebar-muted" />}
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-72">
                <DropdownMenuLabel>Төсөл сонгох</DropdownMenuLabel>
                {shops.map(item => (
                    <DropdownMenuItem
                        key={item.id}
                        onSelect={() => { if (item.id !== shop?.id) void switchShop(item.id); }}
                        className={cn(item.id === shop?.id && 'font-semibold')}
                    >
                        <Check aria-hidden="true" className={cn('size-4 shrink-0', item.id === shop?.id ? 'text-brand-strong opacity-100' : 'opacity-0')} />
                        <span className="truncate">{item.name}</span>
                    </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
