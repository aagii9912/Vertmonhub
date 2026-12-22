/**
 * ERP-ийн «property.sale» гэрээний экспортыг HUB гэрээний жагсаалтын хэлбэрт хөрвүүлнэ (2026-12-22: баг энэ файлыг шууд
 * оруулах гээд «HUB загварын баганатай sheet олдсонгүй» гэсэн хариу авдаг байсан). Зөвхөн багана задална — мөрийн шалгалт,
 * байр олох, тулгалт, батлах дүрэм бүгд HUB файлынхтай нэг (`list-import.ts`). Цэвэр, клиентэд аюулгүй.
 *
 *  • «Бүтээгдэхүүн» = `Б1-35, E7, Орон сууц, ЭЛИЗИУМ-МИ` → Блок, Тоот, Загвар, Төрөл.
 *  • «Үндсэн захиалагч» = `Нэр.Овог АБ12345678` → Нэр, Овог. Регистрийн дугаар энэ файлаас гарахгүй: хоёр мөр нэг хүнийх эсэхийг
 *    л хэлэх, утгагүй дэс дугаар (`buyers`: 1, 2, 3…) болж хувирна. Хадгалахгүй, hash, алдаа, логт ч орохгүй.
 *  • «Нийт үлдэгдэл», «Шинэ тоот» зэрэг бусад баганыг уншихгүй (импортлохгүй баганад нэрээр нь жагсаана).
 */
import { cleanColumnName, hubProductType } from '@/lib/contracts/list-format';
import { isSalesDataset, parseProductLabel, withoutRegistration } from '@/lib/erp/records';

export const SALE_EXPORT_LABEL = 'ERP-ийн гэрээний экспорт (property.sale)';
/** Эндээс HUB-ийн Төрөл, Блок, Тоот, Загвар, Нэр, Овог гарна. */
export const SALE_SOURCE_COLUMNS = ['Бүтээгдэхүүн', 'Үндсэн захиалагч'] as const;
/** Бусад нь HUB-ийнхтой ижил нэртэй. «Захиалга өгсөн огноо»-г өөр огноогоор («Гэрээний огноо») орлуулж таамаглахгүй. */
const REQUIRED_SALE_COLUMNS = [
    ...SALE_SOURCE_COLUMNS, 'Давхар', 'Урьдчилгааны нөхцөл', 'М.кв үнэ', 'Нийт дүн', 'Урьдчилгааны дүн', 'Төлбөр хоцролт',
    'Захиалга өгсөн огноо', 'Төлөв', 'Захиалгын нөхцөл',
] as const;

/** ERP импортын хуудастай (`isSalesDataset`) нэг танилт; толгойн зай хамаагүй. */
export const isSaleExportSheet = (columns: readonly string[]) => isSalesDataset({ columns: columns.map(cleanColumnName) });

export function missingSaleColumns(columns: readonly string[]): string[] {
    const present = new Set(columns.map(cleanColumnName));
    return REQUIRED_SALE_COLUMNS.filter(column => !present.has(column));
}

/**
 * «Нэр.Овог АБ12345678» → нэр, овог. Регистр (хувь хүн, аж ахуйн нэгж, буруу бичсэн ч) буюу 6+ оронтой тоотой үгийг хаяна.
 * Яг «Нэр.Овог» биш бол (компани, хэд хэдэн цэг) таамаглаж салгахгүй — бүхлээр нь «Нэр»-д, «Овог» хоосон.
 */
export function saleHolder(value: unknown): { first: string | null; last: string | null } {
    const raw = typeof value === 'string' ? value.replace(/(^|\s)[А-ЯӨҮЁ]{2}\s+\d{8}(?=\s|$)/gu, ' ') : '';
    const name = (withoutRegistration(raw) ?? '').replace(/\S*\d{6,}\S*/gu, ' ').replace(/\s+/g, ' ').trim();
    const parts = /^([^.\s]+)\.([^.\s]+)$/.exec(name);
    return parts ? { first: parts[1], last: parts[2] } : { first: name || null, last: null };
}

/**
 * «Үндсэн захиалагч»-ийн ганц зөв бичигдсэн регистр (хувь хүн: 2 кирилл үсэг + 8 цифр, аж ахуйн нэгж: 7 цифр). Буруу бичсэн
 * эсвэл хэд хэдэн регистртэй бол null — тэр мөрийг нэрээр харьцуулна. Утгыг зөвхөн `saleExportToHub` дотор хэрэглэнэ.
 */
function saleRegistration(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const found = value.toUpperCase().match(/(?<![\p{L}\p{N}])(?:[А-ЯӨҮЁ]{2}\s*\d{8}|\d{7})(?![\p{L}\p{N}])/gu) ?? [];
    const keys = new Set(found.map(token => token.replace(/\s+/g, '')));
    return keys.size === 1 ? [...keys][0] : null;
}

export interface SaleExportSheet {
    columns: string[];
    rows: Record<string, unknown>[];
    /** Мөрийн индекс → «Бүтээгдэхүүн» задрахгүй шалтгаан. */
    productErrors: Map<number, string>;
    /** Мөрийн индекс → захиалагчийн дэс дугаар (ижил регистр = ижил дугаар); регистргүй мөр байхгүй. */
    buyers: Map<number, number>;
}

/** Мөрийн дараалал, тоо хэвээр (мөрийн дугаар файлынхтай таарна). */
export function saleExportToHub(sheet: { columns: string[]; rows: Record<string, unknown>[] }): SaleExportSheet {
    const names = sheet.columns.map(column => [column, cleanColumnName(column)] as const);
    const productErrors = new Map<number, string>();
    const buyers = new Map<number, number>();
    const ordinals = new Map<string, number>();
    const rows = sheet.rows.map((source, index) => {
        const row: Record<string, unknown> = {};
        for (const [column, name] of names) if (!Object.hasOwn(row, name)) row[name] = source[column];
        const label = typeof row['Бүтээгдэхүүн'] === 'string' ? row['Бүтээгдэхүүн'].trim() : '';
        const { code, model } = parseProductLabel(label);
        const type = label.split(',').map(part => part.trim()).find(part => hubProductType(part)) ?? null;
        if (label && (!code || !type)) {
            productErrors.set(index, `«Бүтээгдэхүүн» танигдсангүй («${label}») — «Б1-35, E7, Орон сууц» шиг блок-тоот, загвар, төрөлтэй байх ёстой`);
        }
        const dash = code?.indexOf('-') ?? -1;
        const holder = saleHolder(row['Үндсэн захиалагч']);
        const registration = saleRegistration(row['Үндсэн захиалагч']);
        if (registration) {
            if (!ordinals.has(registration)) ordinals.set(registration, ordinals.size + 1);
            buyers.set(index, ordinals.get(registration)!);
        }
        return {
            ...row,
            'Төрөл': type, 'Блок': code?.slice(0, dash) ?? null, 'Тоот': code?.slice(dash + 1) ?? null, 'Загвар': row['Загвар'] || model,
            'Нэр': holder.first, 'Овог': holder.last,
        };
    });
    return { columns: [...new Set([...names.map(([, name]) => name), 'Төрөл', 'Блок', 'Тоот', 'Загвар', 'Нэр', 'Овог'])], rows, productErrors, buyers };
}
