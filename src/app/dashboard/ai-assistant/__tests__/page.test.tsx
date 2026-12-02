import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AIAssistantPage from '../page';

const mocks = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ shop: { id: 'shop-1' }, user: { id: 'user-1' } }) }));
vi.mock('@/lib/navigation/pageTitle', () => ({ usePageTitle: () => undefined }));
vi.mock('@/components/ai-assistant/ConversationSidebar', () => ({
    ConversationSidebar: ({ conversations, onSelect }: { conversations: { id: string; title: string }[]; onSelect: (id: string) => void }) => (
        <ul>{conversations.map((c) => <li key={c.id}><button onClick={() => onSelect(c.id)}>{c.title}</button></li>)}</ul>
    ),
}));
vi.mock('@/components/ai/AiChat', () => ({
    AiChat: ({ initialMessages }: { initialMessages?: { id: string; content: string }[] }) => (
        <div data-testid="chat">{(initialMessages ?? []).map((m) => <p key={m.id}>{m.content}</p>)}</div>
    ),
}));

const json = (body: unknown, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) } as Response);
const conversation = { id: 'conv-1', title: 'Энэ сарын гэрээ', mode: 'orchestrator', created_at: '2026-12-01T02:00:00Z', updated_at: '2026-12-01T02:00:00Z' };

describe('AI туслахын хуудас — чат түүх', () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    beforeEach(() => {
        vi.clearAllMocks();
        fetchMock = vi.fn((url: string) => (url.startsWith('/api/ai-assistant/conversations?')
            ? json({ conversations: [conversation] })
            : json({ conversation, messages: [{ id: 'm1', role: 'user', content: 'Энэ сард хэдэн гэрээ хийсэн бэ?', created_at: '2026-12-01T02:00:00Z' }] })));
        vi.stubGlobal('fetch', fetchMock);
        vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
    });
    afterEach(() => { vi.unstubAllGlobals(); });

    it('хуудас нээгдэхэд өмнөх яриануудыг ачаалж, сонгоход асуултыг харуулна', async () => {
        render(<AIAssistantPage />);
        fireEvent.click(await screen.findByRole('button', { name: 'Энэ сарын гэрээ' }));
        expect(await screen.findByText('Энэ сард хэдэн гэрээ хийсэн бэ?')).toBeVisible();
        expect(fetchMock).toHaveBeenCalledWith('/api/ai-assistant/conversations?shopId=shop-1');
    });

    it('яриа ачаалагдаагүй бол хоосон чат биш, алдаа харуулна', async () => {
        fetchMock.mockImplementation((url: string) => (url.startsWith('/api/ai-assistant/conversations?')
            ? json({ conversations: [conversation] })
            : json({ error: 'Failed to fetch messages' }, false)));
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        render(<AIAssistantPage />);
        fireEvent.click(await screen.findByRole('button', { name: 'Энэ сарын гэрээ' }));
        await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Яриаг ачаалж чадсангүй. Дахин оролдоно уу.'));
    });
});
