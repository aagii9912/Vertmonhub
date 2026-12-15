// @vitest-environment node
import { readFileSync } from 'node:fs';
import { migrationVerifyQuery } from '@/test/migration-verify';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

const migration = readFileSync('supabase/migrations/20261215120000_cash_receipt_reports.sql', 'utf8');
const shop = '72000000-0000-4000-8000-000000000001';
const otherShop = '72000000-0000-4000-8000-000000000002';
const contract = '73000000-0000-4000-8000-000000000001';
const foreignContract = '73000000-0000-4000-8000-000000000002';
const actor = '74000000-0000-4000-8000-000000000001';
const hash = 'a'.repeat(64);
const request = (n: number) => `75000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

it('20261215120000: a server-only cash report table whose RPC checks rows, total and project and never touches contract money', async () => {
    const db = new PGlite();
    try {
        await db.exec(`
            CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
            GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
            ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
            CREATE TABLE public.shops(id uuid PRIMARY KEY);
            INSERT INTO public.shops VALUES ('${shop}'), ('${otherShop}');
            CREATE TABLE public.property_contracts(id uuid PRIMARY KEY, shop_id uuid NOT NULL, paid_amount numeric, deleted_at timestamptz);
            INSERT INTO public.property_contracts VALUES ('${contract}', '${shop}', NULL, NULL), ('${foreignContract}', '${otherShop}', 5, NULL);
            CREATE TABLE public.admin_audit_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid, action varchar(64) NOT NULL, target_id text, meta jsonb, created_at timestamptz DEFAULT now(), seq bigint GENERATED ALWAYS AS IDENTITY);
        `);
        await db.exec(migration);
        await db.exec(migration); // Дахин ажиллуулж болно.
        expect((await db.query<{ ok: boolean }>(migrationVerifyQuery('20261215120000'))).rows[0].ok).toBe(true);

        await db.exec('SET ROLE service_role');
        const rows = [
            { row: 2, date: '2026-12-01', customer: 'Бат', registration: 'УП90010101', description: 'төлбөр', amount: 17000000, contractId: contract, match: 'number' },
            { row: 3, date: '2026-12-11', customer: null, registration: null, description: null, amount: 5513000.5, contractId: null, match: null },
        ];
        const save = (values: { request?: string; from?: string; to?: string; rows?: unknown; total?: number; shopId?: string } = {}) => db.query<{ r: Record<string, unknown> }>(
            `SELECT public.save_cash_receipt_report($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10) AS r`,
            [values.shopId ?? shop, values.request ?? request(1), values.from ?? '2026-12-01', values.to ?? '2026-12-14', '2026.12.01-2026.12.14_1.xlsx', hash,
                JSON.stringify(values.rows ?? rows), values.total ?? 22513000.5, actor, 'Админ']);

        const saved = (await save()).rows[0].r;
        expect(saved).toMatchObject({ ok: true, replayed: false, rows: 2, total: 22513000.5 });
        // Ижил хүсэлт давтагдвал хадгалсныг буцаана, хоёр дахь мөр үүсгэхгүй.
        expect((await save()).rows[0].r).toMatchObject({ ok: true, replayed: true, id: saved.id });

        for (const [label, bad] of [
            ['row outside the period', { rows: [{ ...rows[0], date: '2026-11-30' }], total: 17000000 }],
            ['non-positive amount', { rows: [{ ...rows[0], amount: 0 }], total: 0 }],
            ['total mismatch', { total: 1 }],
            ['contract of another project', { rows: [{ ...rows[0], contractId: foreignContract }], total: 17000000 }],
            ['future period', { to: '2099-01-01' }],
            ['period over 366 days', { from: '2025-01-01' }],
            ['empty rows', { rows: [], total: 0 }],
        ] as const) {
            await expect(save({ request: request(9), ...bad }), label).rejects.toThrow(/cash report/);
        }

        await save({ request: request(2), from: '2026-12-08', to: '2026-12-14', rows: [rows[1]], total: 5513000.5 });
        const stored = await db.query<{ sequence: string; row_count: number; total_amount: string }>(
            'SELECT sequence, row_count, total_amount FROM public.cash_receipt_reports ORDER BY sequence');
        expect(stored.rows.map(row => [Number(row.sequence), row.row_count, Number(row.total_amount)])).toEqual([[1, 2, 22513000.5], [2, 1, 5513000.5]]);
        // Гэрээний төлсөн дүнд хүрэхгүй.
        expect((await db.query('SELECT paid_amount FROM public.property_contracts WHERE id = $1', [contract])).rows).toEqual([{ paid_amount: null }]);

        const remove = (id: unknown, shopId = shop) => db.query<{ r: Record<string, unknown> }>('SELECT public.delete_cash_receipt_report($1, $2, $3) AS r', [shopId, id, actor]);
        expect((await remove(saved.id, otherShop)).rows[0].r).toEqual({ ok: false, code: 'not_found' });
        expect((await remove(saved.id)).rows[0].r).toMatchObject({ ok: true, replayed: false });
        expect((await remove(saved.id)).rows[0].r).toMatchObject({ ok: true, replayed: true });
        expect((await db.query('SELECT count(*)::int AS n FROM public.cash_receipt_reports WHERE deleted_at IS NULL')).rows).toEqual([{ n: 1 }]);

        const audit = await db.query<{ action: string; meta: Record<string, unknown> }>('SELECT action, meta FROM public.admin_audit_log ORDER BY seq');
        expect(audit.rows.map(row => row.action)).toEqual(['finance.cash_report_import', 'finance.cash_report_import', 'finance.cash_report_delete']);
        expect(audit.rows[0].meta).toMatchObject({ shop_id: shop, rows: 2, matched: 1 });
        expect(JSON.stringify(audit.rows)).not.toContain('УП90010101');

        // Хадгалсан файлыг засах, устгах боломжгүй (зөвхөн буцаах тэмдэг).
        await expect(db.query('UPDATE public.cash_receipt_reports SET total_amount = 0')).rejects.toThrow(/permission denied/);
        await expect(db.query('DELETE FROM public.cash_receipt_reports')).rejects.toThrow(/permission denied/);
        for (const role of ['anon', 'authenticated']) {
            await db.exec(`RESET ROLE; SET ROLE ${role}`);
            await expect(db.query('SELECT 1 FROM public.cash_receipt_reports')).rejects.toThrow(/permission denied/);
            await expect(save({ request: request(3) })).rejects.toThrow(/permission denied/);
        }
    } finally { await db.close(); }
});
