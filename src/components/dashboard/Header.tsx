'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CalendarPlus, ChevronDown, ListPlus, Plus, Search, Sparkles, UserPlus } from 'lucide-react';
import { getBreadcrumb, getDocumentTitle, getNavTitle } from '@/lib/navigation/nav';
import { openCommandPalette, openQuickCreate } from '@/lib/navigation/commandPalette';
import { isTypingTarget } from '@/lib/navigation/shortcuts';
import { onPageTitle } from '@/lib/navigation/pageTitle';
import { openAiPanel } from '@/lib/ai/context';
import { Button } from '@/components/ui/Button';
import { UserMenu } from '@/components/dashboard/UserMenu';
import { useDashboardMode } from '@/hooks/useDashboardMode';
import { useModuleAccess } from '@/hooks/useModuleAccess';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/Dropdown';

/**
 * Дээд мөр (64px, --header-h) — Дизайн 2.0: хаанаас ч хийдэг дөрвөн зүйл, бүгд нэртэй.
 *
 * Хайлт (⌘K), «Шинэ» (лид, уулзалт, ажил), «AI туслах» (⌘J), профайл. Дэд хуудсанд зүүн талд
 * буцах зам («Лид / Шатаар»); нэг түвшний хуудсанд гарчиг нь хуудсандаа байгаа тул давтахгүй.
 * Төсөл, мессежийн тоо, тусламж зүүн цэсэнд. Гарчиг браузерын табд мөн бичигдэнэ.
 */
export function Header() {
    const pathname = usePathname() || '';
    const { data: dashboardMode } = useDashboardMode();
    const [override, setOverride] = useState<string | null>(null);
    useEffect(() => onPageTitle(setOverride), []);
    useEffect(() => setOverride(null), [pathname]);

    const crumbs = getBreadcrumb(pathname);
    const navTitle = pathname === '/dashboard' ? (dashboardMode?.mode === 'personal' ? 'Өнөөдөр' : 'Самбар') : getNavTitle(pathname);
    const title = override ?? navTitle;
    // Бичлэгийн нэр (жишээ: гэрээний дугаар) ирвэл замын мөрийн сүүлийн хэсгийг солино.
    // Танигдаагүй замд (404 г.м.) хуудас өөрөө гарчиг өгөөгүй бол зөвхөн төсөл харагдана.
    const trail = crumbs.length > 1
        ? crumbs.map((c, i) => (i === crumbs.length - 1 ? { ...c, name: title } : c))
        : crumbs.length === 1 || override ? [{ name: title }] : [];

    useEffect(() => {
        document.title = getDocumentTitle(title);
    }, [title]);

    // N товчлуур — түргэн бүртгэл (физик товчоор: кирилл байрлалд ч). Оролтод бичиж байхад ажиллахгүй.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.code !== 'KeyN' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
            if (isTypingTarget(document.activeElement) || document.querySelector('[role="dialog"]')) return;
            e.preventDefault();
            openQuickCreate('lead');
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    return (
        <header
            className="sticky top-0 z-30 flex shrink-0 items-center gap-4 border-b border-border bg-background px-6 xl:px-8"
            style={{ height: 'var(--header-h)' }}
        >
            {trail.length > 1 && (
                <nav aria-label="Замын мөр" className="flex min-w-0 max-w-[45%] items-center gap-2 text-sm">
                    {trail.map((c, i) => {
                        const last = i === trail.length - 1;
                        return (
                            <React.Fragment key={`${c.name}-${i}`}>
                                {i > 0 && <span aria-hidden="true" className="text-border-strong">/</span>}
                                {last ? (
                                    <span aria-current="page" className="truncate text-muted-foreground">{c.name}</span>
                                ) : 'href' in c && c.href ? (
                                    <Link href={c.href} className="shrink-0 rounded-xs font-medium text-brand-strong hover:underline">
                                        {c.name}
                                    </Link>
                                ) : (
                                    <span className="truncate text-muted-foreground">{c.name}</span>
                                )}
                            </React.Fragment>
                        );
                    })}
                </nav>
            )}

            <button
                type="button"
                onClick={openCommandPalette}
                className="flex h-11 min-w-0 max-w-md flex-1 items-center gap-3 rounded-full border border-border-strong bg-surface pl-4 pr-3 text-left text-sm text-muted-foreground transition-colors hover:border-control hover:text-foreground"
            >
                <Search aria-hidden="true" className="size-[18px] shrink-0" />
                <span className="truncate">Хайх: нэр, утас, дугаар</span>
                <kbd className="num ml-auto hidden shrink-0 rounded-xs bg-surface-2 px-2 text-2xs leading-6 xl:inline">⌘K</kbd>
            </button>

            <div className="ml-auto flex shrink-0 items-center gap-2">
                <NewMenu />
                <AiButton />
                <UserMenu />
            </div>
        </header>
    );
}

/** «+ Шинэ» — эрхтэй зүйлсээ л санал болгоно (сервер дахин шалгана). */
function NewMenu() {
    const { can, canWrite } = useModuleAccess();
    const items = [
        canWrite('leads') && { kind: 'lead' as const, label: 'Лид', icon: UserPlus, hint: 'N' },
        canWrite('viewings') && { kind: 'meeting' as const, label: 'Уулзалт', icon: CalendarPlus },
        can('dashboard') && { kind: 'task' as const, label: 'Ажил', icon: ListPlus },
    ].filter((item): item is NonNullable<typeof item> & object => !!item);
    if (!items.length) return null;

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button type="button" variant="tertiary">
                    <Plus aria-hidden="true" />
                    Шинэ
                    <ChevronDown aria-hidden="true" className="!size-4" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
                {items.map(({ kind, label, icon: Icon, hint }) => (
                    <DropdownMenuItem key={kind} onSelect={() => openQuickCreate(kind)}>
                        <Icon aria-hidden="true" /> {label}
                        {hint && <kbd className="num ml-auto rounded-xs bg-surface-2 px-2 text-2xs leading-6 text-muted-foreground">{hint}</kbd>}
                    </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

function AiButton() {
    const { can } = useModuleAccess();
    if (!can('ai-assistant')) return null;

    return (
        <Button type="button" variant="ghost" onClick={() => openAiPanel()} aria-label="AI туслах (⌘J)" title="AI туслах (⌘J)">
            <Sparkles aria-hidden="true" className="text-brand-strong" />
            AI туслах
        </Button>
    );
}
