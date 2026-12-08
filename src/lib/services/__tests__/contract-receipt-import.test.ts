import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { addPayment } from '../PaymentService';
import { commitReceiptImport, previewReceiptImport } from '../ContractReceiptImportService';
import { receiptRequestId } from '@/lib/contracts/receipts-import';

vi.mock('@/lib/utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../PaymentService', () => ({ addPayment: vi.fn() }));

const C1 = '00000000-0000-4000-8000-000000000001';
const C2 = '00000000-0000-4000-8000-000000000002';
const tables: Record<string, unknown[]> = {};
// fetchAllRows-ийн гинж (select → eq → is → order → range); бичилт зөвхөн addPayment-аар.
const db = {
    from: (table: string) => {
        const chain: Record<string, unknown> = {};
        for (const step of ['select', 'eq', 'is', 'order']) chain[step] = () => chain;
        chain.range = async () => ({ data: tables[table] ?? [], error: null });
        return chain;
    },
} as unknown as SupabaseClient;
const ctx = { db, shopId: 'shop-1' };
const csv = (lines: string[]) => {
    const bytes = new TextEncoder().encode(lines.join('\n'));
    return { name: 'хуулга.csv', buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
};
const FILE = csv([
    'Огноо,Харилцагч,Харилцагчийн регистр,Гүйлгээний утга,Төгрөгөөр',
    '2026-12-01,Бат,УП90010101,641-EL-A-25/12 тоот орон сууцны гэрээний төлбөр,17000000',
    '2026-12-02,Дорж,УП90020202,гэрээний төлбөр,"3,000,000.00"',
    '2026-12-03,Сүх,,хүүхдийн мөнгө,500000',
    ',,,,20500000',
]);
const options = { assignments: new Map<number, string>(), today: '2026-12-08' };

beforeEach(() => {
    vi.mocked(addPayment).mockReset().mockResolvedValue({ payment: { id: 'p' } });
    tables.property_contracts = [
        { id: C1, contract_number: '641-EL-A-25/12', unit_label: 'А-25', customer_name: 'Бат', customer_registration: null, contract_status: 'active', paid_amount: 100 },
        { id: C2, contract_number: '700-EL-B-25/1', unit_label: 'Б-1', customer_name: 'Дорж', customer_registration: 'УП90020202', contract_status: 'closed', paid_amount: 0 },
    ];
    tables.payment_schedules = [{ contract_id: C1, installment_number: 2, client_request_id: null }];
});

describe('ContractReceiptImportService', () => {
    it('урьдчилан харахад юу ч бичихгүй; батлахад «Шинэ» мөр бүр PaymentService-ээр нэг орлого (installment, банк)', async () => {
        const preview = await previewReceiptImport(ctx, FILE, options);
        expect(preview.status).toBe(200);
        expect(preview.body).toMatchObject({ counts: { new: 2, duplicate: 0, unmatched: 1, error: 0 }, newAmount: 20_000_000, skipped: [{ row: 5, amount: 20_500_000 }] });
        expect(addPayment).not.toHaveBeenCalled();

        const result = await commitReceiptImport(ctx, FILE, { ...options, planHash: String(preview.body.planHash), skip: new Set() });
        expect(result).toMatchObject({ status: 200, body: { ok: true, posted: 2, postedAmount: 20_000_000, failed: [] } });
        expect(addPayment).toHaveBeenCalledTimes(2);
        expect(addPayment).toHaveBeenCalledWith(db, 'shop-1', C1, {
            client_request_id: receiptRequestId({ date: '2026-12-01', amount: 17_000_000, description: '641-EL-A-25/12 тоот орон сууцны гэрээний төлбөр', registration: 'УП90010101', contractId: C1 }),
            installment_number: 3, label: 'Банкны орлого', due_date: '2026-12-01', amount: 17_000_000, paid_amount: 17_000_000, paid_date: '2026-12-01',
            payment_method: 'bank_transfer', receipt_kind: 'installment', notes: 'Банкны хуулга: 641-EL-A-25/12 тоот орон сууцны гэрээний төлбөр',
        });
        expect(addPayment).toHaveBeenCalledWith(db, 'shop-1', C2, expect.objectContaining({ installment_number: 1, amount: 3_000_000, paid_date: '2026-12-02', receipt_kind: 'installment' }));
    });

    it('гараар сонгосон мөр бүртгэгдэнэ, алгассан ба өмнө бүртгэгдсэн мөр бүртгэгдэхгүй', async () => {
        const assignments = new Map([[4, C2]]);
        const first = await previewReceiptImport(ctx, FILE, { ...options, assignments });
        expect(first.body.counts).toEqual({ new: 3, duplicate: 0, unmatched: 0, error: 0 });
        const key = receiptRequestId({ date: '2026-12-01', amount: 17_000_000, description: '641-EL-A-25/12 тоот орон сууцны гэрээний төлбөр', registration: 'УП90010101', contractId: C1 });
        tables.payment_schedules = [{ contract_id: C1, installment_number: 3, client_request_id: key }];
        // Бүртгэгдсэн эсэх hash-д орохгүй — өмнөх hash-аар батлахад бүртгэгдсэн мөрийг алгасна.
        const result = await commitReceiptImport(ctx, FILE, { ...options, assignments, planHash: String(first.body.planHash), skip: new Set([3]) });
        expect(result.body).toMatchObject({ posted: 1, skipped: 1, duplicates: 1 });
        expect(addPayment).toHaveBeenCalledTimes(1);
        expect(addPayment).toHaveBeenCalledWith(db, 'shop-1', C2, expect.objectContaining({ amount: 500_000, paid_date: '2026-12-03' }));
    });

    it('урьдчилан харснаас хойш өгөгдөл өөрчлөгдвөл 409, юу ч бичихгүй', async () => {
        const preview = await previewReceiptImport(ctx, FILE, options);
        tables.property_contracts = [{ ...(tables.property_contracts[0] as object), contract_status: 'cancelled' }, tables.property_contracts[1]];
        const result = await commitReceiptImport(ctx, FILE, { ...options, planHash: String(preview.body.planHash), skip: new Set() });
        expect(result).toMatchObject({ status: 409, body: { code: 'stale_preview' } });
        expect(addPayment).not.toHaveBeenCalled();
    });

    it('RPC-ийн алдааг мөрөөр нь буцаана (бусад мөр бүртгэгдэнэ)', async () => {
        vi.mocked(addPayment).mockResolvedValueOnce({ error: 'Төлбөрийн өгөгдөл буруу байна', status: 400 });
        const preview = await previewReceiptImport(ctx, FILE, options);
        const result = await commitReceiptImport(ctx, FILE, { ...options, planHash: String(preview.body.planHash), skip: new Set() });
        expect(result.body).toMatchObject({ ok: false, posted: 1, failed: [{ row: 2, error: 'Төлбөрийн өгөгдөл буруу байна' }] });
    });

    it('.xls ба буруу төрлийн файлыг татгалзана', async () => {
        expect((await previewReceiptImport(ctx, { ...FILE, name: 'хуулга.xls' }, options)).status).toBe(400);
        expect((await previewReceiptImport(ctx, { ...FILE, name: 'хуулга.pdf' }, options)).status).toBe(400);
    });
});
