import { redirect } from 'next/navigation';
import { MarketingOverview } from '@/components/marketing/MarketingOverview';

/** Хуучин `/marketing?tab=…&from=…` тайлангийн холбоос, Meta OAuth-ын буцах зам одоо «Лид ба гэрээ» хуудсанд. */
const REPORT_PARAMS = ['tab', 'from', 'to', 'project', 'meta_ads'] as const;

interface PageProps {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function MarketingPage({ searchParams }: PageProps) {
    const params = await searchParams;
    if (REPORT_PARAMS.some((key) => params[key] !== undefined)) {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(params)) {
            for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
        }
        redirect(`/marketing/performance?${query}`);
    }
    return <MarketingOverview />;
}
