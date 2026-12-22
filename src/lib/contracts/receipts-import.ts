/**
 * «Орлого импорт» — ERP-ийн «Касс, харилцахын тайлан»-г (.xlsx / .csv; «Огноо», «Харилцагч», «Харилцагчийн регистр»,
 * «Гүйлгээний утга», «Төгрөгөөр») задлах, хугацааг тогтоох, мөр бүрийг гэрээтэй тулгах цэвэр дүрэм. Сервер
 * (`ContractReceiptImportService`) урьдчилан харах ба батлахад нэг дүрмээр; клиентэд аюулгүй.
 *
 * Эзэмшигчийн шийдвэр 2026-12-15 (2026-12-08-ны «орлогыг гэрээний төлбөр болгон бүртгэх»-ийг орлоно): файл нь мөнгөн
 * урсгалын эх (`lib/finance/cash-report.ts`) — гэрээний төлсөн дүн, санхүүгийн дэвтэрт юу ч бичихгүй. Тулгалт нь зөвхөн
 * блок, менежерийг тодорхойлно; тохироогүй мөр ч мөнгөн урсгалд орно (блок тодорхойгүй).
 *
 * Хугацаа: файлын нэр («2026.12.01-2026.12.14_1.xlsx») эсвэл толгойн дээрх гарчгийн мөр; аль нь ч байхгүй бол мөрийн
 * хамгийн эрт ба хожуу огноо (хэрэглэгч заавал шалгана). Мөрийн огнооноос тогтоож болохгүй үндэс: сүүлийн мөр 12.11 ч файл
 * 12.14 хүртэлх орлогыг хамардаг.
 *
 * Нарийвчлал (файлыг бүхэлд нь хүлээж авахгүй): алдаатай мөр (огноо, дүн танигдаагүй, ирээдүйн огноо, ≤ 0 дүн), хугацаанаас
 * гадуурх мөр, файлын «нийт» мөрийн дүн уншсан мөрийн нийлбэртэй таарахгүй байх, кассын тайлантай хоёр ба түүнээс олон хуудас.
 *
 * Нэгтгэсэн файл (хэд хэдэн тайланг нэг хуудсанд хуулсан): хэсэг бүрийн давтагдсан толгой, гарчгийн мөрийг алгасаж, гарчгийн
 * хугацаануудыг завсаргүй бол нэгтгэнэ (`chainPeriods`); хэсэг бүрийн «нийт» мөрийн нийлбэр мөрийн нийлбэртэй тэнцвэл хүлээж
 * авна. Файл дотор яг ижил (огноо, харилцагч, регистр, утга, дүн) мөр давхар хуулсан байж болох тул шалгах мөр болно —
 * жинхэнэ хоёр тусдаа төлбөрөөс ялгах багана файлд алга тул хэзээ ч өөрөө хасахгүй.
 *
 * Тулгалтын дараалал:
 *  1. «Гүйлгээний утга» доторх гэрээний дугаар (641-EL-A-25/12 = 641 el a 25／12; урт дугаар богинохоо агуулбал урт нь).
 *     Нэг дугаар нэг захиалагчийн хэд хэдэн байранд (зогсоол + агуулах) байвал дугаараас гадуурх тоотоор нарийсгаж шалгуулна,
 *     тоот алга бол хэрэглэгч сонгоно;
 *  2. регистр — «Харилцагчийн регистр» багана эсвэл утган дахь РД (ДЮ83082410); хэд хэд бол утган дахь тоотоор нарийсгана;
 *  3. өмнөх файлд ижил РД-тэй мөрийг хэрэглэгч (эсвэл систем) холбосон ганц гэрээ;
 *  4. утган дахь тоот (1–4 оронтой, 0-ээр эхлээгүй) + «Харилцагч»-ийн нэр гэрээний нэртэй таарвал;
 *  5. эс бөгөөс «Тохироогүй» — хэрэглэгч гэрээ сонгоно эсвэл «Гэрээгүй» үлдээнэ.
 * Хэд хэд таарвал амьд гэрээг (цуцлаагүй) сонгоно; тэгсэн ч олон бол хэзээ ч таахгүй.
 */
import { toDateStr } from '@/lib/admin/import/mappers';
import { roundMoney } from '@/lib/erp/product-contracts';
import { buyerRegistrationKey } from '@/lib/customers/buyers';
import { contractRefLabel, contractUnitNumber } from '@/lib/contracts/list-format';
import { canonicalJson } from '@/lib/contracts/list-import';
import { shiftDay, type CashMatch, type CashRange, type CashReportRow } from '@/lib/finance/cash-report';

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
/** Толгойн мөрийг эхний 30 мөрөөс хайна (дээр нь тайлангийн нэр, хугацааны гарчиг байдаг). */
const HEADER_SCAN_ROWS = 30;
const TOTAL_LABEL = /^(нийт|бүгд|дүн|total)/i;
/** «17,000,000.00», «17000000», «17 000 000.5». «17000000,00» (таслал = бутархай?) хоёрдмол тул танихгүй. */
const AMOUNT_TEXT = /^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
/** Нэг файлын мөрийн дээд хязгаар (сарын бүх орлого багтана). */
export const RECEIPT_MAX_ROWS = 5000;
/** Хугацааны дээд урт (өдөр) — DB-ийн шалгалттай ижил. */
export const CASH_PERIOD_MAX_DAYS = 366;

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
export interface ReceiptParse {
    found: boolean;
    sheetName: string | null;
    /** Кассын тайлангийн толгойтой бусад харагдах хуудас — байвал файлыг хүлээж авахгүй (нэгийг л уншвал мөнгөн урсгал дутна). */
    otherSheets: string[];
    rows: ReceiptRow[];
    skipped: ReceiptSkipped[];
    /** Толгойн дээрх гарчигт бичсэн хугацаа («2026.12.01 - 2026.12.14»). */
    titlePeriod: CashRange | null;
    /** Бүх гарчгийн хугацаа (толгойн дээрх ба нэгтгэсэн файлын хэсгүүдийн), давхардалгүй, олдсон дарааллаар. */
    titlePeriods: CashRange[];
    /** Файлын «нийт» мөрийн дүн (сүүлийнх) — уншсан мөрийн нийлбэртэй тулгана. */
    fileTotal: number | null;
    /** Бүх «нийт» мөрийн дүн (нэгтгэсэн файлд хэсэг бүрийнх). */
    fileTotals: number[];
}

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
    const text = value.replace(/[\s ₮]/g, '');
    if (!AMOUNT_TEXT.test(text)) return 'invalid';
    return roundMoney(Number(text.replace(/,/g, '')));
}

const isCalendarDate = (value: string) => {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

/**
 * Текст дэх хугацаа: «2026.12.01-2026.12.14», «2026-12-01 — 2026-12-14», «2026/12/01_2026/12/14». Хоёр жинхэнэ огноо,
 * эхлэх ≤ дуусах байвал л; эс бөгөөс null (таахгүй).
 */
export function periodFromText(value: string | null | undefined): CashRange | null {
    const match = (value ?? '').match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\s*(?:[-–—_~]|to|хүртэл)?\s*(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/i);
    if (!match) return null;
    const day = (y: string, m: string, d: string) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    const from = day(match[1], match[2], match[3]);
    const to = day(match[4], match[5], match[6]);
    return isCalendarDate(from) && isCalendarDate(to) && from <= to ? { from, to } : null;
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
 * Нэгтгэсэн файлын гарчгуудын хугацаа: завсаргүй (давхцсан эсвэл дараалсан) бол нэг хугацаа; завсартай бол null ба
 * эхний завсар — тэр өдрүүдийн орлого файлд байхгүй тул хамарсан гэж тооцохгүй.
 */
export function chainPeriods(periods: readonly CashRange[]): { period: CashRange | null; gap: CashRange | null } {
    if (!periods.length) return { period: null, gap: null };
    const sorted = [...periods].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
    const period = { ...sorted[0] };
    for (const next of sorted.slice(1)) {
        if (next.from > shiftDay(period.to, 1)) return { period: null, gap: { from: shiftDay(period.to, 1), to: shiftDay(next.from, -1) } };
        if (next.to > period.to) period.to = next.to;
    }
    return { period, gap: null };
}

/** Энэ sheet «Касс, харилцахын тайлан» мөн эсэх (ERP импорт, HUB импортын хуудас танихад). */
export function isCashReportGrid(grid: ReceiptGrid): boolean {
    return findHeader(grid) !== null;
}

/** `readWorkbookSheets`-ийн sheet (толгой = эхний мөр) — толгойн дээр гарчигтай файлыг ч таньна. */
export function isCashReportSheet(sheet: { name: string; columns: readonly string[]; rows: ReadonlyArray<Record<string, unknown>> }): boolean {
    const rows = [{ row: 1, cells: [...sheet.columns] as unknown[] }, ...sheet.rows.slice(0, HEADER_SCAN_ROWS)
        .map((values, index) => ({ row: index + 2, cells: sheet.columns.map(column => values[column]) }))];
    return isCashReportGrid({ name: sheet.name, rows });
}

/** ERP / HUB импортын хуудсанд кассын тайлан оруулбал. */
export const CASH_REPORT_REDIRECT = 'Энэ бол «Касс, харилцахын тайлан» — мөнгөн урсгалын файл. «Гэрээ» → «Орлого импорт»-оор оруулна уу';

/**
 * Кассын тайланг задлана: «Огноо», «Гүйлгээний утга», «Төгрөгөөр» толгойтой эхний харагдах sheet (ийм өөр хуудас байвал
 * `otherSheets` — сервер файлыг хүлээж авахгүй). Мөрийн алдааг мөрөнд тэмдэглэнэ (урьдчилан харахад харуулж, батлахыг хориглоно). `today` (УБ) — ирээдүйн огноотой орлого хүлээж авахгүй.
 */
export function parseReceiptFile(grids: readonly ReceiptGrid[], options: { today: string }): ReceiptParse {
    const reports = grids.filter(grid => !grid.hidden).map(grid => ({ grid, header: findHeader(grid) }))
        .filter((item): item is { grid: ReceiptGrid; header: NonNullable<ReturnType<typeof findHeader>> } => item.header !== null);
    if (!reports.length) {
        return { found: false, sheetName: null, otherSheets: [], rows: [], skipped: [], titlePeriod: null, titlePeriods: [], fileTotal: null, fileTotals: [] };
    }
    const [{ grid, header }] = reports;
    const rows: ReceiptRow[] = [];
    const skipped: ReceiptSkipped[] = [];
    const titlePeriods: CashRange[] = [];
    const addTitle = (cells: readonly unknown[]) => {
        for (const cell of cells) {
            const period = periodFromText(typeof cell === 'string' ? cell : null);
            if (period && !titlePeriods.some(item => item.from === period.from && item.to === period.to)) titlePeriods.push(period);
            if (period) return period;
        }
        return null;
    };
    let titlePeriod: CashRange | null = null;
    for (const { cells } of grid.rows.slice(0, header.index)) titlePeriod ??= addTitle(cells);
    const fileTotals: number[] = [];
    for (const { row, cells } of grid.rows.slice(header.index + 1)) {
        const at = (column: ReceiptColumn) => (header.columns[column] === undefined ? undefined : cells[header.columns[column]!]);
        if ((Object.keys(RECEIPT_COLUMNS) as ReceiptColumn[]).every(column => blank(at(column)))) continue;
        // Нэгтгэсэн файлын дараагийн хэсгийн толгой.
        if (REQUIRED_COLUMNS.every(column => headerKey(at(column)) === RECEIPT_COLUMNS[column].toLowerCase())) {
            skipped.push({ row, reason: 'Давтагдсан толгой мөр (нэгтгэсэн файл)', amount: null });
            continue;
        }
        const date = toDateStr(at('date'));
        const description = cellText(at('description'));
        const amount = receiptAmount(at('amount'));
        const amountValue = typeof amount === 'number' ? amount : null;
        // Огноогүй, дүнгийн нүд хоосон — гарчиг, тайлбар (мөнгө алдагдахгүй); хугацаа бичсэн бол хэсгийн гарчиг.
        if (!date && blank(at('amount'))) {
            const period = addTitle(cells);
            skipped.push({ row, reason: period ? `Гарчгийн мөр (${period.from} – ${period.to})` : 'Гарчиг, тайлбарын мөр (огноо, дүнгүй)', amount: null });
            continue;
        }
        // Нийт дүнгийн мөр: огноогүй, утга нь хоосон эсвэл «Нийт…» (огнооны баганад «Нийт» бичсэн ч мөн).
        if (!date && (!description || TOTAL_LABEL.test(description) || TOTAL_LABEL.test(cellText(at('date')) ?? ''))) {
            skipped.push({ row, reason: amountValue === null ? 'Огноо, гүйлгээний утгагүй мөр' : 'Нийт дүнгийн мөр', amount: amountValue });
            if (amountValue !== null) fileTotals.push(amountValue);
            continue;
        }
        let error: string | null = null;
        if (!date) error = 'Огноо танигдсангүй';
        else if (date > options.today) error = 'Ирээдүйн огноо';
        else if (amountValue === null) error = 'Дүн танигдсангүй';
        else if (amountValue <= 0) error = 'Дүн 0-ээс их байх ёстой (зарлага, буцаалт кассын орлогын тайланд орохгүй)';
        else if (amountValue > 1e15) error = 'Дүн хэт их';
        rows.push({ row, date, customer: cellText(at('customer')), registration: cellText(at('registration')), description, amount: amountValue, error });
    }
    return {
        found: true, sheetName: grid.name, otherSheets: reports.slice(1).map(item => item.grid.name), rows, skipped,
        titlePeriod, titlePeriods, fileTotal: fileTotals.at(-1) ?? null, fileTotals,
    };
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

/** Монгол РД: 2 кирилл үсэг + 8 цифр (жижиг үсгээр бичсэн ч). Утганд байвал регистр гэж уншина. */
const REGISTRATION_IN_TEXT = /(?<![\p{L}\p{N}])[А-ЯЁӨҮа-яёөү]{2}\d{8}(?![\p{L}\p{N}])/gu;
/** Утган дахь тоот: тусдаа 1–4 оронтой, 0-ээр эхлээгүй тоо (РД-ийн цифр, «040000» салбарын код, дүн биш). */
const UNIT_IN_TEXT = /(?<![\p{L}\p{N}])[1-9]\d{0,3}(?![\p{L}\p{N}])/gu;

export function registrationsInText(value: string | null): string[] {
    return [...new Set((value ?? '').match(REGISTRATION_IN_TEXT)?.map(token => buyerRegistrationKey(token)).filter((key): key is string => !!key) ?? [])];
}
export function unitTokensInText(value: string | null): string[] {
    return [...new Set((value ?? '').normalize('NFKC').match(UNIT_IN_TEXT) ?? [])];
}

/** Нэрийн үгс (жижиг үсэг, 3+ тэмдэгт) — «Харилцагч» ↔ гэрээний нэр, овог. */
const nameTokens = (...values: Array<string | null | undefined>) => new Set(values
    .flatMap(value => (value ?? '').toLocaleLowerCase('mn').split(/[^\p{L}]+/u))
    .filter(token => token.length >= 3));

export interface ReceiptContract {
    id: string;
    contract_number: string | null;
    unit_label: string | null;
    unit_number?: string | null;
    legacy_unit_number?: string | null;
    block_name?: string | null;
    product_type?: string | null;
    customer_name: string | null;
    customer_first_name?: string | null;
    customer_last_name?: string | null;
    customer_registration: string | null;
    contract_status: string | null;
}
export const RECEIPT_CONTRACT_FIELDS = 'id,contract_number,unit_label,unit_number,legacy_unit_number,block_name,product_type,customer_name,customer_first_name,customer_last_name,customer_registration,contract_status';

export interface ReceiptMatcher {
    /** Утга доторх гэрээний дугаараар таарсан гэрээ (хэд хэд бол хоёрдмол). */
    byNumber(description: string | null): string[];
    /** Регистрээр таарсан гэрээ (хэвшүүлсэн РД). */
    byRegistration(registration: string | null): string[];
    /** «Тоот»-оор (`contractUnitNumber`) таарсан гэрээ. */
    byUnit(unit: string): string[];
    /** Утган дахь тоотууд, гэрээний дугаарынхаа цифрийг оролцуулахгүй («EL-P-26/42»-ын 42 нь тоот биш). */
    unitsBesideNumber(description: string | null, contractId: string): string[];
}

export function buildReceiptMatcher(contracts: readonly ReceiptContract[]): ReceiptMatcher {
    const patterns = contracts.map(contract => numberPattern(contract.id, contract.contract_number)).filter((p): p is NumberPattern => !!p);
    const byRegistration = new Map<string, string[]>();
    const byUnit = new Map<string, string[]>();
    for (const contract of contracts) {
        const key = buyerRegistrationKey(contract.customer_registration);
        if (key) byRegistration.set(key, [...(byRegistration.get(key) ?? []), contract.id]);
        const unit = contractUnitNumber({
            legacy_unit_number: contract.legacy_unit_number ?? null, unit_number: contract.unit_number ?? null,
            unit_label: contract.unit_label, block_name: contract.block_name ?? null,
        })?.replace(/^0+(?=\d)/, '');
        if (unit) byUnit.set(unit, [...(byUnit.get(unit) ?? []), contract.id]);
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
        byUnit(unit) {
            return byUnit.get(unit) ?? [];
        },
        unitsBesideNumber(description, contractId) {
            const pattern = patterns.find(item => item.id === contractId);
            const text = normalizeReceiptText(description ?? '');
            return unitTokensInText(pattern ? text.replace(new RegExp(pattern.regex.source, 'gu'), ' ') : text);
        },
    };
}

// ---------------------------------------------------------------- Төлөвлөгөө

export type ReceiptStatus = 'matched' | 'unmatched' | 'error';
export const RECEIPT_STATUS_LABEL: Record<ReceiptStatus, string> = { matched: 'Холбосон', unmatched: 'Тохироогүй', error: 'Алдаатай' };

export interface ReceiptContractOption { id: string; label: string }
export interface ReceiptPlanRow extends ReceiptRow {
    status: ReceiptStatus;
    match: CashMatch | null;
    contractId: string | null;
    contractLabel: string | null;
    /** Тохироогүй мөрийн боломжит гэрээнүүд (хэрэглэгч сонгоход тус). */
    candidates: ReceiptContractOption[];
    /** Алдаа эсвэл тохироогүй шалтгаан. */
    message: string | null;
    /** Холбосон ч анхаарах зүйл (ж: цуцлагдсан гэрээ). */
    warning: string | null;
    /** Хэрэглэгч «Гэрээгүй» гэж сонгосон. */
    noContract: boolean;
    /** Файлын өмнөх мөртэй яг ижил (огноо, харилцагч, регистр, утга, дүн) — тэр мөрийн дугаар; шалгах мөр. */
    duplicateOf: number | null;
}
/** Мөр → гараар сонгосон гэрээ; null = «Гэрээгүй» (автомат тулгалтыг ч дарна). */
export type ReceiptAssignments = ReadonlyMap<number, string | null>;

export interface ReceiptPlanIssue { code: 'row_errors' | 'outside_period' | 'total_mismatch' | 'no_rows' | 'too_many_rows'; message: string }
export interface ReceiptPlan {
    period: CashRange;
    rows: ReceiptPlanRow[];
    counts: Record<ReceiptStatus, number>;
    /** Холболтыг хэрэглэгч заавал шалгах мөр: тоот/нэрээр, өмнөх файлаар тулгасан, тохироогүй эсвэл файлд давхардсан. */
    review: number;
    /** Файлын өөр мөртэй яг ижил мөрийн тоо (`duplicateOf`). */
    duplicates: number;
    total: number;
    matchedTotal: number;
    unmatchedTotal: number;
    /** Батлахыг хориглох асуудлууд (байвал юу ч хадгалахгүй). */
    issues: ReceiptPlanIssue[];
    /** Гараар сонгох гэрээ (шошго ижил бол ID-ийн эхээр ялгана). */
    contracts: ReceiptContractOption[];
    /** Хадгалах мөрүүд (алдаагүй бол). */
    stored: CashReportRow[];
    /** Hash-ийн эх: хугацаа + хадгалах мөрүүд (урьдчилан харсантай ижил эсэхийг батлахад шалгана). */
    canonical: string;
}

/** Төрөлтэй байраар: нэг дугаартай зогсоол Б1-15, агуулах Б1-15 шошгоороо ялгарна. */
export const receiptContractLabel = (contract: Pick<ReceiptContract, 'contract_number' | 'unit_label' | 'customer_name' | 'product_type'>) =>
    [contractRefLabel({ contract_number: contract.contract_number, unit_label: contract.unit_label, product_type: contract.product_type }), contract.customer_name]
        .filter(Boolean).join(' · ') || '—';

const isLive = (contract: ReceiptContract) => contract.contract_status !== 'cancelled';
const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export function planReceiptImport(input: {
    rows: readonly ReceiptRow[];
    period: CashRange;
    contracts: readonly ReceiptContract[];
    /** Өмнөх (устгаагүй) файлуудын холбосон мөрүүд: РД → гэрээ (3-р алхам). */
    remembered?: ReadonlyArray<Pick<CashReportRow, 'registration' | 'contractId'>>;
    assignments?: ReceiptAssignments;
    /** Файлын «нийт» мөрийн дүн (`parseReceiptFile`). */
    fileTotal?: number | null;
    /** Бүх «нийт» мөрийн дүн — нэгтгэсэн файлд хэсгүүдийн нийтийн нийлбэр ч тэнцэж болно. */
    fileTotals?: readonly number[];
}): ReceiptPlan {
    const matcher = buildReceiptMatcher(input.contracts);
    const byId = new Map(input.contracts.map(contract => [contract.id, contract]));
    const option = (id: string): ReceiptContractOption => ({ id, label: receiptContractLabel(byId.get(id)!) });
    /** Олон таарвал амьдыг (цуцлаагүй) нь; тэгсэн ч олон бол хэвээр (хоёрдмол). */
    const preferLive = (ids: string[]) => {
        const unique = [...new Set(ids)].filter(id => byId.has(id));
        const live = unique.filter(id => isLive(byId.get(id)!));
        return unique.length > 1 && live.length >= 1 ? live : unique;
    };
    const remembered = new Map<string, Set<string>>();
    for (const row of input.remembered ?? []) {
        const key = buyerRegistrationKey(row.registration);
        if (!key || !row.contractId || !byId.has(row.contractId)) continue;
        remembered.set(key, (remembered.get(key) ?? new Set()).add(row.contractId));
    }

    const rows: ReceiptPlanRow[] = [];
    for (const row of input.rows) {
        const plan: ReceiptPlanRow = {
            ...row, status: 'error', match: null, contractId: null, contractLabel: null, candidates: [], message: row.error, warning: null, noContract: false,
            duplicateOf: null,
        };
        rows.push(plan);
        if (row.error) continue;
        if (row.date! < input.period.from || row.date! > input.period.to) {
            plan.message = `Огноо хугацаанаас (${input.period.from} – ${input.period.to}) гадуур`;
            continue;
        }
        plan.status = 'unmatched';
        plan.message = null;

        const registrations = [...new Set([buyerRegistrationKey(row.registration), ...registrationsInText(row.description)].filter((key): key is string => !!key))];
        const units = unitTokensInText(row.description);
        const narrowByUnit = (ids: string[]) => {
            if (ids.length <= 1 || !units.length) return ids;
            const unitIds = new Set(units.flatMap(unit => matcher.byUnit(unit)));
            const narrowed = ids.filter(id => unitIds.has(id));
            return narrowed.length ? narrowed : ids;
        };
        let contractId: string | null = null;
        let match: CashMatch | null = null;
        let numberNote: string | null = null;
        let candidates: string[] = [];

        const byNumber = preferLive(matcher.byNumber(row.description));
        const numbers = new Set(byNumber.map(id => byId.get(id)!.contract_number?.trim()));
        if (byNumber.length === 1) { contractId = byNumber[0]; match = 'number'; }
        else if (byNumber.length > 1 && numbers.size === 1) {
            // Нэг гэрээ, хэд хэдэн байр: тоотоор нэг болсон ч тоо нь өдөр, сар байж болох тул «тоотоор» гэж шалгуулна.
            const [number] = numbers;
            const unitIds = new Set(matcher.unitsBesideNumber(row.description, byNumber[0]).flatMap(unit => matcher.byUnit(unit)));
            const narrowed = byNumber.filter(id => unitIds.has(id));
            if (narrowed.length === 1) { contractId = narrowed[0]; match = 'unit'; numberNote = `«${number}» дугаартай ${byNumber.length} байраас тоотоор сонгосон — шалгана уу`; }
            else { candidates = byNumber; plan.message = `«${number}» дугаартай ${byNumber.length} байр байна — аль байрных болохыг сонгоно уу`; }
        } else if (byNumber.length > 1) { candidates = byNumber; plan.message = `Утгад ${numbers.size} гэрээний дугаар таарсан`; }
        if (!contractId && !candidates.length) {
            const byRegistration = narrowByUnit(preferLive(registrations.flatMap(key => matcher.byRegistration(key))));
            if (byRegistration.length === 1) { contractId = byRegistration[0]; match = 'registration'; }
            else if (byRegistration.length > 1) { candidates = byRegistration; plan.message = `Регистрээр ${byRegistration.length} гэрээ таарсан`; }
        }
        if (!contractId && !candidates.length) {
            const before = narrowByUnit(preferLive(registrations.flatMap(key => [...(remembered.get(key) ?? [])])));
            if (before.length === 1) { contractId = before[0]; match = 'remembered'; }
            else if (before.length > 1) { candidates = before; plan.message = `Өмнөх файлуудад энэ регистр ${before.length} гэрээнд холбогдсон`; }
        }
        if (!contractId && !candidates.length && units.length) {
            const byUnit = preferLive(units.flatMap(unit => matcher.byUnit(unit)));
            const customer = nameTokens(row.customer);
            const named = byUnit.filter(id => {
                const contract = byId.get(id)!;
                const names = nameTokens(contract.customer_first_name, contract.customer_last_name, contract.customer_name);
                return [...customer].some(token => names.has(token));
            });
            if (named.length === 1) { contractId = named[0]; match = 'unit'; }
            else if (byUnit.length) {
                candidates = named.length > 1 ? named : byUnit;
                plan.message = named.length > 1
                    ? `Тоот ${units.join(', ')}, нэрээр ${named.length} гэрээ таарсан`
                    : `Тоот ${units.join(', ')}-тэй гэрээ байгаа ч харилцагчийн нэр таарсангүй — шалгаж сонгоно уу`;
            }
        }

        if (input.assignments?.has(row.row)) {
            const manual = input.assignments.get(row.row) ?? null;
            if (manual === null) {
                contractId = null; match = null; plan.noContract = true;
                plan.message = 'Гэрээгүй гэж сонгосон — нийт мөнгөн урсгалд орно, блок тодорхойгүй';
            } else if (byId.has(manual)) {
                contractId = manual; match = 'manual';
            } else {
                plan.message = 'Сонгосон гэрээ энэ төсөлд олдсонгүй';
            }
        }
        if (contractId) {
            const contract = byId.get(contractId)!;
            plan.status = 'matched';
            plan.match = match;
            plan.contractId = contractId;
            plan.contractLabel = receiptContractLabel(contract);
            plan.message = null;
            plan.warning = [!isLive(contract) ? 'Цуцлагдсан гэрээ' : null, match === 'unit' ? numberNote : null].filter(Boolean).join(' · ') || null;
        } else {
            plan.candidates = candidates.slice(0, 8).map(option);
            plan.message ??= registrations.length || units.length ? 'Дугаар, регистр, тоотоор гэрээ олдсонгүй' : 'Утгад гэрээний дугаар, регистр, тоот алга';
        }
    }

    // Файл доторх яг ижил мөр: нэгтгэхдээ давхар хуулсан эсвэл жинхэнэ хоёр төлбөр — ялгах багана алга тул хэрэглэгч шалгана.
    const seen = new Map<string, number>();
    for (const plan of rows) {
        if (plan.status === 'error') continue;
        const key = JSON.stringify([plan.date, plan.amount, buyerRegistrationKey(plan.registration),
            ...[plan.customer, plan.description].map(value => normalizeReceiptText(value ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim())]);
        const first = seen.get(key);
        if (first === undefined) { seen.set(key, plan.row); continue; }
        plan.duplicateOf = first;
        plan.warning = [plan.warning, `${first}-р мөртэй яг ижил — давхар хуулсан бол файлаас хасна уу`].filter(Boolean).join(' · ');
    }

    const counts: Record<ReceiptStatus, number> = { matched: 0, unmatched: 0, error: 0 };
    for (const row of rows) counts[row.status] += 1;
    const sumCents = (list: ReceiptPlanRow[]) => list.reduce((sum, row) => sum + Math.round((row.amount ?? 0) * 100), 0) / 100;
    const valid = rows.filter(row => row.status !== 'error');
    const total = sumCents(valid);
    const issues: ReceiptPlanIssue[] = [];
    if (!input.rows.length) issues.push({ code: 'no_rows', message: 'Файлд орлогын мөр алга' });
    if (input.rows.length > RECEIPT_MAX_ROWS) issues.push({ code: 'too_many_rows', message: `Нэг файл ${RECEIPT_MAX_ROWS} мөрөөс ихгүй байна` });
    const rowErrors = rows.filter(row => row.error).length;
    const outside = rows.filter(row => !row.error && row.status === 'error').length;
    if (rowErrors) issues.push({ code: 'row_errors', message: `${rowErrors} мөр алдаатай — ERP-д засаад дахин экспортлоно уу (алдаатай мөрийг алгасаж мөнгөн урсгал дутуу гаргахгүй)` });
    if (outside) issues.push({ code: 'outside_period', message: `${outside} мөрийн огноо хугацаанаас гадуур — хугацааг засна уу` });
    const rowSum = sumCents(rows);
    const totals = input.fileTotals ?? [];
    const totalsSum = totals.reduce((sum, value) => sum + Math.round(value * 100), 0) / 100;
    const totalMatches = (input.fileTotal !== null && input.fileTotal !== undefined && Math.abs(input.fileTotal - rowSum) < 0.005)
        || (totals.length > 1 && Math.abs(totalsSum - rowSum) < 0.005);
    if (input.fileTotal !== null && input.fileTotal !== undefined && !rowErrors && !totalMatches) {
        issues.push({ code: 'total_mismatch', message: `Файлын нийт дүн ${money(input.fileTotal)}₮ уншсан мөрийн нийлбэр ${money(sumCents(rows))}₮-тэй таарахгүй байна` });
    }
    const stored: CashReportRow[] = valid.map(row => ({
        row: row.row, date: row.date!, customer: row.customer, registration: row.registration, description: row.description,
        amount: row.amount!, contractId: row.contractId, match: row.match,
    }));
    // Хуудас гэрээг шошгоор нь сонгоно — ижил шошготой бол ID-гийн эхээр ялгана (буруу гэрээ сонгогдохгүй).
    const options = input.contracts.map(contract => ({ id: contract.id, label: `${receiptContractLabel(contract)}${isLive(contract) ? '' : ' (цуцлагдсан)'}` }));
    const labelCount = new Map<string, number>();
    for (const item of options) labelCount.set(item.label, (labelCount.get(item.label) ?? 0) + 1);
    return {
        period: input.period,
        rows,
        counts,
        review: rows.filter(row => row.status === 'unmatched' || row.match === 'unit' || row.match === 'remembered' || row.duplicateOf !== null).length,
        duplicates: rows.filter(row => row.duplicateOf !== null).length,
        total,
        matchedTotal: sumCents(rows.filter(row => row.status === 'matched')),
        unmatchedTotal: sumCents(rows.filter(row => row.status === 'unmatched')),
        issues,
        contracts: options.map(item => (labelCount.get(item.label)! > 1 ? { ...item, label: `${item.label} · ${item.id.slice(0, 8)}` } : item))
            .sort((a, b) => a.label.localeCompare(b.label, 'mn', { numeric: true })),
        stored,
        canonical: canonicalJson({ period: input.period, rows: stored }),
    };
}
