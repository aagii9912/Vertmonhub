/**
 * «Орлого импорт» (харилцагчийн хүсэлт 2026-12-08): банкнаас 7 хоног бүр ирдэг орлогын хуулгыг (.xlsx / .csv; «Огноо»,
 * «Харилцагч», «Харилцагчийн регистр», «Гүйлгээний утга», «Төгрөгөөр») гэрээтэй тулгах цэвэр дүрэм. Сервер
 * (`ContractReceiptImportService`) урьдчилан харах ба батлахад нэг дүрмээр; DB-д юу ч бичихгүй. `node:crypto`-той тул
 * хуудас зөвхөн төрлийг (`import type`) авна.
 *
 * Эзэмшигчийн шийдвэр (2026-12-08):
 *  1. Гэрээг «Гүйлгээний утга» доторх гэрээний дугаараар (641-EL-A-25/12 гэх мэт) — том/жижиг үсэг, зай, зураас ба налуу
 *     зураасын хувилбар (–, —, ／, \) хамаарахгүй.
 *  2. Дугаар таараагүй бол «Харилцагчийн регистр»-ээр — төслийн ЯГ НЭГ гэрээтэй таарвал л (migration 20261207130000-ийн
 *     `buyerRegistrationKey`-ийн хэвшүүлэлт). Бусад нь «Тохироогүй»: хэрэглэгч гараар сонгоно эсвэл алгасна.
 *  3. Мөр бүр гэрээнд нэг орлого (`PaymentService.addPayment` → `mutate_contract_payment`). Хоцролт энэ кодонд хуваарь ба
 *     нийт төлсөнөөс гардаггүй: «Төлбөр хоцролт ₮» нь HUB файлын огноотой snapshot, хуваарийн хоцролт мөр бүрийн
 *     (дүн − төлсөн). Тиймээс хуваарилалтын хүснэгт зохиохгүй, бүртгэсэн хуваарийн мөрийг өөрчлөхгүй — орлого шинэ мөр болно.
 *  4. Урьдчилан харж батална (Шинэ / Давхардсан / Тохироогүй / Алдаатай).
 *  5. `client_request_id` = мөрийн агуулга (огноо, дүн, утга, регистр, гэрээ)-аас тогтмол UUID → дахин оруулахад давхардахгүй.
 *  6. Орлогын огноо = «Огноо» (Улаанбаатарын өдөр).
 * Нийт дүнгийн мөр (огноогүй, утгагүй эсвэл «Нийт…») алгасна.
 */
import { createHash } from 'node:crypto';
import { toDateStr } from '@/lib/admin/import/mappers';
import { roundMoney } from '@/lib/erp/product-contracts';
import { buyerRegistrationKey } from '@/lib/customers/buyers';
import { contractStatusLabel } from '@/lib/contracts/labels';
import { canonicalJson } from '@/lib/contracts/list-import';

// ---------------------------------------------------------------- Файл задлах

export const RECEIPT_COLUMNS = {
    date: 'Огноо',
    customer: 'Харилцагч',
    registration: 'Харилцагчийн регистр',
    description: 'Гүйлгээний утга',
    amount: 'Төгрөгөөр',
} as const;
type ReceiptColumn = keyof typeof RECEIPT_COLUMNS;
const REQUIRED_COLUMNS: ReceiptColumn[] = ['date', 'description', 'amount'];
/** Толгойн мөрийг эхний 30 мөрөөс хайна (дээр нь банкны нэр, хугацааны гарчиг байдаг). */
const HEADER_SCAN_ROWS = 30;
const TOTAL_LABEL = /^(нийт|бүгд|дүн|total)/i;
/** «17,000,000.00», «17000000», «17 000 000.5». «17000000,00» (таслал = бутархай?) хоёрдмол тул танихгүй. */
const AMOUNT_TEXT = /^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;

/** `readWorkbookGrids`-ийн нэг sheet. */
export interface ReceiptGrid { name: string; hidden?: boolean; rows: Array<{ row: number; cells: unknown[] }> }
export interface ReceiptRow {
    /** Excel-ийн мөрийн дугаар (урьдчилан харах ба батлахад мөрийг таних түлхүүр). */
    row: number;
    date: string | null;
    customer: string | null;
    registration: string | null;
    description: string | null;
    amount: number | null;
    error: string | null;
}
export interface ReceiptSkipped { row: number; reason: string; amount: number | null }
export interface ReceiptParse { found: boolean; sheetName: string | null; rows: ReceiptRow[]; skipped: ReceiptSkipped[] }

const headerKey = (value: unknown) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '');
const blank = (value: unknown) => value === null || value === undefined || (typeof value === 'string' && !value.trim());

function cellText(value: unknown): string | null {
    if (value === null || value === undefined || value instanceof Date) return null;
    const text = String(value).trim().replace(/\s+/g, ' ');
    return text || null;
}

/** Мөнгөн дүн: Excel-ийн тоо шууд; текст «17,000,000.00» (зай, ₮ хамаарахгүй). null = хоосон. */
export function receiptAmount(value: unknown): number | null | 'invalid' {
    if (blank(value)) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? roundMoney(value) : 'invalid';
    if (typeof value !== 'string') return 'invalid';
    const text = value.replace(/[\s ₮]/g, '');
    if (!AMOUNT_TEXT.test(text)) return 'invalid';
    return roundMoney(Number(text.replace(/,/g, '')));
}

function findHeader(grid: ReceiptGrid): { index: number; columns: Partial<Record<ReceiptColumn, number>> } | null {
    const labels = Object.entries(RECEIPT_COLUMNS).map(([key, label]) => [key as ReceiptColumn, label.toLowerCase()] as const);
    for (let index = 0; index < Math.min(grid.rows.length, HEADER_SCAN_ROWS); index++) {
        const columns: Partial<Record<ReceiptColumn, number>> = {};
        grid.rows[index].cells.forEach((cell, col) => {
            const key = headerKey(cell);
            for (const [column, label] of labels) if (key === label && columns[column] === undefined) columns[column] = col;
        });
        if (REQUIRED_COLUMNS.every(column => columns[column] !== undefined)) return { index, columns };
    }
    return null;
}

/**
 * Банкны хуулгыг задлана: «Огноо», «Гүйлгээний утга», «Төгрөгөөр» толгойтой эхний харагдах sheet. Мөрийн алдаа файлыг
 * зогсоохгүй — тэр мөр «Алдаатай» болно. `today` (УБ) — ирээдүйн огноотой орлого бүртгэхгүй.
 */
export function parseReceiptFile(grids: readonly ReceiptGrid[], options: { today: string }): ReceiptParse {
    for (const grid of grids) {
        if (grid.hidden) continue;
        const header = findHeader(grid);
        if (!header) continue;
        const rows: ReceiptRow[] = [];
        const skipped: ReceiptSkipped[] = [];
        for (const { row, cells } of grid.rows.slice(header.index + 1)) {
            const at = (column: ReceiptColumn) => (header.columns[column] === undefined ? undefined : cells[header.columns[column]!]);
            if ((Object.keys(RECEIPT_COLUMNS) as ReceiptColumn[]).every(column => blank(at(column)))) continue;
            const date = toDateStr(at('date'));
            const description = cellText(at('description'));
            const amount = receiptAmount(at('amount'));
            const amountValue = typeof amount === 'number' ? amount : null;
            // Нийт дүнгийн мөр: огноогүй, утга нь хоосон эсвэл «Нийт…» (огнооны баганад «Нийт» бичсэн ч мөн).
            if (!date && (!description || TOTAL_LABEL.test(description) || TOTAL_LABEL.test(cellText(at('date')) ?? ''))) {
                skipped.push({ row, reason: amountValue === null ? 'Огноо, гүйлгээний утгагүй мөр' : 'Нийт дүнгийн мөр', amount: amountValue });
                continue;
            }
            let error: string | null = null;
            if (!date) error = 'Огноо танигдсангүй';
            else if (date > options.today) error = 'Ирээдүйн огноо';
            else if (amountValue === null) error = 'Дүн танигдсангүй';
            else if (amountValue <= 0) error = 'Дүн 0-ээс их байх ёстой (зарлага, буцаалтыг энд оруулахгүй)';
            else if (amountValue > 1e15) error = 'Дүн хэт их';
            rows.push({ row, date, customer: cellText(at('customer')), registration: cellText(at('registration')), description, amount: amountValue, error });
        }
        return { found: true, sheetName: grid.name, rows, skipped };
    }
    return { found: false, sheetName: null, rows: [], skipped: [] };
}

// ---------------------------------------------------------------- Гэрээ тулгах

/** Харагдах байдлаараа ижил кирилл үсэг → латин (дугаарыг кирилл гарнаас бичсэн тохиолдол: «А» ↔ «A»). */
const HOMOGLYPHS: Record<string, string> = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', У: 'Y', Х: 'X' };

/** Тулгах текст: NFKC (бүтэн өргөнтэй ／－), том үсэг, кирилл хувилбар, зураас ба налуу зураасын хувилбарууд нэг тэмдэгт. */
export function normalizeReceiptText(value: string): string {
    return value.normalize('NFKC').toUpperCase()
        .replace(/[АВЕКМНОРСТУХ]/g, char => HOMOGLYPHS[char])
        .replace(/[‐-―−﹘﹣]/g, '-')
        .replace(/[⁄∕\\]/g, '/');
}

interface NumberPattern { id: string; compact: string; regex: RegExp }

/**
 * Гэрээний дугаарыг үсэг/цифрийн хэсгүүдэд хувааж, хооронд нь 0–3 тусгаарлагч (зай, зураас, налуу зураас) зөвшөөрнө:
 * «641-EL-A-25/12» = «641 EL A 25/12» = «641-el-a-25／12». Захын хэсэг өөр цифр/үсэгтэй наалдвал таарахгүй (1641-…, …/123).
 * Цифргүй, нэг хэсэгтэй эсвэл 4-өөс богино дугаар (ж: «123») дүн, огноотой андуурагдах тул текстээр хайхгүй.
 */
function numberPattern(id: string, number: string | null): NumberPattern | null {
    const tokens = normalizeReceiptText(number ?? '').match(/\p{N}+|\p{L}+/gu) ?? [];
    const compact = tokens.join('');
    if (tokens.length < 2 || compact.length < 4 || !/\p{N}/u.test(compact)) return null;
    const edge = (token: string | undefined = '') => (/^\p{N}/u.test(token) ? '\\p{N}' : '\\p{L}');
    const body = tokens.join('[^\\p{L}\\p{N}]{0,3}');
    return { id, compact, regex: new RegExp(`(?<!${edge(tokens[0])})${body}(?!${edge(tokens[tokens.length - 1])})`, 'u') };
}

export interface ReceiptContract {
    id: string;
    contract_number: string | null;
    unit_label: string | null;
    customer_name: string | null;
    customer_registration: string | null;
    contract_status: string | null;
    paid_amount: number | string | null;
}
export const RECEIPT_CONTRACT_FIELDS = 'id,contract_number,unit_label,customer_name,customer_registration,contract_status,paid_amount';

export interface ReceiptMatcher {
    /** Утга доторх гэрээний дугаараар таарсан гэрээ (хэд хэд бол хоёрдмол). */
    byNumber(description: string | null): string[];
    /** Регистрээр таарсан гэрээ (хэвшүүлсэн РД). */
    byRegistration(registration: string | null): string[];
}

export function buildReceiptMatcher(contracts: readonly ReceiptContract[]): ReceiptMatcher {
    const patterns = contracts.map(contract => numberPattern(contract.id, contract.contract_number)).filter((p): p is NumberPattern => !!p);
    const byRegistration = new Map<string, string[]>();
    for (const contract of contracts) {
        const key = buyerRegistrationKey(contract.customer_registration);
        if (key) byRegistration.set(key, [...(byRegistration.get(key) ?? []), contract.id]);
    }
    return {
        byNumber(description) {
            if (!description) return [];
            const text = normalizeReceiptText(description);
            const compact = text.replace(/[^\p{L}\p{N}]/gu, '');
            const hits = patterns.filter(pattern => compact.includes(pattern.compact) && pattern.regex.test(text));
            // Урт дугаар богинохоо агуулж байвал урт нь (641-EL-A-25/12 ⊃ EL-A-25/12).
            const best = hits.filter(hit => !hits.some(other => other.compact.length > hit.compact.length && other.compact.includes(hit.compact)));
            return [...new Set(best.map(hit => hit.id))];
        },
        byRegistration(registration) {
            const key = buyerRegistrationKey(registration);
            return key ? byRegistration.get(key) ?? [] : [];
        },
    };
}

// ---------------------------------------------------------------- Давхардлаас хамгаалах түлхүүр

/**
 * Мөрийн тогтмол `client_request_id` (эзэмшигчийн шийдвэр 5): огноо, дүн (центээр), утга (зай хэвшүүлсэн), регистр
 * (хэвшүүлсэн), гэрээ → sha256 → RFC 9562 v8 UUID. Ижил файлыг дахин оруулахад ижил түлхүүр — RPC давхар бүртгэхгүй.
 */
export function receiptRequestId(input: { date: string; amount: number; description: string | null; registration: string | null; contractId: string }): string {
    const content = [
        'contract-receipt-import/v1', input.date, String(Math.round(input.amount * 100)),
        (input.description ?? '').trim().replace(/\s+/g, ' '),
        buyerRegistrationKey(input.registration) ?? (input.registration ?? '').trim().toUpperCase(),
        input.contractId,
    ].join('\u001f');
    const hex = createHash('sha256').update(content).digest('hex');
    const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ---------------------------------------------------------------- Төлөвлөгөө

/** `mutate_contract_payment` зөвхөн эдгээр төлөвт төлбөр хүлээн авна. */
export const PAYABLE_CONTRACT_STATUSES: ReadonlySet<string> = new Set(['active', 'closed']);

export type ReceiptStatus = 'new' | 'duplicate' | 'unmatched' | 'error';
export type ReceiptMatch = 'number' | 'registration' | 'manual';
export const RECEIPT_STATUS_LABEL: Record<ReceiptStatus, string> = { new: 'Шинэ', duplicate: 'Давхардсан', unmatched: 'Тохироогүй', error: 'Алдаатай' };
export const RECEIPT_MATCH_LABEL: Record<ReceiptMatch, string> = { number: 'дугаараар', registration: 'регистрээр', manual: 'гараар' };

export interface ReceiptSchedule { contract_id: string | null; installment_number: number | null; client_request_id: string | null }
export interface ReceiptPlanRow extends ReceiptRow {
    status: ReceiptStatus;
    match: ReceiptMatch | null;
    contractId: string | null;
    contractLabel: string | null;
    requestId: string | null;
    message: string | null;
}
export interface ReceiptPost {
    row: number;
    requestId: string;
    contractId: string;
    date: string;
    amount: number;
    description: string | null;
    installmentNumber: number;
}
export interface ReceiptContractOption { id: string; label: string }
export interface ReceiptPlan {
    rows: ReceiptPlanRow[];
    /** «Шинэ» мөрүүд — батлахад бүртгэгдэнэ (хэрэглэгч алгасаагүй бол). */
    posts: ReceiptPost[];
    counts: Record<ReceiptStatus, number>;
    newAmount: number;
    /** Hash-ийн эх: мөр ↔ түлхүүр (бүртгэгдсэн эсэхээс үл хамаарна — хариу алдагдсан давталт ижил hash өгнө). */
    canonical: string;
    /** Гараар сонгох гэрээ: төлбөр хүлээн авах (идэвхтэй/хаагдсан, төлсөн дүн мэдэгдэж буй). */
    contracts: ReceiptContractOption[];
}

export const receiptContractLabel = (contract: Pick<ReceiptContract, 'contract_number' | 'unit_label' | 'customer_name'>) =>
    `${contract.contract_number || contract.unit_label || '—'}${contract.customer_name ? ` · ${contract.customer_name}` : ''}`;

/** Гэрээнд орлого бүртгэх боломжгүй шалтгаан (PaymentService / RPC-ийн дүрэм); null = болно. */
function unpayableReason(contract: ReceiptContract): string | null {
    if (!PAYABLE_CONTRACT_STATUSES.has(contract.contract_status ?? '')) {
        return `Гэрээ «${contractStatusLabel(contract.contract_status)}» — орлого зөвхөн идэвхтэй, хаагдсан гэрээнд бүртгэнэ`;
    }
    if (contract.paid_amount === null || contract.paid_amount === undefined) {
        return 'Гэрээний өмнө төлсөн дүн тодорхойгүй (ERP хөтөлдөг) — төлсөн дүнтэй экспорт орох хүртэл орлого бүртгэхгүй';
    }
    return null;
}

export function planReceiptImport(input: {
    rows: readonly ReceiptRow[];
    contracts: readonly ReceiptContract[];
    schedules: readonly ReceiptSchedule[];
    /** Мөрийн дугаар → гараар сонгосон гэрээ (зөвхөн «Тохироогүй» мөрөнд хэрэглэгдэнэ). */
    assignments?: ReadonlyMap<number, string>;
}): ReceiptPlan {
    const matcher = buildReceiptMatcher(input.contracts);
    const byId = new Map(input.contracts.map(contract => [contract.id, contract]));
    const recorded = new Set(input.schedules.map(schedule => schedule.client_request_id).filter((id): id is string => !!id));
    const nextInstallment = new Map<string, number>();
    for (const schedule of input.schedules) {
        if (!schedule.contract_id) continue;
        nextInstallment.set(schedule.contract_id, Math.max(nextInstallment.get(schedule.contract_id) ?? 1, (Number(schedule.installment_number) || 0) + 1));
    }
    const seen = new Set<string>();
    const rows: ReceiptPlanRow[] = [];
    const posts: ReceiptPost[] = [];

    for (const row of input.rows) {
        const plan: ReceiptPlanRow = { ...row, status: 'error', match: null, contractId: null, contractLabel: null, requestId: null, message: row.error };
        rows.push(plan);
        if (row.error) continue;
        const byNumber = matcher.byNumber(row.description);
        let contractId: string | null = null;
        if (byNumber.length === 1) {
            contractId = byNumber[0];
            plan.match = 'number';
        } else if (byNumber.length > 1) {
            plan.message = `Утгад ${byNumber.length} гэрээний дугаар таарсан — гараар сонгоно уу`;
        } else {
            const byRegistration = matcher.byRegistration(row.registration);
            if (byRegistration.length === 1) {
                contractId = byRegistration[0];
                plan.match = 'registration';
            } else {
                plan.message = byRegistration.length > 1
                    ? `Регистрээр ${byRegistration.length} гэрээ таарсан — гараар сонгоно уу`
                    : 'Дугаар, регистрээр гэрээ олдсонгүй';
            }
        }
        if (!contractId) {
            const manual = input.assignments?.get(row.row);
            if (!manual) { plan.status = 'unmatched'; continue; }
            if (!byId.has(manual)) { plan.message = 'Сонгосон гэрээ олдсонгүй'; continue; }
            contractId = manual;
            plan.match = 'manual';
        }
        const contract = byId.get(contractId)!;
        plan.contractId = contractId;
        plan.contractLabel = receiptContractLabel(contract);
        const reason = unpayableReason(contract);
        if (reason) { plan.message = reason; continue; }
        const requestId = receiptRequestId({ date: row.date!, amount: row.amount!, description: row.description, registration: row.registration, contractId });
        plan.requestId = requestId;
        if (recorded.has(requestId)) {
            plan.status = 'duplicate';
            plan.message = 'Өмнө бүртгэгдсэн';
        } else if (seen.has(requestId)) {
            // Огноо, дүн, утга, регистр, гэрээ бүгд ижил мөр — эзэмшигчийн дүрмээр нэг орлого (тусдаа төлбөр бол гэрээний хуудаснаас).
            plan.status = 'duplicate';
            plan.message = 'Файлд ижил мөр давтагдсан';
        } else {
            const installmentNumber = nextInstallment.get(contractId) ?? 1;
            if (installmentNumber > 1000) { plan.message = 'Гэрээний төлөлтийн дугаар 1000-аас хэтэрсэн'; plan.requestId = null; continue; }
            nextInstallment.set(contractId, installmentNumber + 1);
            plan.status = 'new';
            plan.message = null;
            posts.push({ row: row.row, requestId, contractId, date: row.date!, amount: row.amount!, description: row.description, installmentNumber });
        }
        seen.add(requestId);
    }

    const counts: Record<ReceiptStatus, number> = { new: 0, duplicate: 0, unmatched: 0, error: 0 };
    for (const row of rows) counts[row.status] += 1;
    // Хуудас гэрээг шошгоор нь сонгоно — ижил шошготой бол ID-гийн эхээр ялгана (буруу гэрээ сонгогдохгүй).
    const options = input.contracts.filter(contract => !unpayableReason(contract)).map(contract => ({ id: contract.id, label: receiptContractLabel(contract) }));
    const labelCount = new Map<string, number>();
    for (const option of options) labelCount.set(option.label, (labelCount.get(option.label) ?? 0) + 1);
    return {
        rows,
        posts,
        counts,
        newAmount: roundMoney(posts.reduce((total, post) => total + post.amount, 0)) ?? 0,
        canonical: canonicalJson(rows.filter(row => row.requestId).map(row => [row.row, row.requestId])),
        contracts: options.map(option => (labelCount.get(option.label)! > 1 ? { ...option, label: `${option.label} · ${option.id.slice(0, 8)}` } : option))
            .sort((a, b) => a.label.localeCompare(b.label)),
    };
}
