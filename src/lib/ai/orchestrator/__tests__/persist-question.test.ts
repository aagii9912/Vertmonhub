import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { persistAssistantExchange, persistUnansweredQuestion } from '../http';
import type { OrchestratorResult } from '../types';

vi.mock('../memory', () => ({ loadConversationSummary: vi.fn(), maybeUpdateSummary: vi.fn() }));

type Row = Record<string, unknown>;

/** Хадгалалтын дуудлагуудад хүрэлцэх жижиг хүснэгтэн хуурамч DB. */
function fakeDb() {
    const tables: Record<string, Row[]> = { ai_conversations: [], ai_messages: [] };
    let seq = 0;
    const from = (table: string) => {
        const filters: [string, unknown][] = [];
        let op: 'select' | 'insert' | 'update' = 'select';
        let payload: Row[] = [];
        let patch: Row = {};
        let limit = Infinity;
        let desc = false;
        const run = () => {
            if (op === 'insert') {
                const rows = payload.map((r) => ({ id: `${table}-${++seq}`, created_at: seq, ...r }));
                tables[table].push(...rows);
                return rows;
            }
            const hit = tables[table].filter((r) => filters.every(([k, v]) => r[k] === v));
            if (op === 'update') { hit.forEach((r) => Object.assign(r, patch)); return hit; }
            const sorted = desc ? [...hit].reverse() : hit;
            return sorted.slice(0, limit);
        };
        const q = {
            select: () => q,
            insert: (rows: Row | Row[]) => { op = 'insert'; payload = Array.isArray(rows) ? rows : [rows]; return q; },
            update: (p: Row) => { op = 'update'; patch = p; return q; },
            eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
            order: (_: string, o: { ascending: boolean }) => { desc = !o.ascending; return q; },
            limit: (n: number) => { limit = n; return q; },
            single: async () => ({ data: run()[0] ?? null, error: null }),
            maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
            then: (resolve: (v: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: run(), error: null }).then(resolve),
        };
        return q;
    };
    return { db: { from } as unknown as SupabaseClient, tables };
}

const answer = { text: 'Энэ сард 4 гэрээ.', agentsUsed: [], trace: null } as unknown as OrchestratorResult;

describe('AI асуултын хадгалалт', () => {
    it('хариу гараагүй асуултыг түүхэнд үлдээж, дахин оролдоход давхар бичихгүй', async () => {
        const { db, tables } = fakeDb();
        const base = { adminDb: db, userId: 'user-1', effectiveShopId: 'shop-1', message: 'Энэ сард хэдэн гэрээ хийсэн бэ?' };

        const id = await persistUnansweredQuestion({ ...base, conversationId: null });
        expect(id).toBeTruthy();
        expect(tables.ai_conversations).toHaveLength(1);
        expect(tables.ai_messages.map((m) => m.role)).toEqual(['user']);

        // Дахин алдаа гарсан ч нэг л асуулт
        expect(await persistUnansweredQuestion({ ...base, conversationId: id })).toBe(id);
        expect(tables.ai_messages).toHaveLength(1);

        // Амжилттай дахин оролдлого: зөвхөн хариу нэмэгдэнэ
        expect(await persistAssistantExchange({ ...base, conversationId: id }, answer)).toBe(id);
        expect(tables.ai_conversations).toHaveLength(1);
        expect(tables.ai_messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    });

    it('өөр хэрэглэгчийн ярианд бичихгүй, шинэ яриа үүсгэнэ', async () => {
        const { db, tables } = fakeDb();
        tables.ai_conversations.push({ id: 'foreign', user_id: 'user-2', shop_id: 'shop-1' });
        const id = await persistUnansweredQuestion({ adminDb: db, userId: 'user-1', effectiveShopId: 'shop-1', message: 'Сайн уу', conversationId: 'foreign' });
        expect(id).not.toBe('foreign');
        expect(tables.ai_messages).toEqual([expect.objectContaining({ conversation_id: id, role: 'user' })]);
    });
});
