'use client';

import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { dashboardFetch } from '@/lib/api/dashboardFetch';

export type MyStatsPeriod = 'today' | 'week' | 'month';

/** Багийн төлөвлөгөө ба төслийн хэмжээний гүйцэтгэл — тодорхойгүй бол null (0 биш), огноогүй гэрээтэй бол доод хязгаар. */
export interface PeriodStat {
    target: number | null;
    actual: number | null;
    lowerBound: boolean;
    pct: number | null;
}

export interface MyStatsTarget {
    year: number;
    month: number;
    quarter: number;
    /** year: бүтэн жилийн төлөвлөгөөнөөс; ytdTarget/ytdPct — он эхнээс. */
    periods: { month: PeriodStat; quarter: PeriodStat; year: PeriodStat & { ytdTarget: number | null; ytdPct: number | null } };
    mine: { month: number; quarter: number; year: number };
}

export interface MyStatsTask {
    type: 'followup' | 'viewing' | 'personal';
    id: string;
    title: string;
    subtitle: string;
    dueAt: string;
    overdue: boolean;
    href: string;
    phone?: string | null;
    /** follow-up: өнөөдөр дуудлага аль хэдийн бүртгэгдсэн. */
    contactedToday?: boolean;
}

export interface MyStatsViewing {
    id: string;
    scheduled_at: string;
    status: string | null;
    property_name: string | null;
    customer_name: string | null;
}

export interface MyStatsLead {
    id: string;
    customer_name: string | null;
    customer_phone: string | null;
    status: string;
    source?: string | null;
    created_at: string;
    next_followup_at?: string | null;
    budget_max?: number | null;
}

export interface MyStatsData {
    missing?: string[];
    manager: { name: string | null; isSelf: boolean; inRoster: boolean; hasAccount: boolean };
    onboarding: boolean;
    period: MyStatsPeriod;
    kpis: {
        activeLeads: number;
        newLeads: number;
        leadsByStatus: Record<string, number>;
        viewingsToday: number;
        viewingsThisWeek: number;
        activeContracts: number;
        overdueContracts: number;
        salesThisMonth: number;
        salesThisYear: number;
        contractCountThisYear: number;
    };
    target: MyStatsTarget | null;
    /** Богино жагсаалт (өнөөдрийн уулзалт бүгд орно); нийт тоо `taskTotals`-д. */
    tasks: MyStatsTask[];
    taskTotals?: { all: number; overdue: number };
    recentLeads: MyStatsLead[];
    upcomingViewings: MyStatsViewing[];
    revenueTrend: number[];
}

/**
 * «Миний самбар»-ын өгөгдөл (/api/dashboard/my-stats) — нэг дуудалтаар.
 * managerName өгвөл (админы drill-in) тухайн менежерийн самбарыг татна.
 */
export function useMyStats(period: MyStatsPeriod = 'today', managerName?: string | null) {
    const { shop, user } = useAuth();
    const shopId = shop?.id;

    return useQuery<MyStatsData>({
        queryKey: ['my-stats', shopId, user?.id, user?.role, period, managerName ?? 'self'],
        queryFn: async () => {
            const params = new URLSearchParams({ period });
            if (managerName) params.set('manager', managerName);
            const res = await dashboardFetch(`/api/dashboard/my-stats?${params.toString()}`);
            if (!res.ok) throw new Error(`My stats failed: ${res.status}`);
            return res.json();
        },
        enabled: !!shopId && !!user?.id,
        staleTime: 30000,
    });
}
