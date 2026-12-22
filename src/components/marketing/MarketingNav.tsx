'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MARKETING_TABS, type NavChild } from '@/lib/navigation/nav';
import { cn } from '@/lib/utils';

/** Тухайн зам энэ табынх эсэх: «Тойм» зөвхөн яг `/marketing` дээр, бусад нь дэд замтайгаа. */
export function isMarketingTabActive(tab: NavChild, pathname: string): boolean {
    const paths = [tab.href, ...(tab.alsoActive ?? [])];
    return paths.some((href) => pathname === href || (href !== '/marketing' && pathname.startsWith(`${href}/`)));
}

/**
 * Маркетингийн хэсгийн табууд — бүх маркетингийн хуудасны дээд талд. Цэсний ганц эх сурвалж
 * `nav.ts`-ийн `MARKETING.children`; идэвхтэй таб нь sidebar-ийн адил алтлаг тэмдэгтэй.
 */
export function MarketingNav({ className }: { className?: string }) {
    const pathname = usePathname() ?? '';
    const main = MARKETING_TABS.filter((tab) => !tab.more);
    const more = MARKETING_TABS.filter((tab) => tab.more);
    const item = (tab: NavChild) => {
        const active = isMarketingTabActive(tab, pathname);
        return (
            <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                    '-mb-px inline-flex min-h-10 shrink-0 items-center whitespace-nowrap border-b-2 text-[14px] font-medium transition-colors',
                    active ? 'border-brand text-brand-strong' : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
            >
                {tab.tab ?? tab.name}
            </Link>
        );
    };
    return (
        <nav aria-label="Маркетингийн хэсэг" className={cn('mb-6 flex min-w-0 items-center gap-5 overflow-x-auto border-b border-border print:hidden', className)}>
            {main.map(item)}
            {more.length > 0 && <span aria-hidden className="h-4 w-px shrink-0 bg-border" />}
            {more.map(item)}
        </nav>
    );
}
