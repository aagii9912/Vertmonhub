/**
 * «Касс, харилцахын тайлан» — мөнгөн урсгалын ганц эх (эзэмшигчийн шийдвэр 2026-12-15). Цэвэр, клиентэд аюулгүй.
 *
 *  • ERP-ээс Мягмар бүр гаргадаг кассын орлогын тайланг «Гэрээ» → «Орлого импорт»-оор оруулна. Файл бүр нэг хугацааны
 *    (period_from–period_to) snapshot: тухайн өдрийн орлого = тэр өдрийг хамарсан, хамгийн сүүлд оруулсан файлын мөрүүд.
 *    Давхцсан файлуудыг хэзээ ч нэмэхгүй (12.01–12.14, дараа нь 12.01–12.21 орвол 12.01–12.14-ийг шинэ файлаас уншина).
 *  • Мөнгөн урсгалын гүйцэтгэл = тухайн хугацаанд «Огноо»-гоор орсон бүх орлого (хуучин гэрээний хуваарьт төлбөр орно);
 *    блок, менежер нь мөрийн тулгасан гэрээнээс. Гэрээгүй мөр нийтэд орж, блок нь «тодорхойгүй».
 *  • Ямар ч файл хамраагүй өдөр тодорхойгүй: хугацаанд хамраагүй өдөр байвал дүн доод хязгаар («+»), огт хамраагүй бол
 *    «—» — хэзээ ч 0₮ биш. Ирээдүйн өдрийг (өнөөдрөөс хойш) хамраагүй гэж тооцохгүй.
 *  • Гэрээний төлсөн дүн, санхүүгийн дэвтэрт юу ч бичихгүй (ERP-ийн бусад файлтай ижил: импортолсон snapshot).
 */

export type CashMatch = 'number' | 'registration' | 'unit' | 'remembered' | 'manual';

export const CASH_MATCH_LABEL: Record<CashMatch, string> = {
    number: 'гэрээний дугаараар',
    registration: 'регистрээр',
    unit: 'тоот, нэрээр',
    remembered: 'өмнөх файлын холболтоор',
    manual: 'гараар',
};

/** Хадгалсан мөр (`cash_receipt_reports.rows`). */
export interface CashReportRow {
    /** Excel-ийн мөрийн дугаар. */
    row: number;
    date: string;
    customer: string | null;
    registration: string | null;
    description: string | null;
    amount: number;
    /** Тулгасан гэрээ; null = гэрээгүй (нийтэд орно, блок тодорхойгүй). */
    contractId: string | null;
    match: CashMatch | null;
}

export interface CashReportFile {
    id: string;
    /** Оруулсан дараалал — нэг өдрийг хэд хэдэн файл хамарвал их нь давамгайлна. */
    sequence: number;
    periodFrom: string;
    periodTo: string;
    fileName: string | null;
    createdAt: string;
    createdByName: string | null;
    rowCount: number;
    total: number;
    rows: CashReportRow[];
}

export interface CashRange { from: string; to: string }

const DAY = 86_400_000;
const dayIndex = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
/** 'YYYY-MM-DD' огноог хоногоор шилжүүлнэ (огноо-зөвхөн тооцоо, цагийн бүс хамаарахгүй). */
export const shiftDay = (date: string, days: number) => new Date((dayIndex(date) + days) * DAY).toISOString().slice(0, 10);
const cents = (value: number) => Math.round(value * 100);

export interface EffectiveCashRow extends CashReportRow { fileId: string }

export interface EffectiveCashReport {
    range: CashRange;
    /** Тооцох сүүлийн өдөр = min(range.to, өнөөдөр); бүхэлдээ ирээдүй бол null. */
    through: string | null;
    rows: EffectiveCashRow[];
    coveredDays: number;
    /** [range.from, through] дотор ямар ч файл хамраагүй өдөр. */
    uncoveredDays: number;
    coveredFrom: string | null;
    coveredTo: string | null;
    /** Хамраагүй өдрүүдийн хэсгүүд (дэлгэц, тэмдэглэлд). */
    gaps: CashRange[];
    /** Энэ хугацаанд мөр өгсөн файлууд (сүүлд оруулсан нь эхэнд). */
    files: Array<{ id: string; periodFrom: string; periodTo: string; fileName: string | null }>;
}

/**
 * Хугацааны үр дүнтэй мөрүүд: өдөр бүрийг хамарсан хамгийн сүүлд оруулсан (sequence их) файлын мөр. `today` (УБ) —
 * өнөөдрөөс хойших өдөр хамраагүйд тооцогдохгүй.
 */
export function effectiveCashReport(files: readonly CashReportFile[], range: CashRange, today: string): EffectiveCashReport {
    const through = range.to < today ? range.to : today;
    const empty: EffectiveCashReport = { range, through: null, rows: [], coveredDays: 0, uncoveredDays: 0, coveredFrom: null, coveredTo: null, gaps: [], files: [] };
    if (range.from > through) return empty;
    const ordered = [...files].sort((a, b) => b.sequence - a.sequence);
    const owner = new Map<string, string>();
    const gaps: CashRange[] = [];
    let covered = 0;
    let uncovered = 0;
    let coveredFrom: string | null = null;
    let coveredTo: string | null = null;
    for (let day = range.from; day <= through; day = shiftDay(day, 1)) {
        const file = ordered.find(item => item.periodFrom <= day && day <= item.periodTo);
        if (file) {
            owner.set(day, file.id);
            covered++;
            coveredFrom ??= day;
            coveredTo = day;
        } else {
            uncovered++;
            const last = gaps[gaps.length - 1];
            if (last && shiftDay(last.to, 1) === day) last.to = day;
            else gaps.push({ from: day, to: day });
        }
    }
    const rows: EffectiveCashRow[] = [];
    for (const file of ordered) {
        for (const row of file.rows) if (owner.get(row.date) === file.id) rows.push({ ...row, fileId: file.id });
    }
    rows.sort((a, b) => a.date.localeCompare(b.date) || a.row - b.row);
    const owners = new Set(owner.values());
    return {
        range, through, rows, coveredDays: covered, uncoveredDays: uncovered, coveredFrom, coveredTo, gaps,
        files: ordered.filter(file => owners.has(file.id))
            .map(file => ({ id: file.id, periodFrom: file.periodFrom, periodTo: file.periodTo, fileName: file.fileName })),
    };
}

export interface CashValue { value: number | null; lowerBound: boolean }

/**
 * Мөрүүдийн нийлбэр хамралтын дүрмээр: огт хамраагүй (эсвэл бүхэлдээ ирээдүй) бол «—»; хамраагүй өдөртэй бол доод
 * хязгаар («+»; 0 бол «—», «0+» гэж бичихгүй); бүрэн хамарсан бол яг дүн (0₮ ч болно).
 */
export function cashReportValue(report: EffectiveCashReport, rows: readonly CashReportRow[] = report.rows): CashValue {
    if (report.through === null || report.coveredDays === 0) return { value: null, lowerBound: report.uncoveredDays > 0 };
    const value = rows.reduce((sum, row) => sum + cents(row.amount), 0) / 100;
    const lowerBound = report.uncoveredDays > 0;
    return lowerBound && value === 0 ? { value: null, lowerBound: true } : { value, lowerBound };
}

/** «2026.12.01–2026.12.14» (тайлангийн огнооны хэлбэр). */
export const cashDate = (date: string) => date.replaceAll('-', '.');
export const cashRangeText = (range: CashRange) => (range.from === range.to ? cashDate(range.from) : `${cashDate(range.from)}–${cashDate(range.to)}`);

/**
 * Тайлан, слайдын тайлбар: «Касс, харилцахын тайлан 2026.12.01–2026.12.14 · 12.15 хамраагүй». Хамраагүй хэсгүүдийг
 * (3 хүртэл) нэрлэнэ — уншигч «+»/«—»-ийн шалтгааныг мэдэнэ.
 */
export function cashReportBasis(report: EffectiveCashReport): string {
    if (report.through === null) return 'Касс, харилцахын тайлан: хугацаа ирээгүй.';
    if (report.coveredDays === 0) {
        return `Касс, харилцахын тайлан ${cashRangeText({ from: report.range.from, to: report.through })}-ийг хамарсан файл ороогүй — мөнгөн урсгал тодорхойгүй.`;
    }
    const gaps = report.gaps.slice(0, 3).map(cashRangeText).join(', ') + (report.gaps.length > 3 ? '…' : '');
    return `Касс, харилцахын тайлан (ERP) ${cashRangeText({ from: report.coveredFrom!, to: report.coveredTo! })}`
        + (report.uncoveredDays ? `; хамраагүй өдөр ${gaps} — дүн доод хязгаар.` : '.');
}
