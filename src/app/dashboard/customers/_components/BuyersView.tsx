'use client';

import { useMemo, useState } from 'react';
import { AlertCircle, Building2, Home, Repeat, UserPlus, Users } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable, Money, type DataTableColumn } from '@/components/ui/DataTable';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/Sheet';
import { FilterBar, FilterSelect } from '@/components/dashboard/FilterBar';
import { StatBar, StatTile } from '@/components/dashboard/StatBar';
import { useDashboardQuery } from '@/hooks/useDashboardQuery';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { confirmToast } from '@/components/ui/Toast';
import { dashboardMutate } from '@/lib/api/dashboardFetch';
import { useModuleAccess } from '@/hooks/useModuleAccess';
import { filterBuyers, type Buyer as BuyerProfile, type BuyerCustomerLink, type BuyerSummary } from '@/lib/customers/buyers';
import { BuyerContractList } from './BuyerContracts';
import { BalanceTotalText, balanceTotalNote } from '@/components/contracts/ContractBalanceView';

type Buyer = BuyerProfile & { customers: BuyerCustomerLink[] };

interface BuyersResponse {
    buyers: Buyer[];
    summary: BuyerSummary;
    projects: Array<{ id: string; name: string }>;
    currentProject: string;
    registrationAvailable: boolean;
}

const LINK_LABEL: Record<BuyerCustomerLink['by'], string> = { registration: 'РД-ээр', phone: 'утсаар', name: 'нэрээр' };

/**
 * «Худалдан авагч» таб: гэрээ бүхий хүн бүрийн профайл (хэдэн үл хөдлөх авсан, аль төсөлд, ямар дүнтэй).
 * Гэрээнээс уншиж бүрдэнэ — тусдаа бүртгэл хөтлөхгүй.
 */
export function BuyersView({ onOpenCustomer }: { onOpenCustomer: (customerId: string) => void }) {
    const queryClient = useQueryClient();
    const { canWrite } = useModuleAccess();
    const canCreate = canWrite('customers');
    const [creating, setCreating] = useState<string | null>(null);
    const [search, setSearch] = useState('');
    const [project, setProject] = useState('');
    const [repeatOnly, setRepeatOnly] = useState(false);
    const [openKey, setOpenKey] = useState<string | null>(null);

    // Төслийн шүүлт серверт (тоон үзүүлэлт дагана); хайлт, «2+» нь татсан жагсаалт дээр шууд.
    const query = useDashboardQuery<BuyersResponse>(
        ['customers', 'buyers', project],
        `/api/dashboard/customers/buyers${project ? `?project=${encodeURIComponent(project)}` : ''}`,
        { keepPreviousData: true },
    );
    const data = query.data;
    const buyers = useMemo(
        () => filterBuyers(data?.buyers ?? [], { search, minUnits: repeatOnly ? 2 : undefined }),
        [data?.buyers, search, repeatOnly],
    );
    const projectName = useMemo(() => new Map((data?.projects ?? []).map(item => [item.id, item.name])), [data?.projects]);
    const multipleProjects = (data?.projects.length ?? 0) > 1;
    const current = data?.currentProject;
    /** Энэ төслийн РД-тэй, CRM профайлгүй худалдан авагч — «Бүгдэд үүсгэх»-ийн тоо. */
    const withoutProfile = (data?.buyers ?? []).filter(buyer => buyer.key.startsWith('rd:')
        && buyer.shops.some(item => item.shopId === current) && !buyer.customers.some(link => link.shopId === current)).length;

    async function createProfiles(key?: string) {
        if (!key) {
            const ok = await confirmToast({
                title: `${withoutProfile} худалдан авагчид CRM профайл үүсгэх үү?`,
                description: 'РД-тэй, энэ төсөлд гэрээтэй, харилцагчийн бүртгэлгүй хүн бүрт нэг харилцагч үүснэ.',
                confirmLabel: 'Үүсгэх',
            });
            if (!ok) return;
        }
        setCreating(key ?? 'all');
        try {
            const result = await dashboardMutate<{ created: number; customerIds: string[] }>('/api/dashboard/customers/buyers', 'POST', key ? { key } : {});
            toast.success(result.created ? `${result.created} CRM профайл үүслээ` : 'Шинээр үүсгэх профайл алга');
            await queryClient.invalidateQueries({ queryKey: ['customers'] });
            await queryClient.invalidateQueries({ queryKey: ['customer-health'] });
            if (key && result.customerIds[0]) onOpenCustomer(result.customerIds[0]);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Профайл үүсгэж чадсангүй');
        } finally {
            setCreating(null);
        }
    }

    const opened = openKey ? buyers.find(buyer => buyer.key === openKey) ?? null : null;

    const columns: DataTableColumn<Buyer>[] = [
        {
            key: 'name',
            header: 'Худалдан авагч',
            sortable: true,
            accessor: buyer => buyer.name,
            cell: buyer => (
                <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{buyer.name}</p>
                    <p className="num truncate text-xs text-muted-foreground">
                        {[buyer.registration, buyer.phones[0]].filter(Boolean).join(' · ') || (buyer.matchedBy === 'name' ? 'Нэрээр тулгасан' : '—')}
                    </p>
                </div>
            ),
        },
        {
            key: 'units',
            header: 'Авсан',
            sortable: true,
            align: 'right',
            width: '6rem',
            accessor: buyer => buyer.units,
            cell: buyer => (
                <span className="num font-medium text-foreground">
                    {buyer.units}
                    {buyer.units >= 2 && <Badge variant="success" className="ml-2">Давтан</Badge>}
                </span>
            ),
        },
        ...(multipleProjects ? [{
            key: 'projects',
            header: 'Төсөл',
            cell: (buyer: Buyer) => (
                <span className="text-sm text-muted-foreground">
                    {buyer.shops.map(item => `${projectName.get(item.shopId) ?? '—'} ${item.units}`).join(' · ') || '—'}
                </span>
            ),
        } satisfies DataTableColumn<Buyer>] : []),
        {
            key: 'totalValue',
            header: 'Гэрээний дүн',
            sortable: true,
            align: 'right',
            accessor: buyer => buyer.totalValue,
            cell: buyer => buyer.units === 0 || buyer.valueMissing === buyer.units
                ? <span className="text-muted-foreground">—</span>
                : <span><Money value={buyer.totalValue} compact />{buyer.valueMissing > 0 && '+'}</span>,
        },
        {
            key: 'balance',
            header: 'Үлдэгдэл',
            sortable: true,
            align: 'right',
            accessor: buyer => (buyer.balance?.known ? buyer.balance.remaining : null),
            cell: buyer => <BalanceTotalText total={buyer.balance} compact />,
        },
        {
            key: 'lastDate',
            header: 'Сүүлийн гэрээ',
            sortable: true,
            accessor: buyer => buyer.lastDate ?? '',
            cell: buyer => <span className="num text-sm text-muted-foreground">{buyer.lastDate ?? '—'}</span>,
        },
        {
            key: 'crm',
            header: 'CRM',
            width: '7rem',
            cell: buyer => buyer.customers.length
                ? <Badge variant="info">Холбогдсон</Badge>
                : <span className="text-xs text-muted-foreground">Профайлгүй</span>,
        },
        {
            key: 'managers',
            header: 'Менежер',
            cell: buyer => <span className="text-sm text-muted-foreground">{buyer.managers.join(', ') || '—'}</span>,
        },
    ];

    if (query.error && !data) {
        return (
            <Alert variant="danger">
                <AlertTitle>Худалдан авагчдын мэдээлэл татахад алдаа гарлаа</AlertTitle>
                <AlertDescription>{query.error.message}</AlertDescription>
                <Button size="sm" variant="secondary" className="self-start" disabled={query.isFetching} onClick={() => void query.refetch()}>Дахин оролдох</Button>
            </Alert>
        );
    }

    return (
        <div>
            {data && (
                <StatBar columns={4}>
                    <StatTile label="Худалдан авагч" value={data.summary.buyers} helper="Амьд гэрээтэй хүн" icon={<Users className="w-5 h-5" />} accent="brand" />
                    <StatTile label="Авсан үл хөдлөх" value={data.summary.units} helper="Цуцалсан, шилжсэнийг тооцоогүй" icon={<Home className="w-5 h-5" />} accent="success" />
                    <StatTile label="2+ авсан" value={data.summary.repeatBuyers} helper="Давтан худалдан авагч" icon={<Repeat className="w-5 h-5" />} accent="warning" />
                    {multipleProjects
                        ? <StatTile label="Олон төсөлд авсан" value={data.summary.multiProject} helper="Хоёр ба түүнээс олон төсөл" icon={<Building2 className="w-5 h-5" />} />
                        : <StatTile label="Эзэмшигчгүй гэрээ" value={data.summary.unidentified} helper="Нэр, РД бөглөөгүй" icon={<AlertCircle className="w-5 h-5" />} />}
                </StatBar>
            )}

            <FilterBar
                search={{ value: search, onChange: setSearch, placeholder: 'Нэр, РД, утас, гэрээний дугаар...' }}
                showClear={search !== '' || project !== '' || repeatOnly}
                rightSlot={canCreate && data?.registrationAvailable && withoutProfile > 0 ? (
                    <Button size="sm" variant="secondary" isLoading={creating === 'all'} disabled={creating !== null} onClick={() => void createProfiles()}>
                        {creating !== 'all' && <UserPlus className="w-4 h-4" />}
                        Профайл үүсгэх ({withoutProfile})
                    </Button>
                ) : undefined}
                onClear={() => { setSearch(''); setProject(''); setRepeatOnly(false); }}
            >
                {multipleProjects && (
                    <FilterSelect label="Төсөл" value={project} onChange={event => setProject(event.target.value)}>
                        <option value="">Бүх төсөл</option>
                        {data?.projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </FilterSelect>
                )}
                <FilterSelect label="Авсан тоо" value={repeatOnly ? '2' : ''} onChange={event => setRepeatOnly(event.target.value === '2')}>
                    <option value="">Бүгд</option>
                    <option value="2">2 ба түүнээс олон</option>
                </FilterSelect>
            </FilterBar>

            {data && multipleProjects && data.summary.unidentified > 0 && (
                <p className="mb-3 text-xs text-muted-foreground">Эзэмшигчийн нэр, РД бөглөөгүй {data.summary.unidentified} гэрээ профайлд ороогүй.</p>
            )}

            <Card className="p-0">
                <DataTable
                    columns={columns}
                    data={buyers}
                    getRowId={buyer => buyer.key}
                    caption="Худалдан авагчид"
                    loading={query.isPending}
                    emptyMessage="Худалдан авагч олдсонгүй"
                    onRowClick={buyer => setOpenKey(buyer.key)}
                    pageSize={50}
                />
            </Card>

            <Sheet open={!!opened} onOpenChange={next => { if (!next) setOpenKey(null); }}>
                <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-2xl">
                    {opened && (
                        <>
                            <SheetHeader className="p-6">
                                <SheetTitle className="heading-section text-lg text-foreground">{opened.name}</SheetTitle>
                                <SheetDescription>
                                    {opened.units} үл хөдлөх авсан
                                    {opened.cancelled > 0 && ` · ${opened.cancelled} цуцалсан`}
                                    {opened.moved > 0 && ` · ${opened.moved} тоот шилжсэн`}
                                </SheetDescription>
                            </SheetHeader>

                            <div className="space-y-6 px-6 pb-6">
                                <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                                    <Fact label="Регистр">{opened.registration ?? '—'}</Fact>
                                    <Fact label="Утас">{opened.phones.join(', ') || '—'}</Fact>
                                    <Fact label="Гэрээний нийт дүн">
                                        {opened.units === 0 || opened.valueMissing === opened.units
                                            ? '—'
                                            : <><Money value={opened.totalValue} />{opened.valueMissing > 0 && '+'}</>}
                                    </Fact>
                                    <Fact label="Үлдэгдэл"><BalanceTotalText total={opened.balance} /></Fact>
                                    <Fact label="Анхны / сүүлийн гэрээ">{opened.firstDate ?? '—'} / {opened.lastDate ?? '—'}</Fact>
                                    <Fact label="Менежер">{opened.managers.join(', ') || '—'}</Fact>
                                    {multipleProjects && (
                                        <Fact label="Төсөл">{opened.shops.map(item => `${projectName.get(item.shopId) ?? '—'} (${item.units})`).join(', ') || '—'}</Fact>
                                    )}
                                </dl>

                                <section className="rounded-lg border border-border p-3">
                                    <h3 className="mb-2 text-sm font-medium text-foreground">CRM харилцагч</h3>
                                    {opened.customers.length === 0 && <p className="text-sm text-muted-foreground">Харилцагчийн бүртгэлтэй холбогдоогүй.</p>}
                                    <ul className="space-y-2">
                                        {opened.customers.map(link => (
                                            <li key={link.customerId} className="flex items-center justify-between gap-3 text-sm">
                                                <span className="min-w-0 truncate text-foreground">
                                                    {link.name ?? 'Нэргүй'}
                                                    <span className="ml-2 text-xs text-muted-foreground">
                                                        {[multipleProjects ? projectName.get(link.shopId) : null, `${LINK_LABEL[link.by]} тулгасан`].filter(Boolean).join(' · ')}
                                                    </span>
                                                </span>
                                                {link.shopId === current
                                                    ? <Button size="sm" variant="secondary" onClick={() => onOpenCustomer(link.customerId)}>Профайл нээх</Button>
                                                    : <span className="shrink-0 text-xs text-muted-foreground">Төслөө сольж нээнэ</span>}
                                            </li>
                                        ))}
                                    </ul>
                                    {canCreate && !opened.customers.some(link => link.shopId === current) && opened.contracts.some(contract => contract.shopId === current) && (
                                        opened.registration && !data?.registrationAvailable
                                            ? <p className="mt-2 text-xs text-muted-foreground">РД-ээр профайл үүсгэхэд өгөгдлийн сангийн шинэчлэл (migration 20261207130000) хэрэгтэй.</p>
                                            : (
                                                <Button className="mt-2" size="sm" variant="primary" isLoading={creating === opened.key} disabled={creating !== null} onClick={() => void createProfiles(opened.key)}>
                                                    {creating !== opened.key && <UserPlus className="w-4 h-4" />}
                                                    {opened.registration ? 'РД-ээр CRM профайл үүсгэх' : 'CRM профайл үүсгэх'}
                                                </Button>
                                            )
                                    )}
                                </section>

                                {opened.matchedBy === 'name' && (
                                    <p className="rounded-lg bg-status-pending-soft px-3 py-2 text-xs text-status-pending">
                                        Эдгээр гэрээнд регистр байхгүй тул нэрээр нэгтгэсэн. Ижил нэртэй өөр хүн байж болзошгүй — гэрээн дээр РД оруулбал ялгагдана.
                                    </p>
                                )}
                                {opened.valueMissing > 0 && opened.valueMissing < opened.units && (
                                    <p className="text-xs text-muted-foreground">{opened.valueMissing} гэрээний үнэ бүртгэгдээгүй тул нийт дүн доод хязгаар («+»).</p>
                                )}

                                {opened.balance && balanceTotalNote(opened.balance) && (
                                    <p className="text-xs text-muted-foreground">Үлдэгдэл: {balanceTotalNote(opened.balance)}.</p>
                                )}

                                <section>
                                    <h3 className="mb-2 text-sm font-medium text-foreground">Гэрээнүүд ({opened.contracts.length})</h3>
                                    <BuyerContractList contracts={opened.contracts} projectName={multipleProjects ? projectName : undefined} />
                                </section>
                            </div>
                        </>
                    )}
                </SheetContent>
            </Sheet>
        </div>
    );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="num break-words text-foreground">{children}</dd>
        </div>
    );
}
