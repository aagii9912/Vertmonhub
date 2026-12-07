// @vitest-environment node
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** Migration 20261207120000: модулийн түвшин + өгөгдлийн хүрээ (save_role-ийн 5 аргументтай хувилбар). */
const actor = '20000000-0000-4000-8000-000000000001';
let db: PGlite;

type Saved = { id: string; name: string; data_scope: string | null; role_permissions: Array<{ module: string; level: string | null }> };
const role = async (sql: string, params: unknown[]) => (await db.query<{ role: Saved }>(sql, params)).rows[0].role;
const levelsOf = (saved: Saved) => Object.fromEntries(saved.role_permissions.map(rp => [rp.module, rp.level]));

beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
        CREATE TABLE roles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE,
            display_name text NOT NULL, display_name_mn text NOT NULL, description text,
            can_write boolean DEFAULT false, can_delete boolean DEFAULT false, can_access_admin boolean DEFAULT false,
            is_system boolean DEFAULT false, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
        CREATE TABLE role_permissions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE, module text NOT NULL, UNIQUE(role_id, module));
        CREATE TABLE admin_audit_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid,
            action varchar(64) NOT NULL, target_id text, meta jsonb DEFAULT '{}'::jsonb);
        GRANT ALL ON roles, role_permissions, admin_audit_log TO service_role;
        INSERT INTO roles(name, display_name, display_name_mn, can_write) VALUES ('legacy', 'Legacy', 'Хуучин', true);
        INSERT INTO role_permissions(role_id, module) SELECT id, 'leads' FROM roles WHERE name = 'legacy';
    `);
    await db.exec(readFileSync('supabase/migrations/20261004120000_save_role_rpc.sql', 'utf8'));
    const migration = readFileSync('supabase/migrations/20261207120000_role_module_levels_data_scope.sql', 'utf8');
    await db.exec(migration);
    await db.exec(migration); // idempotent
});
afterAll(async () => { await db.close(); });

describe('role levels and data scope migration', () => {
    it('leaves existing rows without a level or scope and keeps one save_role', async () => {
        const { rows } = await db.query<{ ok: boolean }>(`SELECT
            NOT EXISTS (SELECT 1 FROM role_permissions WHERE level IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM roles WHERE data_scope IS NOT NULL)
            AND (SELECT count(*) FROM pg_proc WHERE proname = 'save_role') = 1 AS ok`);
        expect(rows[0].ok).toBe(true);
    });

    it('the earlier four-argument call still works and keeps stored levels', async () => {
        const created = await role('SELECT save_role(NULL, $1::jsonb, $2::text[], $3::uuid) AS role',
            [JSON.stringify({ name: 'assistant', display_name: 'Assistant', display_name_mn: 'Туслах' }), ['dashboard', 'leads'], actor]);
        expect(levelsOf(created)).toEqual({ dashboard: null, leads: null });
        const leveled = await role('SELECT save_role($1::uuid, $2::jsonb, NULL, $3::uuid, $4::jsonb) AS role',
            [created.id, '{}', actor, JSON.stringify({ leads: 'read', contracts: 'delete' })]);
        // Grant-гүй модулийн түвшин үл тооцогдоно.
        expect(levelsOf(leveled)).toEqual({ dashboard: null, leads: 'read' });
        const regranted = await role('SELECT save_role($1::uuid, $2::jsonb, $3::text[], $4::uuid) AS role',
            [created.id, '{}', ['dashboard', 'leads', 'contracts'], actor]);
        expect(levelsOf(regranted)).toEqual({ contracts: null, dashboard: null, leads: 'read' });
        const cleared = await role('SELECT save_role($1::uuid, $2::jsonb, NULL, $3::uuid, $4::jsonb) AS role',
            [created.id, '{}', actor, JSON.stringify({ leads: null })]);
        expect(levelsOf(cleared).leads).toBeNull();
    });

    it('sets and clears the data scope, rejects unknown values and audits the change', async () => {
        const { rows } = await db.query<{ id: string }>("SELECT id FROM roles WHERE name = 'assistant'");
        const id = rows[0].id;
        const own = await role('SELECT save_role($1::uuid, $2::jsonb, NULL, $3::uuid) AS role', [id, JSON.stringify({ data_scope: 'own' }), actor]);
        expect(own.data_scope).toBe('own');
        const untouched = await role('SELECT save_role($1::uuid, $2::jsonb, NULL, $3::uuid) AS role', [id, JSON.stringify({ can_write: true }), actor]);
        expect(untouched.data_scope).toBe('own');
        const cleared = await role('SELECT save_role($1::uuid, $2::jsonb, NULL, $3::uuid) AS role', [id, JSON.stringify({ data_scope: null }), actor]);
        expect(cleared.data_scope).toBeNull();
        await expect(db.query('SELECT save_role($1::uuid, $2::jsonb, NULL, $3::uuid)', [id, JSON.stringify({ data_scope: 'everything' }), actor]))
            .rejects.toMatchObject({ code: '23514' });
        await expect(db.query('SELECT save_role($1::uuid, $2::jsonb, NULL, $3::uuid, $4::jsonb)', [id, '{}', actor, JSON.stringify({ leads: 'admin' })]))
            .rejects.toMatchObject({ code: '23514' });
        const audit = await db.query<{ meta: { data_scope?: string } }>("SELECT meta FROM admin_audit_log WHERE meta ? 'data_scope' ORDER BY id");
        expect(audit.rows.map(row => row.meta.data_scope).sort()).toEqual(['legacy', 'own']);
    });

    it('only service_role may execute it', async () => {
        const { rows } = await db.query<{ anon: boolean; auth: boolean; service: boolean }>(`SELECT
            has_function_privilege('anon', 'save_role(uuid, jsonb, text[], uuid, jsonb)', 'EXECUTE') AS anon,
            has_function_privilege('authenticated', 'save_role(uuid, jsonb, text[], uuid, jsonb)', 'EXECUTE') AS auth,
            has_function_privilege('service_role', 'save_role(uuid, jsonb, text[], uuid, jsonb)', 'EXECUTE') AS service`);
        expect(rows[0]).toEqual({ anon: false, auth: false, service: true });
    });
});
