'use client';

import { useState } from 'react';
import { CheckCircle, HelpCircle, Send } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Input } from '@/components/ui/Input';
import { NativeSelect } from '@/components/ui/NativeSelect';
import { Textarea } from '@/components/ui/Textarea';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/Sheet';
import { sidebarRowClass } from '@/components/dashboard/sidebar-row';
import { dashboardFetch } from '@/lib/api/dashboardFetch';

type FeedbackType = 'bug' | 'feature' | 'support';

/** Зүүн цэсний доод «Тусламж»: алдаа мэдээлэх, санал гаргах, асуух — ажлын товчнуудыг халхлахгүй. */
export function FeedbackWidget({ collapsed = false }: { collapsed?: boolean }) {
    const [open, setOpen] = useState(false);
    const [sending, setSending] = useState(false);
    const [sent, setSent] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [feedback, setFeedback] = useState({ type: 'bug' as FeedbackType, message: '', email: '' });

    async function submit(e: React.FormEvent) {
        e.preventDefault();
        if (sending || !feedback.message.trim()) return;
        setSending(true);
        setError(null);
        try {
            const res = await dashboardFetch('/api/feedback', { method: 'POST', body: JSON.stringify(feedback) });
            if (!res.ok) throw new Error('Илгээж чадсангүй. Бичсэн зүйлээ алдалгүй дахин оролдоно уу.');
            setSent(true);
            setFeedback({ type: 'bug', message: '', email: '' });
        } catch (err) { setError(err instanceof Error ? err.message : 'Холболт тасарлаа. Дахин оролдоно уу.'); }
        finally { setSending(false); }
    }

    return <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
            <button type="button" aria-label="Тусламж, санал хүсэлт" title={collapsed ? 'Тусламж' : undefined} onClick={() => setSent(false)}
                className={cn(sidebarRowClass, 'text-sidebar-foreground', collapsed && 'justify-center px-0')}>
                <HelpCircle aria-hidden="true" className="size-5 shrink-0 text-sidebar-muted" strokeWidth={1.75} />
                {!collapsed && 'Тусламж'}
            </button>
        </SheetTrigger>
        <SheetContent className="overflow-y-auto">
            <SheetHeader>
                <SheetTitle>Тусламж, санал хүсэлт</SheetTitle>
                <SheetDescription>Алдаа мэдээлэх, санал гаргах эсвэл тусламж авах.</SheetDescription>
            </SheetHeader>
            {sent ? (
                <div role="status" className="space-y-5 px-6 py-10 text-center">
                    <CheckCircle aria-hidden="true" className="mx-auto size-12 text-status-success" />
                    <p className="text-base">Таны санал хүсэлт илгээгдлээ.</p>
                    <Button variant="secondary" onClick={() => setOpen(false)}>Хаах</Button>
                </div>
            ) : (
                <form onSubmit={submit} className="flex flex-col gap-5 px-6 pb-6">
                    <FormField label="Төрөл" htmlFor="feedback-type">
                        <NativeSelect id="feedback-type" value={feedback.type} onChange={e => setFeedback(f => ({ ...f, type: e.target.value as FeedbackType }))}>
                            <option value="bug">Алдаа мэдэгдэх</option>
                            <option value="feature">Санал хүсэлт</option>
                            <option value="support">Тусламж авах</option>
                        </NativeSelect>
                    </FormField>
                    <FormField label="Дэлгэрэнгүй" htmlFor="feedback-message">
                        <Textarea id="feedback-message" required rows={5} value={feedback.message} onChange={e => setFeedback(f => ({ ...f, message: e.target.value }))}
                            placeholder="Ямар алхам дээр юу болсон эсвэл юуг сайжруулахыг бичнэ үү…" />
                    </FormField>
                    <FormField label="Хариу авах имэйл (заавал биш)" htmlFor="feedback-email">
                        <Input id="feedback-email" type="email" value={feedback.email} onChange={e => setFeedback(f => ({ ...f, email: e.target.value }))} />
                    </FormField>
                    {error && <p role="alert" className="text-sm font-medium text-status-danger">{error}</p>}
                    <Button type="submit" size="lg" isLoading={sending} disabled={!feedback.message.trim()}>{!sending && <Send aria-hidden="true" />}Илгээх</Button>
                </form>
            )}
        </SheetContent>
    </Sheet>;
}
