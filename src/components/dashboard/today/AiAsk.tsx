'use client';

import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useModuleAccess } from '@/hooks/useModuleAccess';
import { openAiPanel } from '@/lib/ai/context';
import { cn } from '@/lib/utils';
import type { DashboardView } from './WorkspaceIntro';

const EXAMPLES: Record<DashboardView, readonly (readonly [label: string, prompt: string])[]> = {
    sales: [
        ['Өдрийн ажлаа эрэмбэлэх', 'Миний өнөөдрийн ажлыг шалгаад хамгийн чухал 3 ажлыг эрэмбэлж өг.'],
        ['Дуудлага бүртгэх', 'Лидтэй ярьсан дуудлага, үр дүн, дараагийн холбогдох хугацааг бүртгэхэд туслаач.'],
    ],
    marketing: [
        ['Өнөөдрийн контент', 'Контент төлөвлөгөөнөөс өнөөдөр болон хоцорсон контентыг жагсааж, юуг эхэлж нийтлэхийг эрэмбэл.'],
        ['Ирэх 7 хоногийг төлөвлөх', 'Ирэх 7 хоногийн контент төлөвлөгөөг шалга. Контентгүй өдөр, давхацсан өдрийг онцолж, нөхөх санал өг.'],
    ],
};

/**
 * AI туслахад нэг өгүүлбэрээр даалгах. `bar` — самбарын дээд нэг мөр (захирал, маркетинг);
 * `card` — «Өнөөдөр»-ийн баруун багана: менежерт эхлээд залгах ажил нь харагдана.
 */
export function AiAsk({ variant = 'sales', layout = 'bar', className }: { variant?: DashboardView; layout?: 'bar' | 'card'; className?: string }) {
    const { can } = useModuleAccess();
    const [prompt, setPrompt] = useState('');
    if (!can('ai-assistant')) return null;
    const ask = (text: string) => { if (text.trim()) { openAiPanel(text.trim()); setPrompt(''); } };
    const card = layout === 'card';

    return (
        <section aria-label="AI туслахаас асуух" className={cn(card ? 'rounded-xl border border-border bg-surface p-5 shadow-xs' : 'flex flex-wrap items-center gap-2', className)}>
            {card && <h2 className="mb-3 text-lg font-semibold text-foreground">AI туслахаас асуух</h2>}
            <form
                onSubmit={(event) => { event.preventDefault(); ask(prompt); }}
                className={cn('ai-composer flex min-w-0 items-center gap-2 rounded-lg border border-control bg-surface py-1 pl-3.5 pr-1', !card && 'min-w-80 flex-1')}
            >
                <Sparkles aria-hidden="true" className="size-[18px] shrink-0 text-brand-strong" />
                <label htmlFor="workspace-prompt" className="sr-only">AI туслахад өгөх даалгавар</label>
                <textarea
                    id="workspace-prompt"
                    value={prompt}
                    onChange={(event) => setPrompt(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); ask(prompt); }
                    }}
                    rows={1}
                    maxLength={8000}
                    placeholder={card ? 'Юу хийх вэ?' : 'AI туслахаас асуух эсвэл ажил даалгах'}
                    className="block h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-sm text-foreground outline-none placeholder:text-muted-foreground"
                />
                <Button type="submit" size="sm" variant="tertiary" disabled={!prompt.trim()}>Асуух</Button>
            </form>
            <div className={cn('flex flex-wrap gap-2', card && 'mt-3')}>
                {EXAMPLES[variant].map(([label, text]) => (
                    <Button key={label} type="button" size={card ? 'sm' : 'md'} variant="secondary" onClick={() => ask(text)}>{label}</Button>
                ))}
            </div>
        </section>
    );
}
