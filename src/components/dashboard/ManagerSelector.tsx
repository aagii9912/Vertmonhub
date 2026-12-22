'use client';

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/Select';
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle,
} from '@/components/ui/Sheet';
import { TodayDashboard } from '@/components/dashboard/today/TodayDashboard';
import { useAuth } from '@/contexts/AuthContext';
import { dashboardFetch } from '@/lib/api/dashboardFetch';
import { UserRound } from 'lucide-react';

interface ManagerOption {
    name: string;
    user_id: string | null;
    hasAccount: boolean;
}

interface ManagerSelectorProps {
    selected: string | null;
    onSelect: (name: string | null) => void;
}

/**
 * «Менежер сонгогч» — админ аль ч менежерийн хувийн самбарыг нээж үзнэ.
 * Select нь /api/dashboard/managers (идэвхтэй нэрс)-ээс,
 * сонгоход баруун талын Sheet дотор тухайн менежерийн «Өнөөдөр» нээгдэнэ.
 */
export function ManagerSelector({ selected, onSelect }: ManagerSelectorProps) {
    const { shop } = useAuth();
    const shopId = shop?.id;

    const { data } = useQuery<ManagerOption[]>({
        queryKey: ['managers', shopId],
        queryFn: async () => {
            if (!shopId) return [];
            const res = await dashboardFetch('/api/dashboard/managers');
            if (!res.ok) return [];
            const json = await res.json();
            return json.managers || [];
        },
        enabled: !!shopId,
        staleTime: 60000,
    });

    const managers = data || [];
    useEffect(() => {
        if (selected && data && !data.some((m) => m.name === selected)) onSelect(null);
    }, [data, selected, onSelect]);

    return (
        <>
            {managers.length > 0 && (
                <Select value={selected || ''} onValueChange={(v) => onSelect(v || null)}>
                    <SelectTrigger className="w-56" aria-label="Менежер сонгох">
                        <span className="flex items-center gap-2">
                            <UserRound aria-hidden="true" className="size-4 text-muted-foreground" />
                            <SelectValue placeholder="Менежерийн өдөр" />
                        </span>
                    </SelectTrigger>
                    <SelectContent>
                        {managers.map((m) => (
                            <SelectItem key={m.name} value={m.name}>
                                {m.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}

            <Sheet open={!!selected} onOpenChange={(open) => !open && onSelect(null)}>
                <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-4xl">
                    <SheetHeader>
                        <SheetTitle>{selected}</SheetTitle>
                        <SheetDescription>Менежерийн «Өнөөдөр» ба сарын гүйцэтгэл</SheetDescription>
                    </SheetHeader>
                    <div className="px-6 pb-8">
                        {selected && <TodayDashboard managerName={selected} embedded />}
                    </div>
                </SheetContent>
            </Sheet>
        </>
    );
}
