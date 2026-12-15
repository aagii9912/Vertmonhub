'use client';

import { AppShell } from '@/components/dashboard/AppShell';
import { MarketingNav } from '@/components/marketing/MarketingNav';

export default function MarketingLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return <AppShell><MarketingNav />{children}</AppShell>;
}
