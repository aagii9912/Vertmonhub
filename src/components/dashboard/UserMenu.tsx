'use client';

import Link from 'next/link';
import { ChevronDown, HelpCircle, Keyboard, LogOut, Moon, Sun, UserCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { getRoleDisplayName } from '@/lib/rbac';
import { useTheme } from '@/hooks/useTheme';
import { openShortcuts } from '@/lib/navigation/shortcuts';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/Dropdown';

/** Хүний нэрнээс 2 үсэгтэй товчлол: «Д. Номин» → «ДН». */
export function initialsOf(name?: string | null): string {
    if (!name) return '—';
    const parts = name.replace(/\./g, ' ').split(/\s+/).filter(Boolean);
    if (!parts.length) return '—';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
}

/** Дээд мөрийн профайл цэс: нэр, дүр, тохиргоо, тема, товчлол, тусламж, гарах. */
export function UserMenu() {
    const { user, signOut } = useAuth();
    const { theme, toggle } = useTheme();
    const displayName = user?.fullName || user?.email?.split('@')[0] || 'Хэрэглэгч';
    const role = user?.role || 'viewer';

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <button
                    type="button"
                    aria-label={`Профайл: ${displayName}`}
                    className="flex h-11 items-center gap-2 rounded-full pl-1 pr-2.5 text-sm font-medium text-foreground transition-colors hover:bg-surface-2"
                >
                    <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-3 text-2xs font-semibold text-foreground">
                        {initialsOf(displayName)}
                    </span>
                    <span className="hidden max-w-36 truncate xl:inline">{displayName}</span>
                    <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground" />
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel className="flex flex-col gap-0.5 py-2">
                    <span className="truncate text-sm font-semibold text-foreground">{displayName}</span>
                    {user?.email && <span className="truncate text-xs font-normal text-muted-foreground">{user.email}</span>}
                    <span className="truncate text-xs font-normal text-muted-foreground">{getRoleDisplayName(role)}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                    <Link href="/dashboard/settings">
                        <UserCircle aria-hidden="true" /> Профайл ба тохиргоо
                    </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={toggle}>
                    {theme === 'dark'
                        ? (<><Sun aria-hidden="true" /> Цайвар тема</>)
                        : (<><Moon aria-hidden="true" /> Бараан тема</>)}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openShortcuts()}>
                    <Keyboard aria-hidden="true" /> Гарын товчлол
                    <kbd className="num ml-auto rounded-xs bg-surface-2 px-2 text-2xs leading-6 text-muted-foreground">?</kbd>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                    <Link href="/help">
                        <HelpCircle aria-hidden="true" /> Тусламж
                    </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void signOut()} className="text-status-danger">
                    <LogOut aria-hidden="true" /> Гарах
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
