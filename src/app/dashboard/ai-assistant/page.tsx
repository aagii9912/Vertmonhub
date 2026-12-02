'use client';

import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useAIConversations, type AIConversationMessage } from '@/hooks/useAIConversations';
import { ConversationSidebar } from '@/components/ai-assistant/ConversationSidebar';
import { AiChat, type AiMessage } from '@/components/ai/AiChat';
import { usePageTitle } from '@/lib/navigation/pageTitle';

const NARROW = '(max-width: 767px)';
function subscribeNarrow(onChange: () => void) {
    const mq = window.matchMedia(NARROW);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
}

/**
 * /dashboard/ai-assistant — бүтэн хуудас: зүүн талд яриануудын түүх, баруун
 * талд AiChat (панелтай ижил). Панел өдөр тутмын хэрэглээ, энэ хуудас түүх/урт ажилд.
 */
export default function AIAssistantPage() {
    usePageTitle('AI туслах');
    const { shop } = useAuth();
    const {
        conversations, activeConversationId, setActiveConversationId, loading, messagesLoading,
        loadMessages, renameConversation, deleteConversation, loadConversations,
    } = useAIConversations({ shopId: shop?.id });
    // Түүх анхнаасаа нээлттэй — хураагдсан үед хэрэглэгч өмнөх асуултаа олдоггүй байв.
    // Нарийн цонхонд самбар чатыг давхарлаж хаадаг тул тэнд хэрэглэгч өөрөө нээх хүртэл хураана.
    const narrow = useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches, () => false);
    const [choice, setChoice] = useState<boolean | null>(null);
    const collapsed = choice ?? narrow;
    const setCollapsed = (next: (v: boolean) => boolean) => setChoice(next(collapsed));
    const [initial, setInitial] = useState<AiMessage[] | undefined>(undefined);
    const [session, setSession] = useState(0);

    const openConversation = useCallback(async (id: string) => {
        const { messages, failed, aborted } = await loadMessages(id);
        if (aborted) return; // хэрэглэгч өөр яриа сонгосон
        if (failed) { toast.error('Яриаг ачаалж чадсангүй. Дахин оролдоно уу.'); return; }
        setActiveConversationId(id);
        setInitial((messages as AIConversationMessage[]).map((m) => ({
            id: m.id, role: m.role, content: m.content,
            chartConfig: m.chart_config ?? null, data: m.data, agentsUsed: m.agents_used || undefined, trace: m.trace || undefined,
        })));
        setSession((s) => s + 1);
    }, [setActiveConversationId, loadMessages]);

    const newChat = () => { setActiveConversationId(null); setInitial([]); setSession((s) => s + 1); };

    // Хуудас нээгдэх, төсөл солигдох, шинэ яриа серверт үүсэх бүрт түүхийг ачаална.
    // Өмнө нь зөвхөн яриа идэвхтэй болсны дараа ачаалдаг байсан тул хуудас руу
    // дөнгөж орсон хэрэглэгч өмнөх асуултуудаа «Чат түүх»-ээс олж чаддаггүй байв.
    useEffect(() => { void loadConversations(); }, [activeConversationId, loadConversations]);

    return (
        <div className="relative flex h-full min-h-0">
            <h1 className="sr-only">AI туслах</h1>
            <ConversationSidebar
                conversations={conversations}
                activeId={activeConversationId}
                loading={loading}
                collapsed={collapsed}
                onToggleCollapse={() => setCollapsed((v) => !v)}
                onSelect={(id) => void openConversation(id)}
                onNewChat={newChat}
                onRename={renameConversation}
                onDelete={(id) => { void deleteConversation(id); if (id === activeConversationId) newChat(); }}
            />
            <div className="flex min-w-0 flex-1 flex-col bg-surface">
                <AiChat
                    key={session}
                    className="min-h-0 flex-1"
                    conversationId={activeConversationId}
                    onConversationId={(id) => { setActiveConversationId(id); }}
                    initialMessages={initial}
                    messagesLoading={messagesLoading}
                    active
                />
            </div>
        </div>
    );
}
