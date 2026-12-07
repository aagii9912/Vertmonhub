'use client';

import { useState } from 'react';
import { userCanWrite, userCanDelete } from '@/lib/rbac';
import { Building2, Plus, Trash2, MapPin, Layers, CreditCard, Facebook, Pencil, BarChart3, ExternalLink, Sparkles, X } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { MarkdownMessage } from '@/components/ai-assistant/MarkdownMessage';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { EmptyState } from '@/components/ui/EmptyState';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/Alert';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { DataTable, Money, type DataTableColumn } from '@/components/ui/DataTable';
import {
    Sheet,
    SheetContent,
    SheetHeader,
    SheetFooter,
    SheetTitle,
    SheetDescription,
} from '@/components/ui/Sheet';
import { formatMNT } from '@/lib/utils/currency';
import { confirmToast } from '@/components/ui/Toast';
import { MarketIndicators } from '@/components/marketing/MarketIndicators';
import { dashboardFetch } from '@/lib/api/dashboardFetch';
import { useAuth } from '@/contexts/AuthContext';
import { useDashboardQuery } from '@/hooks/useDashboardQuery';

interface Competitor {
    id: string;
    name: string;
    location?: string | null;
    district?: string | null;
    num_blocks?: number | null;
    planning?: string | null;
    payment_terms?: string | null;
    price_per_sqm?: number | null;
    facebook_url?: string | null;
    notes?: string | null;
    updated_at?: string;
}

const EMPTY = { name: '', location: '', district: '', num_blocks: '', planning: '', payment_terms: '', price_per_sqm: '', facebook_url: '', notes: '' };

/**
 * Манай төслийн м.кв үнэ: нэгжийн бүртгэлд (property_units, /api/dashboard/units) худалдааны үнэ
 * хадгалагддаггүй — зөвхөн гэрээтэй нэгжид гэрээний үнэ бий. Өмнө нь бүх төсөлд 4,850,000₮ гэсэн
 * тогтмол тоо харуулж, түүгээр «дунджаас дээгүүр/доогуур» дүгнэдэг байв. Эх сурвалжгүй тул «—».
 */
const OWN_PRICE_UNAVAILABLE = 'Нэгжийн бүртгэлд худалдааны үнэ хадгалагддаггүй тул тооцох боломжгүй';

export default function CompetitorResearchPage() {
    const { user, shop } = useAuth();
    const hasModule = user?.role === 'super_admin' || !!user?.permissions.modules.includes('marketing-roi');
    const canWrite = userCanWrite(user, 'marketing-roi');
    const canDelete = userCanDelete(user, 'marketing-roi');
    // Алдааг хоосон жагсаалт болгож нуухгүй — доор «Дахин оролдох»-той харуулна.
    const competitorsQuery = useDashboardQuery<{ competitors?: Competitor[] }>(['competitors'], '/api/dashboard/competitors');
    const competitors = competitorsQuery.data?.competitors ?? [];
    const [showForm, setShowForm] = useState(false);
    const [saving, setSaving] = useState(false);
    const [form, setForm] = useState<Record<string, string>>({ ...EMPTY });
    const [aiAnalysis, setAiAnalysis] = useState<string | null>(null);
    const [aiLoading, setAiLoading] = useState(false);

    function openNew() { setForm({ ...EMPTY }); setShowForm(true); }
    function openEdit(c: Competitor) {
        setForm({
            name: c.name, location: c.location || '', district: c.district || '',
            num_blocks: c.num_blocks?.toString() || '', planning: c.planning || '',
            payment_terms: c.payment_terms || '', price_per_sqm: c.price_per_sqm?.toString() || '',
            facebook_url: c.facebook_url || '', notes: c.notes || '',
        });
        setShowForm(true);
    }

    async function save() {
        if (!form.name.trim()) return;
        setSaving(true);
        try {
            const res = await dashboardFetch('/api/dashboard/competitors', { method: 'POST', body: JSON.stringify(form) });
            if (res.ok) { setShowForm(false); void competitorsQuery.refetch(); }
        } catch (e) { console.error(e); } finally { setSaving(false); }
    }

    async function remove(id: string) {
        if (!canDelete) return;
        const ok = await confirmToast({ title: 'Энэ өрсөлдөгчийг устгах уу?', confirmLabel: 'Устгах', destructive: true });
        if (!ok) return;
        try {
            const res = await dashboardFetch(`/api/dashboard/competitors?id=${id}`, { method: 'DELETE' });
            if (res.ok) void competitorsQuery.refetch();
        } catch (e) { console.error(e); }
    }

    async function runAiAnalysis() {
        setAiLoading(true);
        try {
            const res = await dashboardFetch('/api/dashboard/competitors/analyze', { method: 'POST' });
            const data = await res.json();
            if (!res.ok) throw new Error(data?.error || 'AI анализ хийхэд алдаа гарлаа');
            setAiAnalysis(data.analysis || '');
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'AI анализ хийхэд алдаа гарлаа');
        } finally {
            setAiLoading(false);
        }
    }

    const projectName = shop?.name || 'Манай төсөл';
    const priced = competitors.filter((c) => c.price_per_sqm && c.price_per_sqm > 0);
    const avgComp = priced.length ? Math.round(priced.reduce((s, c) => s + (c.price_per_sqm || 0), 0) / priced.length) : 0;

    const columns: DataTableColumn<Competitor>[] = [
        {
            key: 'name',
            header: 'Өрсөлдөгч',
            sortable: true,
            accessor: (c) => c.name,
            cell: (c) => (
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-brand-soft flex items-center justify-center text-brand-strong shrink-0"><Building2 className="w-4 h-4" /></div>
                    <div className="min-w-0">
                        <div className="font-medium text-foreground leading-tight truncate">{c.name}</div>
                        {c.district && <div className="text-xs text-muted-foreground truncate">{c.district}</div>}
                    </div>
                </div>
            ),
        },
        {
            key: 'price_per_sqm',
            header: 'М.кв үнэ',
            align: 'right',
            sortable: true,
            accessor: (c) => c.price_per_sqm ?? 0,
            cell: (c) => (
                c.price_per_sqm
                    ? <Money value={c.price_per_sqm} className="font-semibold text-foreground" />
                    : <span className="text-muted-foreground">—</span>
            ),
        },
        {
            key: 'location',
            header: 'Байршил',
            sortable: true,
            accessor: (c) => c.location ?? '',
            cell: (c) => (
                <span className="inline-flex items-center gap-1.5 text-sm text-foreground">
                    {c.location ? <><MapPin className="w-3.5 h-3.5 text-muted-foreground" />{c.location}</> : <span className="text-muted-foreground">—</span>}
                </span>
            ),
        },
        {
            key: 'num_blocks',
            header: 'Блок',
            align: 'center',
            sortable: true,
            accessor: (c) => c.num_blocks ?? 0,
            cell: (c) => (
                <span className="inline-flex items-center gap-1.5 text-sm text-foreground tabular-nums">
                    {c.num_blocks != null ? <><Layers className="w-3.5 h-3.5 text-muted-foreground" />{c.num_blocks}</> : <span className="text-muted-foreground">—</span>}
                </span>
            ),
        },
        {
            key: 'planning',
            header: 'Төлөвлөлт',
            accessor: (c) => c.planning ?? '',
            cell: (c) => <span className="text-sm text-foreground">{c.planning || '—'}</span>,
        },
        {
            key: 'payment_terms',
            header: 'Төлбөрийн нөхцөл',
            accessor: (c) => c.payment_terms ?? '',
            cell: (c) => (
                <span className="inline-flex items-center gap-1.5 text-sm text-foreground">
                    {c.payment_terms ? <><CreditCard className="w-3.5 h-3.5 text-muted-foreground" />{c.payment_terms}</> : <span className="text-muted-foreground">—</span>}
                </span>
            ),
        },
        {
            key: 'facebook',
            header: 'Facebook',
            cell: (c) => (
                c.facebook_url
                    ? (
                        <a href={c.facebook_url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1.5 text-sm text-status-info hover:underline">
                            <Facebook className="w-3.5 h-3.5" /> Хуудас <ExternalLink className="w-3 h-3" />
                        </a>
                    )
                    : <span className="text-muted-foreground">—</span>
            ),
        },
        {
            key: 'actions',
            header: '',
            align: 'right',
            cell: (c) => (
                <div className="flex items-center justify-end gap-1">
                    {canWrite && <button onClick={(e) => { e.stopPropagation(); openEdit(c); }} className="p-1.5 rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background" aria-label="Засах"><Pencil className="w-3.5 h-3.5" /></button>}
                    {canDelete && <button onClick={(e) => { e.stopPropagation(); remove(c.id); }} className="p-1.5 rounded-md text-muted-foreground hover:bg-status-danger-soft hover:text-status-danger outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background" aria-label="Устгах"><Trash2 className="w-3.5 h-3.5" /></button>}
                </div>
            ),
        },
    ];

    return (
        <div>
            <PageHeader
                eyebrow="Маркетинг"
                title="Өрсөлдөгчийн судалгаа"
                subtitle="Зах зээл дэх өрсөлдөгчдийн үнэ, байршил, блок, төлбөрийн нөхцөл"
                primaryAction={canWrite && <Button onClick={openNew} variant="primary" size="md"><Plus className="w-4 h-4" /> Өрсөлдөгч нэмэх</Button>}
                secondaryActions={
                    competitors.length > 0 ? (
                        <Button
                            onClick={runAiAnalysis}
                            variant="secondary"
                            size="md"
                            isLoading={aiLoading}
                            disabled={aiLoading}
                        >
                            {!aiLoading && <Sparkles className="w-4 h-4" />}
                            AI анализ
                        </Button>
                    ) : undefined
                }
            />

            {/* Зах зээлийн үзүүлэлт — ипотек, банкны нөхцөл (судалгааны хэсэг) */}
            <MarketIndicators />

            {/* AI харьцуулсан анализ */}
            {aiAnalysis !== null && (
                <Card className="mb-5">
                    <CardContent className="p-4">
                        <div className="flex items-start justify-between gap-3 mb-3">
                            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                                <Sparkles className="w-4 h-4 text-brand-strong" /> AI харьцуулсан анализ
                            </h3>
                            <button
                                onClick={() => setAiAnalysis(null)}
                                className="p-1.5 rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                                aria-label="Анализыг хаах"
                            >
                                <X className="w-3.5 h-3.5" />
                            </button>
                        </div>
                        <MarkdownMessage content={aiAnalysis} />
                    </CardContent>
                </Card>
            )}

            {/* Зах зээл дэх байршуулалт (идэвхтэй төсөл vs өрсөлдөгчид). Манай үнэ мэдэгдэхгүй тул дүгнэлт гаргахгүй. */}
            {avgComp > 0 && (
                <Card className="mb-5">
                    <CardContent className="p-4">
                        <h3 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2"><BarChart3 className="w-4 h-4 text-brand-strong" /> Зах зээл дэх байршуулалт</h3>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                            <div className="p-3 rounded-lg bg-brand-soft">
                                <div className="text-2xs uppercase tracking-wide text-muted-foreground">{projectName} (м.кв)</div>
                                <div className="heading-display text-xl text-brand-strong tabular-nums mt-1">—</div>
                                <div className="text-xs text-muted-foreground mt-1">{OWN_PRICE_UNAVAILABLE}</div>
                            </div>
                            <div className="p-3 rounded-lg bg-surface-2/50">
                                <div className="text-2xs uppercase tracking-wide text-muted-foreground">Өрсөлдөгчдийн дундаж</div>
                                <div className="heading-display text-xl text-foreground tabular-nums mt-1">{formatMNT(avgComp)}</div>
                                <div className="text-xs text-muted-foreground mt-1">{priced.length} өрсөлдөгчийн бүртгэсэн м.кв үнээр</div>
                            </div>
                            <div className="p-3 rounded-lg bg-surface-2/50">
                                <div className="text-2xs uppercase tracking-wide text-muted-foreground">Байр суурь</div>
                                <div className="text-lg font-semibold mt-1 text-muted-foreground">—</div>
                                <div className="text-xs text-muted-foreground mt-1">Манай м.кв үнэ тодорхойгүй тул харьцуулаагүй</div>
                            </div>
                        </div>
                    </CardContent>
                </Card>
            )}

            {competitorsQuery.isPending ? (
                <div className="flex items-center justify-center py-24"><Spinner size="lg" /></div>
            ) : competitorsQuery.error && !competitorsQuery.data ? (
                <Alert variant="danger">
                    <AlertTitle>Өрсөлдөгчдийн мэдээллийг ачаалж чадсангүй</AlertTitle>
                    <AlertDescription>{competitorsQuery.error.message}</AlertDescription>
                    <Button variant="secondary" size="sm" className="mt-1 self-start" onClick={() => void competitorsQuery.refetch()} isLoading={competitorsQuery.isFetching}>Дахин оролдох</Button>
                </Alert>
            ) : competitors.length === 0 ? (
                <Card><CardContent className="py-12">
                    <EmptyState
                        icon={<Building2 className="w-7 h-7" />}
                        title="Өрсөлдөгч бүртгээгүй"
                        description="Зах зээлийн өрсөлдөгчдийн мэдээллийг нэмж, төслийнхөө байр суурийг тодорхойлоорой."
                        action={canWrite && <Button onClick={openNew} variant="primary" size="sm"><Plus className="w-4 h-4" /> Эхний өрсөлдөгчийг нэмэх</Button>}
                    />
                </CardContent></Card>
            ) : (
                <DataTable
                    columns={columns}
                    data={competitors}
                    getRowId={(c) => c.id}
                    caption="Өрсөлдөгчдийн судалгааны хүснэгт"
                />
            )}

            <Sheet open={showForm} onOpenChange={(open) => !open && setShowForm(false)}>
                <SheetContent side="right" className="sm:max-w-lg">
                    <SheetHeader>
                        <SheetTitle className="flex items-center gap-2"><Building2 className="w-5 h-5 text-brand-strong" /> Өрсөлдөгч</SheetTitle>
                        <SheetDescription>Зах зээлийн өрсөлдөгчийн мэдээлэл</SheetDescription>
                    </SheetHeader>

                    <div className="flex-1 overflow-y-auto px-6 py-4 grid grid-cols-2 gap-3">
                        <Field full label="Нэр" name="name" form={form} setForm={setForm} placeholder="Жишээ: Skyline Residence" required />
                        <Field label="Байршил" name="location" form={form} setForm={setForm} />
                        <Field label="Дүүрэг" name="district" form={form} setForm={setForm} />
                        <Field label="Блокын тоо" name="num_blocks" form={form} setForm={setForm} type="number" />
                        <Field label="М.кв үнэ (₮)" name="price_per_sqm" form={form} setForm={setForm} type="number" />
                        <Field label="Төлөвлөлт" name="planning" form={form} setForm={setForm} placeholder="2-3 өрөө..." />
                        <Field label="Төлбөрийн нөхцөл" name="payment_terms" form={form} setForm={setForm} placeholder="зээл/бэлэн..." />
                        <Field full label="Facebook хаяг" name="facebook_url" form={form} setForm={setForm} placeholder="https://facebook.com/..." />
                        <Field full label="Тэмдэглэл" name="notes" form={form} setForm={setForm} textarea />
                    </div>

                    <SheetFooter>
                        <Button onClick={() => setShowForm(false)} variant="secondary" size="md">Цуцлах</Button>
                        <Button onClick={save} variant="primary" size="md" isLoading={saving} disabled={!form.name.trim()}>Хадгалах</Button>
                    </SheetFooter>
                </SheetContent>
            </Sheet>
        </div>
    );
}

function Field({ label, name, form, setForm, placeholder, type, textarea, full, required }: {
    label: string; name: string; form: Record<string, string>; setForm: (f: (p: Record<string, string>) => Record<string, string>) => void;
    placeholder?: string; type?: string; textarea?: boolean; full?: boolean; required?: boolean;
}) {
    return (
        <FormField label={label} htmlFor={`competitor-${name}`} required={required} className={full ? 'col-span-2' : ''}>
            {textarea ? (
                <Textarea id={`competitor-${name}`} rows={2} value={form[name]} onChange={(e) => setForm((p) => ({ ...p, [name]: e.target.value }))} placeholder={placeholder} />
            ) : (
                <Input id={`competitor-${name}`} type={type || 'text'} value={form[name]} onChange={(e) => setForm((p) => ({ ...p, [name]: e.target.value }))} placeholder={placeholder} />
            )}
        </FormField>
    );
}
