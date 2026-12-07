'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, Check, Loader2, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/Dialog';
import type { AccessLevel, LeadScope, UserAccess } from '@/lib/admin/user-access';
import { DATA_SCOPE_LABELS } from '@/lib/rbac';

const LEVEL_LABEL: Record<AccessLevel, string> = { none: '—', read: 'Харах', write: 'Харах, засах', delete: 'Харах, засах, устгах' };
const SCOPE_LABEL: Record<LeadScope, string> = {
    all: 'Төслийн бүх лид, уулзалт',
    own: 'Зөвхөн өөрт оноосон лид, уулзалт',
    blocked: 'Лид харахгүй (бүртгэлийн холбоос дутуу)',
};

function Mark({ ok }: { ok: boolean }) {
    return ok
        ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-status-success" aria-label="Тийм" />
        : <X className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-label="Үгүй" />;
}

/** Админ → Хэрэглэгчид → «Эрх»: хэрэглэгчийн бодит эрх (зөвхөн харуулна). */
export function UserAccessDialog({ user, onClose }: { user: { id: string; email: string; full_name: string | null }; onClose: () => void }) {
    const [access, setAccess] = useState<UserAccess | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        fetch(`/api/admin/users/access?userId=${encodeURIComponent(user.id)}`)
            .then(async res => {
                const data = await res.json().catch(() => null);
                if (cancelled) return;
                if (res.ok && data?.access) setAccess(data.access);
                else setError(data?.error || 'Эрхийг уншиж чадсангүй');
            })
            .catch(() => { if (!cancelled) setError('Сүлжээний алдаа'); });
        return () => { cancelled = true; };
    }, [user.id]);

    const granted = access?.modules.filter(item => item.level !== 'none') ?? [];
    const missing = access?.modules.filter(item => item.level === 'none') ?? [];

    return (
        <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
            <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
                <DialogTitle>Бодит эрх</DialogTitle>
                <DialogDescription>
                    {user.full_name || user.email} — дүр, төслийн гишүүнчлэл, менежерийн бүртгэл гурвыг нэгтгэсэн дүн. Энд юу ч өөрчлөгдөхгүй.
                </DialogDescription>

                {error && <p role="alert" className="flex items-center gap-2 text-sm text-status-danger"><AlertCircle className="h-4 w-4" />{error}</p>}
                {!access && !error && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Уншиж байна...</p>}

                {access && <div className="space-y-5 text-sm">
                    {access.issues.length > 0 && <ul className="space-y-1 rounded-lg bg-status-pending-soft p-3 text-status-pending">
                        {access.issues.map(issue => <li key={issue}>{issue}</li>)}
                    </ul>}

                    <section>
                        <h3 className="font-medium">Дүр: {access.roleLabel} <span className="font-mono text-xs text-muted-foreground">{access.role}</span></h3>
                        <p className="mt-1 text-xs text-muted-foreground">
                            Өгөгдлийн хүрээний тохиргоо: {access.dataScope ? DATA_SCOPE_LABELS[access.dataScope] : 'хуучин дүрэм (дүрийн нэр, менежерийн бүртгэлээр)'}
                        </p>
                        <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
                            {granted.map(item => <li key={item.module} className="flex justify-between gap-2">
                                <span>{item.label}</span><span className="text-xs text-muted-foreground">{LEVEL_LABEL[item.level]}</span>
                            </li>)}
                        </ul>
                        {missing.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Эрхгүй: {missing.map(item => item.label).join(', ')}</p>}
                    </section>

                    {access.projects.map(project => <section key={project.shopId} className="rounded-lg border border-border p-3">
                        <h3 className="font-medium">{project.name}{project.isOwner && <span className="ml-2 text-xs text-muted-foreground">эзэмшигч</span>}</h3>
                        {project.issues.length > 0 && <ul className="mt-2 space-y-1 text-status-pending">
                            {project.issues.map(issue => <li key={issue} className="flex gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{issue}</li>)}
                        </ul>}
                        <dl className="mt-2 space-y-1.5">
                            <div className="flex gap-2"><Mark ok={project.leadScope !== 'blocked'} /><div><dt className="inline font-medium">Өгөгдлийн хүрээ: </dt><dd className="inline">{SCOPE_LABEL[project.leadScope]}</dd></div></div>
                            <div className="flex gap-2"><Mark ok={!!project.roster?.active && project.roster.linked} /><div><dt className="inline font-medium">Менежерийн бүртгэл: </dt><dd className="inline">
                                {project.roster
                                    ? `«${project.roster.name}» · ${project.roster.active ? 'идэвхтэй' : 'идэвхгүй'} · ${project.roster.linked ? 'акаунт холбогдсон' : 'акаунт холбогдоогүй'} · ${project.roster.registered ? 'төсөлд бүртгэлтэй' : 'төсөлд бүртгэлгүй'}`
                                    : 'бүртгэлд алга'}
                            </dd></div></div>
                            <div className="flex gap-2"><Mark ok={project.teamReports} /><div><dt className="inline font-medium">Тайланд бусад менежерийг харах: </dt><dd className="inline">{project.teamReports ? 'тийм' : 'үгүй'}</dd></div></div>
                            <div className="flex gap-2"><Mark ok={project.dailyReport.prepare} /><div><dt className="inline font-medium">Өдрийн тайлан бэлтгэх: </dt><dd className="inline">
                                {project.dailyReport.prepare ? 'тийм' : project.dailyReport.view ? 'зөвхөн харна' : 'үгүй'} — {project.dailyReport.reason}
                            </dd></div></div>
                        </dl>
                    </section>)}
                </div>}
            </DialogContent>
        </Dialog>
    );
}
