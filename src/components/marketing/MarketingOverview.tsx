'use client';

import { Plus } from 'lucide-react';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { Button } from '@/components/ui/Button';
import { MarketingDashboard } from '@/components/dashboard/marketing/MarketingDashboard';
import { useAuth } from '@/contexts/AuthContext';
import { formatWorkdayDate } from '@/lib/utils/date';

/**
 * `/marketing` «Тойм»: маркетинг өөрийн контент төлөвлөгөөгөөр хэмжигдэнэ (эзний шийдвэр 2026-10-13).
 * Лид, гэрээний тайлан энд биш — «Өгөөж (ROI)» → «Лид ба гэрээ» (`/marketing/performance`).
 */
export function MarketingOverview() {
    const { user } = useAuth();
    const meeting = !!user?.permissions.modules.includes('dashboard');
    return (
        <div className="mx-auto flex min-w-0 max-w-[1440px] flex-col gap-5">
            <MarketingDashboard header={({ addContent, canWrite, today }) => (
                <PageHeader
                    title="Маркетинг"
                    subtitle={`${formatWorkdayDate(today)} · контент төлөвлөгөө, сошиал, зар, төсөв`}
                    primaryAction={canWrite && <Button onClick={addContent}><Plus />Контент нэмэх</Button>}
                    secondaryActions={meeting && <Button href="/dashboard/weekly?track=marketing" variant="secondary">Хурлын бэлтгэл</Button>}
                />
            )} />
        </div>
    );
}
