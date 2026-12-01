// @vitest-environment node
import { readFileSync } from 'node:fs';
import { migrationVerifyQuery } from '@/test/migration-verify';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

const migration = readFileSync('supabase/migrations/20261201120000_project_barter_excluded.sql', 'utf8');

it('20261201120000: an idempotent report switch that is off for every existing project', async () => {
    const db = new PGlite();
    try {
        await db.exec(`
            CREATE TABLE public.projects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid NOT NULL, name text NOT NULL);
            INSERT INTO public.projects(shop_id, name) VALUES (gen_random_uuid(), 'Mandala Garden'), (gen_random_uuid(), 'Elysium Residence');
        `);
        await db.exec(migration);
        await db.exec(migration);
        expect((await db.query<{ ok: boolean }>(migrationVerifyQuery('20261201120000'))).rows[0].ok).toBe(true);
        expect((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM public.projects WHERE barter_excluded_from_sales')).rows[0].n).toBe(0);
        await db.exec(`UPDATE public.projects SET barter_excluded_from_sales = true WHERE name = 'Elysium Residence'`);
        expect((await db.query<{ name: string }>('SELECT name FROM public.projects WHERE barter_excluded_from_sales')).rows).toEqual([{ name: 'Elysium Residence' }]);
    } finally { await db.close(); }
});
