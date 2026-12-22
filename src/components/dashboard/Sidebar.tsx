'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, ChevronsLeft, ChevronsRight, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { NAV_SECTIONS, ADMIN_NAV, BOTTOM_NAV, isNavItemActive, isSuperAdminRoute, type NavItem } from '@/lib/navigation/nav';
import { useSidebarCollapsed } from '@/hooks/useSidebarCollapsed';
import { useDashboardMode } from '@/hooks/useDashboardMode';
import { useNavCounts } from '@/hooks/useNavCounts';
import { useModuleAccess } from '@/hooks/useModuleAccess';
import { ProjectSwitcher } from '@/components/dashboard/ProjectSwitcher';
import { FeedbackWidget } from '@/components/feedback/FeedbackWidget';
import { sidebarRowClass } from '@/components/dashboard/sidebar-row';

/**
 * Зүүн цэс (Дизайн 2.0) — 248px, хумихад 72px.
 *
 * Дээр нь төсөл (төсөл бүр тусдаа өгөгдөл тул хамгийн түрүүнд харагдана), дараа нь өдөр
 * тутмын дөрөв (Өнөөдөр, Лид, Уулзалт, Мессеж), Борлуулалт, Үр дүн, super_admin-д
 * «Удирдлага»; доор нь Тохиргоо, Тусламж. Хайлт, «Шинэ», AI, профайл дээд мөрөнд.
 */
export function Sidebar() {
    const pathname = usePathname() || '';
    const { collapsed, toggle } = useSidebarCollapsed();
    const counts = useNavCounts();
    const { data: dashboardMode } = useDashboardMode();
    const { can, isSuperAdmin } = useModuleAccess();
    const dashboardName = dashboardMode?.mode === 'personal' ? 'Өнөөдөр' : 'Самбар';

    const sections = useMemo(
        () => NAV_SECTIONS
            .filter((section) => !section.superAdmin || isSuperAdmin)
            .map((section) => ({ ...section, items: section.items.filter((item) => item.superAdmin ? isSuperAdmin : can(item.module)) }))
            .filter((section) => section.items.length > 0),
        [can, isSuperAdmin],
    );
    const bottom = BOTTOM_NAV.filter((item) => can(item.module));

    // Удирдлага: админ хуудсан дээр байхад нээлттэй, бусад үед хумигдсан (дарж нээнэ).
    const onAdmin = isSuperAdminRoute(pathname);
    const [adminOpen, setAdminOpen] = useState(false);
    const adminExpanded = onAdmin || adminOpen;

    const label = (item: NavItem): NavItem => (item.href === '/dashboard' ? { ...item, name: dashboardName } : item);

    return (
        <aside
            className={cn(
                'fixed inset-y-0 left-0 z-40 flex flex-col',
                'border-r border-sidebar-border bg-sidebar text-sidebar-foreground',
                'w-[var(--sidebar-w)] transition-[width] duration-200 ease-out',
            )}
        >
            <div className="flex h-[var(--header-h)] shrink-0 items-center px-3">
                <ProjectSwitcher collapsed={collapsed} />
            </div>

            <nav className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pt-2 pb-3" aria-label="Үндсэн цэс">
                {sections.map((section, index) => {
                    const isAdmin = section.id === 'admin';
                    const open = !isAdmin || adminExpanded;
                    // Хумисан үед: удирдлагын 9 icon биш ганц «Удирдлага» (админ хуудсан дээр бүгд).
                    if (isAdmin && collapsed && !adminExpanded) {
                        return (
                            <div key={section.id} className="mt-3 flex flex-col gap-0.5">
                                <Divider />
                                <NavRow item={{ name: 'Удирдлага', href: ADMIN_NAV[0].href, icon: ShieldCheck, module: '', superAdmin: true }} pathname={pathname} collapsed />
                            </div>
                        );
                    }
                    return (
                        <div key={section.id} className={cn('flex flex-col gap-0.5', index > 0 && 'mt-3')}>
                            {section.label && (collapsed ? <Divider /> : isAdmin ? (
                                <button
                                    type="button"
                                    onClick={() => setAdminOpen((v) => !v)}
                                    aria-expanded={adminExpanded}
                                    disabled={onAdmin}
                                    className={cn(sidebarRowClass, 'text-sidebar-foreground disabled:cursor-default disabled:hover:bg-transparent')}
                                >
                                    <ShieldCheck aria-hidden="true" className="size-5 shrink-0 text-sidebar-muted" strokeWidth={1.75} />
                                    {section.label}
                                    <ChevronDown aria-hidden="true" className={cn('ml-auto size-4 text-sidebar-muted transition-transform', !adminExpanded && '-rotate-90')} />
                                </button>
                            ) : (
                                <p className="flex h-8 items-center px-3 text-2xs font-medium text-sidebar-muted">{section.label}</p>
                            ))}
                            {open && section.items.map((item) => (
                                <NavRow
                                    key={item.href}
                                    item={label(item)}
                                    pathname={pathname}
                                    collapsed={collapsed}
                                    count={item.countKey ? counts[item.countKey] : undefined}
                                />
                            ))}
                        </div>
                    );
                })}
            </nav>

            <div className="flex shrink-0 flex-col gap-0.5 border-t border-sidebar-border px-3 py-2.5">
                {bottom.map((item) => <NavRow key={item.href} item={item} pathname={pathname} collapsed={collapsed} />)}
                <FeedbackWidget collapsed={collapsed} />
                <button
                    type="button"
                    onClick={toggle}
                    className={cn(sidebarRowClass, 'text-sidebar-muted', collapsed && 'justify-center px-0')}
                    aria-label={collapsed ? 'Цэсийг дэлгэх' : 'Цэсийг хумих'}
                    title={collapsed ? 'Цэсийг дэлгэх' : undefined}
                >
                    {collapsed
                        ? <ChevronsRight aria-hidden="true" className="size-5" strokeWidth={1.75} />
                        : (<><ChevronsLeft aria-hidden="true" className="size-5" strokeWidth={1.75} /> Цэсийг хумих</>)}
                </button>
            </div>
        </aside>
    );
}

function Divider() {
    return <div aria-hidden="true" className="mx-auto mb-1 h-px w-8 bg-sidebar-border" />;
}

function NavRow({
    item,
    pathname,
    collapsed,
    count,
}: {
    item: NavItem;
    pathname: string;
    collapsed: boolean;
    count?: number;
}) {
    const active = isNavItemActive(item, pathname);
    const Icon = item.icon;
    const hasCount = typeof count === 'number' && count > 0;
    // Хариу хүлээж буй мессеж = «анхаар» (шар); бусад тоо саармаг.
    const urgent = item.countKey === 'inbox';

    return (
        <Link
            href={item.href}
            aria-current={active ? 'page' : undefined}
            title={collapsed ? item.name : undefined}
            className={cn(
                sidebarRowClass,
                'relative',
                collapsed && 'justify-center px-0',
                active && 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground hover:bg-sidebar-accent',
            )}
        >
            <Icon aria-hidden="true" className={cn('size-5 shrink-0', active ? 'text-sidebar-primary' : 'text-sidebar-muted')} strokeWidth={active ? 2 : 1.75} />
            {collapsed ? (
                <>
                    <span className="sr-only">{item.name}{hasCount ? `: ${count}` : ''}</span>
                    {hasCount && <span aria-hidden="true" className={cn('absolute right-2 top-1.5 size-2.5 rounded-full ring-2 ring-sidebar', urgent ? 'bg-marker' : 'bg-sidebar-muted')} />}
                </>
            ) : (
                <>
                    <span className="truncate">{item.name}</span>
                    {hasCount && (
                        <span
                            className={cn(
                                'num ml-auto min-w-7 rounded-full px-2 text-center text-2xs font-semibold leading-6',
                                urgent ? 'bg-marker text-on-marker' : 'bg-sidebar-badge text-sidebar-accent-foreground',
                            )}
                        >
                            {count}
                        </span>
                    )}
                </>
            )}
        </Link>
    );
}
