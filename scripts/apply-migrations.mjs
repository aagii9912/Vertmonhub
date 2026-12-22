#!/usr/bin/env node
/**
 * Батлагдсан migration-уудыг production-д оруулна (CLAUDE.md: node + pg, файл бүр нэг гүйлгээнд,
 * хувилбарыг supabase_migrations.schema_migrations-д бүртгэнэ).
 *
 *   node scripts/apply-migrations.mjs 20261004160000 20261004165000           # шалгах (зөвхөн уншина)
 *   node scripts/apply-migrations.mjs 20261004160000 20261004165000 --apply   # оруулах
 *
 * Хүрээ (эхлэл, төгсгөл орно) заавал: түүнээс гадуурх файлд хүрэхгүй — хуучин зарим файл бүртгэлгүй
 * байж болох тул «бүртгэлгүй бүгдийг» хэзээ ч оруулахгүй. Бүртгэгдсэн хувилбарыг алгасна; нэг файл
 * алдаа өгвөл тэр файл бүхэлдээ буцаж, дараагийнх нь эхлэхгүй.
 *
 * DATABASE_URL-ийг орчноос, байхгүй бол .env.local-аас уншина. `--dir=<зам>` нь зөвхөн туршилтад.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const { Client } = require('pg');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const dirArg = args.find((arg) => arg.startsWith('--dir='));
const dir = dirArg ? path.resolve(dirArg.slice('--dir='.length)) : path.join(root, 'supabase', 'migrations');
const [from, to] = args.filter((arg) => /^\d{14}$/.test(arg));

// Энэ хувилбаруудын оруулсны дараах шалгалт (объект бий эсэх). Бусад хувилбарт шалгалтгүй.
const VERIFY = {
    '20261222120000': `SELECT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
            WHERE i.indrelid = 'public.property_contracts'::regclass AND c.relname = 'uq_contracts_shop_number_unit' AND i.indisunique AND i.indisvalid
            AND i.indnkeyatts = 4 AND pg_get_expr(i.indpred, i.indrelid) LIKE '%deleted_at IS NULL%' AND pg_get_expr(i.indpred, i.indrelid) LIKE '%contract_number IS NOT NULL%')
        AND to_regclass('public.uq_contracts_shop_number') IS NULL AS ok`,
    '20261215120000': `SELECT to_regclass('public.cash_receipt_reports') IS NOT NULL
        AND (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.cash_receipt_reports'::regclass)
        AND has_table_privilege('service_role', 'public.cash_receipt_reports', 'SELECT')
        AND NOT has_table_privilege('authenticated', 'public.cash_receipt_reports', 'SELECT')
        AND NOT has_table_privilege('anon', 'public.cash_receipt_reports', 'SELECT')
        AND has_function_privilege('service_role', 'public.save_cash_receipt_report(uuid,uuid,date,date,text,text,jsonb,numeric,uuid,text)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.save_cash_receipt_report(uuid,uuid,date,date,text,text,jsonb,numeric,uuid,text)', 'EXECUTE')
        AND has_function_privilege('service_role', 'public.delete_cash_receipt_report(uuid,uuid,uuid)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.delete_cash_receipt_report(uuid,uuid,uuid)', 'EXECUTE') AS ok`,
    '20261208130000': `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'property_contracts'
            AND column_name = 'contract_channel' AND data_type = 'text' AND is_nullable = 'YES')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_contracts_contract_channel' AND conrelid = 'public.property_contracts'::regclass)
        AND position('contract_channel' in pg_get_functiondef('public.import_contract_list(uuid,uuid,date,text,text,text,jsonb,jsonb,jsonb,boolean,uuid,text)'::regprocedure)) > 0
        AND has_function_privilege('service_role', 'public.import_contract_list(uuid,uuid,date,text,text,text,jsonb,jsonb,jsonb,boolean,uuid,text)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.import_contract_list(uuid,uuid,date,text,text,text,jsonb,jsonb,jsonb,boolean,uuid,text)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.import_contract_list(uuid,uuid,date,text,text,text,jsonb,jsonb,jsonb,boolean,uuid,text)', 'EXECUTE') AS ok`,
    '20261208120000': `SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.property_viewings'::regclass
            AND conname = 'property_viewings_meeting_type_check' AND pg_get_constraintdef(oid) LIKE '%existing_buyer_new%')
        AND (SELECT count(*) = 1 FROM pg_constraint WHERE conrelid = 'public.property_viewings'::regclass AND contype = 'c'
            AND pg_get_constraintdef(oid) LIKE '%meeting_type%')
        AND (SELECT count(*) = 3 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
            AND proname IN ('create_scoped_sales_viewing', 'update_scoped_sales_viewing', 'record_daily_report_meeting')
            AND prosrc LIKE '%existing_buyer_new%')
        AND pg_get_viewdef('public.meeting_monthly_summary'::regclass) LIKE '%existing_buyer_new%'
        AND (SELECT array_to_string(reloptions, ',') ~ 'security_invoker=(on|true)' FROM pg_class WHERE oid = 'public.meeting_monthly_summary'::regclass)
        AND NOT has_function_privilege('anon', 'public.create_scoped_sales_viewing(uuid,uuid,uuid,text,uuid[],jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.update_scoped_sales_viewing(uuid,uuid,uuid,text,uuid[],jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.record_daily_report_meeting(uuid,uuid,text,uuid[],text,date,jsonb)', 'EXECUTE') AS ok`,
    '20261207120000': `SELECT (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
            AND ((table_name = 'role_permissions' AND column_name = 'level') OR (table_name = 'roles' AND column_name = 'data_scope'))) = 2
        AND (SELECT count(*) FROM pg_proc WHERE proname = 'save_role' AND pronamespace = 'public'::regnamespace) = 1
        AND has_function_privilege('service_role', 'public.save_role(uuid, jsonb, text[], uuid, jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.save_role(uuid, jsonb, text[], uuid, jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.save_role(uuid, jsonb, text[], uuid, jsonb)', 'EXECUTE')
        AND NOT EXISTS (SELECT 1 FROM public.role_permissions WHERE level IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM public.roles WHERE data_scope IS NOT NULL) AS ok`,
    '20261201120000': `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'projects'
        AND column_name = 'barter_excluded_from_sales' AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false') AS ok`,
    '20261127150000': `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'projects'
        AND column_name = 'model_with_area' AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false') AS ok`,
    '20261127140000': `SELECT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.project_unit_price_lists') AND relrowsecurity)
        AND to_regclass('public.project_unit_price_one_active_per_list') IS NOT NULL
        AND NOT has_table_privilege('authenticated', 'public.project_unit_price_lists', 'SELECT,INSERT,UPDATE,DELETE')
        AND NOT has_table_privilege('anon', 'public.project_unit_price_lists', 'SELECT,INSERT,UPDATE,DELETE')
        AND has_table_privilege('service_role', 'public.project_unit_price_lists', 'SELECT')
        AND NOT has_table_privilege('service_role', 'public.project_unit_price_lists', 'INSERT,UPDATE,DELETE')
        AND has_function_privilege('service_role', 'public.save_project_unit_price_list(uuid,uuid,text,text,text,integer,text,jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.save_project_unit_price_list(uuid,uuid,text,text,text,integer,text,jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.save_project_unit_price_list(uuid,uuid,text,text,text,integer,text,jsonb)', 'EXECUTE')
        AND has_function_privilege('service_role', 'public.retire_project_unit_price_list(uuid,uuid,text,integer)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.retire_project_unit_price_list(uuid,uuid,text,integer)', 'EXECUTE') AS ok`,
    '20261127130000': `SELECT has_function_privilege('service_role', 'public.save_project_price_list(uuid,uuid,text,text,integer,text,jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.save_project_price_list(uuid,uuid,text,text,integer,text,jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.save_project_price_list(uuid,uuid,text,text,integer,text,jsonb)', 'EXECUTE')
        AND (SELECT prosrc LIKE '%amount_per_sqm%' FROM pg_proc WHERE oid = 'public.save_project_price_list(uuid,uuid,text,text,integer,text,jsonb)'::regprocedure) AS ok`,
    '20261127120000': `SELECT (SELECT count(*) = 3 FROM information_schema.columns WHERE table_schema = 'public'
            AND table_name = 'project_pricing_configs' AND column_name IN ('list_key', 'list_name', 'archived_at'))
        AND to_regclass('public.project_pricing_one_active_per_list') IS NOT NULL
        AND to_regclass('public.project_pricing_list_version') IS NOT NULL
        AND to_regclass('public.project_pricing_one_active') IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.project_pricing_configs WHERE list_key <> 'main')
        AND has_function_privilege('service_role', 'public.save_project_price_list(uuid,uuid,text,text,integer,text,jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.save_project_price_list(uuid,uuid,text,text,integer,text,jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.save_project_price_list(uuid,uuid,text,text,integer,text,jsonb)', 'EXECUTE')
        AND has_function_privilege('service_role', 'public.retire_project_price_list(uuid,uuid,text,integer)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.retire_project_price_list(uuid,uuid,text,integer)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.retire_project_price_list(uuid,uuid,text,integer)', 'EXECUTE')
        AND NOT has_table_privilege('authenticated', 'public.project_pricing_configs', 'SELECT,INSERT,UPDATE,DELETE')
        AND NOT has_table_privilege('service_role', 'public.project_pricing_configs', 'INSERT,UPDATE,DELETE') AS ok`,
    '20261023152000': `SELECT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.report_branding') AND relrowsecurity)
        AND NOT has_table_privilege('authenticated', 'public.report_branding', 'SELECT,INSERT,UPDATE,DELETE')
        AND NOT has_table_privilege('anon', 'public.report_branding', 'SELECT,INSERT,UPDATE,DELETE')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'weekly_report_slides_image_paths_max'
            AND pg_get_constraintdef(oid) ILIKE '%<= 9%')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'weekly_report_slides_section_allowed'
            AND pg_get_constraintdef(oid) ILIKE '%construction%') AS ok`,
    '20261023151000': `SELECT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.sales_referral_sources') AND relrowsecurity)
        AND NOT has_table_privilege('authenticated', 'public.sales_referral_sources', 'SELECT,INSERT,UPDATE,DELETE')
        AND NOT has_table_privilege('anon', 'public.sales_referral_sources', 'SELECT,INSERT,UPDATE,DELETE')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
            AND table_name = 'property_viewings' AND column_name = 'referral_source_id')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
            AND table_name = 'property_contracts' AND column_name = 'referral_source_id')
        AND has_function_privilege('service_role', 'public.create_scoped_sales_viewing(uuid,uuid,uuid,text,uuid[],jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.create_scoped_sales_viewing(uuid,uuid,uuid,text,uuid[],jsonb)', 'EXECUTE')
        AND has_function_privilege('service_role', 'public.record_daily_report_meeting(uuid,uuid,text,uuid[],text,date,jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.record_daily_report_meeting(uuid,uuid,text,uuid[],text,date,jsonb)', 'EXECUTE') AS ok`,
    '20261023150000': `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
            AND table_name = 'team_sales_targets' AND column_name = 'stretch_target_amount')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
            AND table_name = 'team_sales_targets' AND column_name = 'stretch_cashflow_target_amount')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
            AND table_name = 'team_sales_targets' AND column_name = 'activity_targets')
        AND has_function_privilege('service_role', 'public.rename_sales_manager(uuid,text,text,uuid)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.rename_sales_manager(uuid,text,text,uuid)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.rename_sales_manager(uuid,text,text,uuid)', 'EXECUTE')
        AND has_function_privilege('service_role', 'public.save_team_monthly_sales(uuid,integer,jsonb,uuid)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.save_team_monthly_sales(uuid,integer,jsonb,uuid)', 'EXECUTE') AS ok`,
    '20261022160000': `SELECT NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'team_sales_targets' AND column_name IN ('target_count', 'manual_contract_actual_count'))
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'team_sales_targets' AND column_name = 'contract_count_target') AS ok`,
    '20261022140000': `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'property_contracts' AND column_name = 'overdue_amount')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'property_contracts' AND column_name = 'overdue_as_of')
        AND EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.contract_list_imports') AND relrowsecurity)
        AND NOT has_table_privilege('authenticated', 'public.contract_list_imports', 'SELECT,INSERT,UPDATE,DELETE')
        AND NOT has_table_privilege('anon', 'public.contract_list_imports', 'SELECT,INSERT,UPDATE,DELETE')
        AND has_function_privilege('service_role', 'public.import_contract_list(uuid,uuid,date,text,text,text,jsonb,jsonb,jsonb,boolean,uuid,text)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.import_contract_list(uuid,uuid,date,text,text,text,jsonb,jsonb,jsonb,boolean,uuid,text)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.import_contract_list(uuid,uuid,date,text,text,text,jsonb,jsonb,jsonb,boolean,uuid,text)', 'EXECUTE')
        AND EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.property_units_with_buyer') AND relkind = 'v'
            AND reloptions && ARRAY['security_invoker=on', 'security_invoker=true'])
        AND position('cancelled' in pg_get_viewdef('public.property_units_with_buyer'::regclass)) > 0 AS ok`,
    '20261022120000': `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'team_sales_targets' AND column_name = 'contract_count_target')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'team_sales_targets' AND column_name = 'manual_contract_count_actual')
        AND position('v_count_fields' in pg_get_functiondef('public.save_team_monthly_sales(uuid,integer,jsonb,uuid)'::regprocedure)) > 0
        AND NOT has_function_privilege('authenticated', 'public.save_team_monthly_sales(uuid,integer,jsonb,uuid)', 'EXECUTE') AS ok`,
    '20261013140000': `SELECT to_regclass('public.weekly_report_slides') IS NOT NULL
        AND EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'report-media' AND public = false)
        AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'report_media_server_only')
        AND NOT has_table_privilege('authenticated', 'public.weekly_report_slides', 'SELECT')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'content_calendar' AND column_name = 'image_paths')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'content_calendar' AND column_name = 'created_by') AS ok`,
    '20261008130000': `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'team_sales_targets' AND column_name = 'block_amounts')
        AND position('v_blocks' in pg_get_functiondef('public.save_team_monthly_sales(uuid,integer,jsonb,uuid)'::regprocedure)) > 0 AS ok`,
    '20261008120000': `SELECT to_regclass('public.project_pricing_configs') IS NOT NULL
        AND to_regprocedure('public.save_project_pricing(uuid,uuid,integer,text,jsonb)') IS NOT NULL AS ok`,
    '20261008121000': `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'property_viewings' AND column_name = 'interests')
        AND to_regprocedure('public.validate_viewing_interests(uuid,uuid,jsonb)') IS NOT NULL AS ok`,
    '20261008122000': `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'team_sales_targets' AND column_name = 'manual_cashflow_actual_amount')
        AND to_regprocedure('public.save_team_monthly_sales(uuid,integer,jsonb,uuid)') IS NOT NULL AS ok`,
    '20261004160000': `SELECT to_regclass('public.contract_transfers') IS NOT NULL
        AND to_regprocedure('public.transfer_contract(uuid,uuid,jsonb,uuid,uuid,text,text)') IS NOT NULL AS ok`,
    '20261004161000': `SELECT to_regclass('public.lead_categories') IS NOT NULL
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'leads' AND column_name = 'category_id') AS ok`,
    '20261004162000': `SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lead_activities'::regclass AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%quote%') AS ok`,
    '20261004163000': `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'service_logs' AND column_name = 'manager_name')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sales_kpi_months' AND column_name = 'daily') AS ok`,
    '20261004164000': `SELECT to_regclass('public.external_lead_sync') IS NOT NULL AND to_regclass('public.external_lead_imports') IS NOT NULL AS ok`,
    '20261004165000': `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user_profiles' AND column_name = 'phone') AS ok`,
    '20261113120000': `SELECT (SELECT count(*) = 2 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'property_viewings'
            AND column_name IN ('advance_payment_term', 'remainder_payment_term'))
        AND (SELECT count(*) = 2 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
            AND proname IN ('create_scoped_sales_viewing', 'update_scoped_sales_viewing') AND prosrc LIKE '%remainder_payment_term%')
        AND NOT has_function_privilege('anon', 'public.create_scoped_sales_viewing(uuid,uuid,uuid,text,uuid[],jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.update_scoped_sales_viewing(uuid,uuid,uuid,text,uuid[],jsonb)', 'EXECUTE') AS ok`,
    '20261113150000': `SELECT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.sales_work_plan_items') AND relrowsecurity)
        AND NOT has_table_privilege('authenticated', 'public.sales_work_plan_items', 'SELECT,INSERT,UPDATE,DELETE')
        AND NOT has_table_privilege('anon', 'public.sales_work_plan_items', 'SELECT,INSERT,UPDATE,DELETE')
        AND has_table_privilege('service_role', 'public.sales_work_plan_items', 'SELECT,INSERT,UPDATE')
        AND NOT has_table_privilege('service_role', 'public.sales_work_plan_items', 'DELETE') AS ok`,
    '20261118120000': `SELECT has_function_privilege('service_role', 'public.merge_sales_managers(uuid,text,text,uuid)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'public.merge_sales_managers(uuid,text,text,uuid)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.merge_sales_managers(uuid,text,text,uuid)', 'EXECUTE') AS ok`,
};

function databaseUrl() {
    if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
    const file = path.join(root, '.env.local');
    if (!existsSync(file)) throw new Error('DATABASE_URL алга (.env.local эсвэл орчны хувьсагч)');
    const match = readFileSync(file, 'utf8').match(/^DATABASE_URL=(.*)$/m);
    if (!match) throw new Error('.env.local дотор DATABASE_URL алга');
    return match[1].trim().replace(/^["']|["']$/g, '');
}

function sslFor(url) {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || /sslmode=disable/.test(url) ? false : { rejectUnauthorized: false };
}

if (!from || !to || from > to) {
    console.error('Хэрэглээ: node scripts/apply-migrations.mjs <эхлэх хувилбар> <төгсгөл хувилбар> [--apply]');
    process.exit(2);
}

const files = readdirSync(dir)
    .filter((name) => /^\d{14}_.+\.sql$/.test(name))
    .map((name) => ({ version: name.slice(0, 14), name: name.slice(15, -4), file: path.join(dir, name) }))
    .filter((m) => m.version >= from && m.version <= to)
    .sort((a, b) => a.version.localeCompare(b.version));
if (!files.length) {
    console.error(`${from}–${to} хүрээнд migration файл алга (${dir})`);
    process.exit(2);
}

const url = databaseUrl();
const client = new Client({ connectionString: url, ssl: sslFor(url) });
await client.connect();
let failed = false;
try {
    const { rows: [server] } = await client.query("SELECT current_database() AS db, inet_server_addr()::text AS addr, current_setting('server_version') AS version");
    console.log(`Өгөгдлийн сан: ${server.db} @ ${server.addr ?? 'local'} (PostgreSQL ${server.version})`);

    const { rows: columns } = await client.query(`SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'supabase_migrations' AND table_name = 'schema_migrations'`);
    const columnSet = new Set(columns.map((c) => c.column_name));
    if (!columnSet.has('version')) throw new Error('supabase_migrations.schema_migrations хүснэгт алга — зогсов');
    const { rows: recorded } = await client.query('SELECT version FROM supabase_migrations.schema_migrations WHERE version >= $1 AND version <= $2', [from, to]);
    const done = new Set(recorded.map((r) => r.version));
    const { rows: [latest] } = await client.query('SELECT max(version) AS version FROM supabase_migrations.schema_migrations WHERE version < $1', [from]);
    console.log(`Өмнөх сүүлийн бүртгэл: ${latest?.version ?? '—'}\n`);

    for (const m of files) console.log(`${done.has(m.version) ? '✓ бүртгэлтэй ' : '• хүлээгдэж буй'}  ${m.version}_${m.name}`);
    const pending = files.filter((m) => !done.has(m.version));
    if (!pending.length) {
        console.log('\nХүрээн дэх бүх migration бүртгэлтэй. Хийх зүйл алга.');
    } else if (!APPLY) {
        console.log(`\nШалгалт дууслаа (юу ч бичээгүй). Оруулахын тулд: node scripts/apply-migrations.mjs ${from} ${to} --apply`);
    } else {
        for (const m of pending) {
            const sql = readFileSync(m.file, 'utf8');
            process.stdout.write(`\n→ ${m.version}_${m.name} … `);
            try {
                await client.query('BEGIN');
                // Ачаалалтай хүснэгтийг удаан түгжихгүй: түгжээ 10 секундэд олдохгүй бол буцна.
                await client.query("SET LOCAL lock_timeout = '10s'");
                await client.query("SET LOCAL statement_timeout = '120s'");
                await client.query(sql);
                const insertColumns = ['version', ...(columnSet.has('name') ? ['name'] : []), ...(columnSet.has('statements') ? ['statements'] : [])];
                const values = [m.version, ...(columnSet.has('name') ? [m.name] : []), ...(columnSet.has('statements') ? [[]] : [])];
                await client.query(`INSERT INTO supabase_migrations.schema_migrations (${insertColumns.join(', ')})
                    SELECT ${insertColumns.map((_, i) => `$${i + 1}`).join(', ')}
                    WHERE NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = $1)`, values);
                if (VERIFY[m.version]) {
                    const { rows: [check] } = await client.query(VERIFY[m.version]);
                    if (!check?.ok) throw new Error('оруулсны дараах шалгалт таарсангүй');
                }
                await client.query('COMMIT');
                console.log('OK');
            } catch (error) {
                await client.query('ROLLBACK').catch(() => {});
                console.log('АЛДАА — энэ файл бүхэлдээ буцлаа');
                console.error(error instanceof Error ? error.message : error);
                failed = true;
                break;
            }
        }
        console.log(failed ? '\nЗогслоо: алдаатай файлаас хойших migration оруулаагүй.' : '\nБүх migration амжилттай орж бүртгэгдлээ.');
    }
} finally {
    await client.end();
}
process.exit(failed ? 1 : 0);
