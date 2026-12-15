import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadWeeklySales } from '../weekly-sales-load';

type Row = Record<string, unknown>;
const salesColumns = ['Гэрээний дугаар', 'Бүтээгдэхүүн', 'Нийт дүн', 'Нийт төлсөн дүн', 'Захиалга өгсөн огноо', 'Төлөв', 'Үндсэн захиалагч'];
const productColumns = ['Код', 'Бүтээгдэхүүний төрөл', 'Бүтээгдэхүүний төлөв', 'Давхар', 'Загвар'];
const saleRow = (paid: string) => ({ 'Гэрээний дугаар': 'EL-1', 'Бүтээгдэхүүн': 'Б1-2, E2, Орон сууц, ЭЛИЗИУМ', 'Нийт дүн': '100', 'Нийт төлсөн дүн': paid,
    'Захиалга өгсөн огноо': '2026-09-17', 'Төлөв': 'Гэрээ үүссэн', 'Үндсэн захиалагч': 'Тест.Хүн АА12345678' });

function fakeDb(tables: Record<string, Row[]>, calls: string[] = [], options: { missingColumn?: string } = {}) {
    return { from(table: string) {
        const filters: Array<(row: Row) => boolean> = [];
        let selected = '';
        let head = false;
        const query: Record<string, unknown> = {
            select: (columns: string, options?: { head?: boolean }) => { selected = columns; head = !!options?.head; calls.push(`${table}:${columns}`); return query; },
            eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query; },
            in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return query; },
            is: (key: string, value: null) => { filters.push(row => (row[key] ?? null) === value); return query; },
            // Зөвхөн «цуцлаагүй» шүүлтийг дуурайна.
            or: (expression: string) => { if (expression.includes('neq.cancelled')) filters.push(row => row.contract_status !== 'cancelled'); return query; },
            gte: () => query, order: () => query, limit: () => query,
            lte: (key: string, value: string) => { filters.push(row => String(row[key]) <= value); return query; },
            range: () => query,
            maybeSingle: async () => ({ data: (tables[table] ?? []).filter(row => filters.every(f => f(row)))[0] ?? null, error: null }),
            then: (resolve: (value: unknown) => unknown) => {
                if (options.missingColumn && selected.includes(options.missingColumn))
                    return Promise.resolve({ data: null, error: { code: '42703', message: `column ${table}.${options.missingColumn} does not exist` } }).then(resolve);
                let rows = (tables[table] ?? []).filter(row => filters.every(f => f(row)));
                if (head) return Promise.resolve({ data: null, count: rows.length, error: null }).then(resolve);
                if (table === 'erp_imports' && selected.includes('columns:datasets->0->columns'))
                    rows = rows.map(row => ({ id: row.id, source: row.source, report_date: row.report_date, columns: (row.datasets as Array<{ columns: string[] }>)[0]?.columns ?? null }));
                return Promise.resolve({ data: rows, error: null }).then(resolve);
            },
        };
        return query;
    } } as unknown as SupabaseClient;
}

describe('loadWeeklySales', () => {
    it('picks the latest sales and product snapshots up to the meeting and hides customers without contract access', async () => {
        const db = fakeDb({
            erp_imports: [
                { id: 'future', shop_id: 's', source: 'ERP гэрээ', report_date: '2026-09-30', datasets: [{ name: 'S', columns: salesColumns, keyColumns: [], rows: [saleRow('99')] }] },
                { id: 'now', shop_id: 's', source: 'ERP гэрээ', report_date: '2026-09-22', datasets: [{ name: 'S', columns: salesColumns, keyColumns: [], rows: [saleRow('60')] }] },
                { id: 'prev', shop_id: 's', source: 'ERP гэрээ', report_date: '2026-09-15', datasets: [{ name: 'S', columns: salesColumns, keyColumns: [], rows: [saleRow('30')] }] },
                { id: 'products', shop_id: 's', source: 'Elysium ERP', report_date: '2026-09-20', datasets: [{ name: 'P', columns: productColumns, keyColumns: [], rows: [
                    { 'Код': 'Б1-2', 'Бүтээгдэхүүний төрөл': 'Орон сууц', 'Бүтээгдэхүүний төлөв': 'Гэрээ баталгаажсан', 'Давхар': '02', 'Загвар': 'E2' },
                ] }] },
                { id: 'other-shop', shop_id: 'x', source: 'ERP гэрээ', report_date: '2026-09-22', datasets: [{ name: 'S', columns: salesColumns, keyColumns: [], rows: [] }] },
            ],
            team_sales_targets: [{ shop_id: 's', year: 2026, month: 9, target_amount: '200' }],
        });
        const report = await loadWeeklySales(db, { shopId: 's', meetingDate: '2026-09-23', canSeeCustomers: false, canReadFinance: true });
        expect(report.sources).toEqual({ sales: { date: '2026-09-22', source: 'ERP гэрээ' }, previousSales: { date: '2026-09-15', source: 'ERP гэрээ' }, contracts: 'erp', undatedContracts: 0, undatedPlanContracts: 0 });
        expect(report.cash).toMatchObject({ delta: 30 });
        expect(report.week.lines).toEqual([expect.objectContaining({ contractNumber: 'EL-1', customer: null })]);
        expect(report.month).toMatchObject({ total: 100, target: 200, attainmentPct: 50 });
        expect(report.inventory!.source).toEqual({ date: '2026-09-20', source: 'Elysium ERP', kind: 'erp' });
        // Эхний алхам («ERP мэдээлэл оруулах»): хурал 09-23 → долоо хоног 09-16..09-22. Гэрээний экспорт Мягмарынх тул бүтэн,
        // бүтээгдэхүүний экспорт 09-20-ных тул дутуу; HUB жагсаалт ороогүй, ERP-ээр ажилладаг төсөлд заавал биш.
        expect(report.files).toEqual([
            { kind: 'hub', state: 'missing', needed: false, date: null, name: null, by: null },
            { kind: 'products', state: 'partial', needed: true, date: '2026-09-20', name: 'Elysium ERP', by: null },
            { kind: 'sales', state: 'fresh', needed: true, date: '2026-09-22', name: 'ERP гэрээ', by: null },
        ]);

        const visible = await loadWeeklySales(db, { shopId: 's', meetingDate: '2026-09-23', canSeeCustomers: true, canReadFinance: true });
        expect(visible.week.lines[0].customer).toBe('Тест.Хүн');
    });

    it('falls back to CRM contracts and units when no ERP export exists', async () => {
        const calls: string[] = [];
        const db = fakeDb({
            erp_imports: [],
            property_contracts: [{ id: 'c1', shop_id: 's', contract_date: '2026-09-18', product_type: 'parking', total_price: '40', contract_status: 'active', unit_label: '201-5' },
                { id: 'c2', shop_id: 's', contract_date: '2026-09-19', product_type: 'residential', total_price: '90', contract_status: 'cancelled' }],
            property_units: [
                { shop_id: 's', code: '203-209', block: '1477', floor: '05', model: 'A', category: 'residential', sale_area: '57.93', status: 'sold', raw_status: 'Гэрээ баталгаажсан', sales_channel: 'Пропертис', updated_at: '2026-06-24T00:00:00Z' },
                // «Хүлээлгэсэн» нь зарагдсанд тооцогдоно: төлөвөөр ч, зөвхөн эх төлөв (raw_status) байгаа ч.
                { shop_id: 's', code: '203-210', block: '1477', floor: '05', model: 'B', category: 'residential', sale_area: '60', status: 'handed_over', raw_status: 'Хүлээлгэсэн', sales_channel: null, updated_at: '2026-06-24T00:00:00Z' },
                { shop_id: 's', code: '203-211', block: '1477', floor: '05', model: 'C', category: 'residential', sale_area: '61', status: null, raw_status: 'Хүлээлгэсэн', sales_channel: null, updated_at: '2026-06-24T00:00:00Z' },
            ],
        }, calls);
        const report = await loadWeeklySales(db, { shopId: 's', meetingDate: '2026-09-23', canSeeCustomers: true, canReadFinance: true });
        expect(report.sources.contracts).toBe('crm');
        expect(report.week).toMatchObject({ count: 1, total: 40 });
        expect(report.inventory!.source).toEqual({ date: '2026-06-24', source: 'Байрны бүртгэл (CRM)', kind: 'crm' });
        expect(report.inventory!.floorMaps).toEqual([expect.objectContaining({ block: '203', models: ['A', 'B', 'C'], totals: { sold: 3, available: 0, barter: 0 } })]);
        expect(report.inventory!.blocks).toEqual([expect.objectContaining({ block: '203', kind: 'residential', total: 3, statuses: { sold: 1, handed_over: 2 } })]);
        expect(report.month.target).toBeNull();
        expect(report.sources.undatedContracts).toBe(0);
        expect(calls.some(call => call.startsWith('erp_imports:id, datasets'))).toBe(false);
    });

    it('returns the month lines with the CRM floor and masks their customers like the week lines', async () => {
        const db = fakeDb({
            erp_imports: [],
            property_contracts: [
                { id: 'm1', shop_id: 's', contract_date: '2026-10-08', product_type: 'residential', block_name: 'Б2', floor: '12', unit_label: 'Б2-171', total_price: '439812000',
                    contract_status: 'active', customer_first_name: 'Мэндбаяр', customer_last_name: 'Болд', customer_name: 'Болд Мэндбаяр' },
                { id: 'm2', shop_id: 's', contract_date: '2026-10-15', product_type: 'parking', block_name: 'Б1', floor: 'B1', unit_label: 'Б1-13 (01)', total_price: '86600000', contract_status: null },
                { id: 'm3', shop_id: 's', contract_date: '2026-10-04', product_type: 'residential', block_name: 'Б2', floor: '05', total_price: '1', contract_status: 'cancelled' },
            ],
        });
        const hidden = await loadWeeklySales(db, { shopId: 's', meetingDate: '2026-10-21', canSeeCustomers: false, canReadFinance: true });
        expect(hidden.month.lines.map(line => [line.key, line.floor, line.customer, line.referral])).toEqual([['m1', 12, null, null], ['m2', null, null, null]]);
        expect(hidden.month).toMatchObject({ count: 2, total: 526412000 });
        const visible = await loadWeeklySales(db, { shopId: 's', meetingDate: '2026-10-21', canSeeCustomers: true, canReadFinance: true });
        expect(visible.month.lines[0].customer).toBe('Б.Мэндбаяр');
    });

    it('names each month line\'s «Сэжим» and still reads contracts before the referral migration', async () => {
        const tables = {
            erp_imports: [],
            property_contracts: [
                { id: 'r1', shop_id: 's', contract_date: '2026-10-08', product_type: 'residential', block_name: 'Б2', unit_label: 'Б2-171', total_price: '1', contract_status: 'active', referral_source_id: 'ref-near' },
                { id: 'r2', shop_id: 's', contract_date: '2026-10-09', product_type: 'residential', block_name: 'Б2', unit_label: 'Б2-172', total_price: '1', contract_status: 'active', referral_source_id: null },
            ],
            sales_referral_sources: [{ id: 'ref-near', shop_id: 's', name: 'Ойрхон амьдардаг', sort_order: 10, archived_at: '2026-10-20T00:00:00Z' }],
        };
        const report = await loadWeeklySales(fakeDb(tables), { shopId: 's', meetingDate: '2026-10-21', canSeeCustomers: true, canReadFinance: true });
        // Архивласан сонголтын нэр ч хадгалагдсан мөрөнд харагдана.
        expect(report.month.lines.map(line => [line.key, line.referral])).toEqual([['r1', 'Ойрхон амьдардаг'], ['r2', null]]);
        // Migration ороогүй: эхний уншилт баганагүй алдаа өгнө → сэжимгүйгээр дахин уншина (тайлан унахгүй).
        const calls: string[] = [];
        const legacyRows = tables.property_contracts.map(({ referral_source_id: _ref, ...row }) => row);
        const before = await loadWeeklySales(fakeDb({ ...tables, property_contracts: legacyRows }, calls, { missingColumn: 'referral_source_id' }),
            { shopId: 's', meetingDate: '2026-10-21', canSeeCustomers: true, canReadFinance: true });
        expect(before.month.lines.map(line => [line.key, line.referral])).toEqual([['r1', null], ['r2', null]]);
        const contractReads = calls.filter(call => call.startsWith('property_contracts:id, contract_number'));
        expect(contractReads.map(call => call.includes('referral_source_id'))).toEqual([true, false]);
    });

    it('reads cash from the stored «Касс, харилцахын тайлан» once the project has one, per contract manager, and hides it without finance', async () => {
        const line = (row: number, date: string, amount: number, contractId: string | null) =>
            ({ row, date, customer: null, registration: null, description: null, amount, contractId, match: contractId ? 'number' : null });
        const tables = {
            erp_imports: [
                // ERP snapshot-ын зөрүү (30) кассын тайлан орсон төсөлд уншигдахгүй.
                { id: 'now', shop_id: 's', source: 'ERP гэрээ', report_date: '2026-12-15', datasets: [{ name: 'S', columns: salesColumns, keyColumns: [], rows: [saleRow('60')] }] },
                { id: 'prev', shop_id: 's', source: 'ERP гэрээ', report_date: '2026-12-08', datasets: [{ name: 'S', columns: salesColumns, keyColumns: [], rows: [saleRow('30')] }] },
            ],
            property_contracts: [
                { id: 'k1', shop_id: 's', contract_date: '2025-05-01', product_type: 'residential', block_name: 'Б1', total_price: '1', contract_status: 'active', sales_manager: 'Номин', sales_channel: null },
                { id: 'k2', shop_id: 's', contract_date: '2025-05-02', product_type: 'residential', block_name: 'Б1', total_price: '1', contract_status: 'active', sales_manager: null, sales_channel: null },
            ],
            cash_receipt_reports: [{
                id: 'f1', shop_id: 's', deleted_at: null, sequence: 1, period_from: '2026-12-01', period_to: '2026-12-14', file_name: '2026.12.01-2026.12.14_1.xlsx',
                created_at: '2026-12-15T02:00:00Z', created_by_name: null, row_count: 4, total_amount: 0,
                rows: [line(2, '2026-12-04', 160_000_000, 'k1'), line(3, '2026-12-10', 32_250_000, 'k1'), line(4, '2026-12-11', 5_513_000, 'k2'), line(5, '2026-12-12', 1_000, null)],
            }],
        };
        const report = await loadWeeklySales(fakeDb(tables), { shopId: 's', meetingDate: '2026-12-16', canSeeCustomers: true, canReadFinance: true });
        // Хурлын долоо хоног 12.09–12.15: 12.04-ний орлого орохгүй; 12.15-ыг файл хамраагүй — доод хязгаар.
        expect(report.cash).toMatchObject({ source: 'cash_report', from: '2026-12-09', to: '2026-12-15', delta: 37_764_000, lowerBound: true, unassigned: 1_000 });
        expect(report.cash!.basis).toContain('хамраагүй өдөр 2026.12.15');
        expect(report.byManager.find(row => row.manager === 'Номин')?.cash).toBe(32_250_000);
        expect(report.byManager.find(row => row.manager === 'Менежергүй')?.cash).toBe(5_513_000);
        expect(report.files.find(file => file.kind === 'cash')).toMatchObject({ date: '2026-12-14', name: '2026.12.01-2026.12.14_1.xlsx' });

        const hidden = await loadWeeklySales(fakeDb(tables), { shopId: 's', meetingDate: '2026-12-16', canSeeCustomers: true, canReadFinance: false });
        expect(hidden.cash).toBeNull();
        expect(hidden.cashHidden).toBe(true);
        expect(hidden.notes).toContain('Мөнгөн орлогыг санхүүгийн эрхтэй ажилтан харна.');
    });

    it('counts undated CRM contracts so the week and month are reported as unknown, not zero', async () => {
        // Elysium: гэрээ нь ERP-ийн байрны экспортоос үүссэн, гэрээ байгуулсан огноогүй.
        const db = fakeDb({
            erp_imports: [],
            property_contracts: [
                { id: 'e1', shop_id: 's', contract_date: null, total_price: null, contract_status: 'active', product_type: 'residential', block_name: 'Б1' },
                { id: 'e2', shop_id: 's', contract_date: null, total_price: null, contract_status: null, product_type: 'parking', block_name: 'Б1' },
                { id: 'e3', shop_id: 's', contract_date: null, total_price: null, contract_status: 'cancelled', product_type: 'residential', block_name: 'Б1' },
                { id: 'e4', shop_id: 's', contract_date: null, deleted_at: '2026-09-01', contract_status: 'active', product_type: 'residential', block_name: 'Б1' },
                { id: 'e5', shop_id: 's', contract_date: null, total_price: null, contract_status: 'active', product_type: 'industry', block_name: 'Б1' },
            ],
            team_sales_targets: [{ shop_id: 's', year: 2026, month: 9, target_amount: '5350000000' }],
        });
        const report = await loadWeeklySales(db, { shopId: 's', meetingDate: '2026-09-23', canSeeCustomers: true, canReadFinance: true });
        // Агуулах (e5) огноогүй ч төлөвлөгөөнд хамаарахгүй — хувийг «+» болгох нь зөвхөн e1, e2.
        expect(report.sources).toMatchObject({ contracts: 'crm', undatedContracts: 3, undatedPlanContracts: 2 });
        expect(report.week.count).toBe(0);
        // Төлөвлөгөө байгаа ч гүйцэтгэлийн хувь 0% биш — тодорхойгүй.
        expect(report.month).toMatchObject({ count: 0, target: 5350000000, attainmentPct: null });
        expect(report.notes.join(' ')).toContain('3 гэрээ захиалга өгсөн огноогүй');
        // CRM-ийн нөөц замд ERP-ийн борлуулалтын экспорт мөн долоо хоногийг тооцуулна.
        expect(report.notes.join(' ')).toContain('ERP-ийн борлуулалтын экспортыг оруулбал');
    });
});
