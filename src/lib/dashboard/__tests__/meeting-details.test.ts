import { describe, expect, it } from 'vitest';
import { buildMeetingDetails, firstInterest, meetingDetailWeeks, modelLabel, modelRooms, type MeetingDetailRow } from '../meeting-details';

const interest = (block: string, model: string, area_sqm: number) => [{ block, model, area_sqm, floor: 12, unit_id: null, payment_condition: '30%', quote: null }];
const meeting = (id: string, day: string, type: string | null, interests: unknown = []): MeetingDetailRow => ({ id, day, type, interests });
const units = [
    { block: 'Б1', model: 'E7', rooms: 3 }, { block: 'Б1', model: 'E7', rooms: '3' }, { block: 'Б2', model: 'A', rooms: 2 },
    // Нэг загварт өөр өөр өрөө → өрөөг харуулахгүй.
    { block: 'Б2', model: 'X', rooms: 2 }, { block: 'Б2', model: 'X', rooms: 3 }, { block: 'Б2', model: 'B', rooms: null },
];
const none = { available: true, byViewing: new Map<string, string | null>() };

describe('meeting detail weeks', () => {
    it('returns the last four whole weeks ending on the report day (Wednesday→Tuesday by default)', () => {
        expect(meetingDetailWeeks('2026-10-20')).toEqual([
            { label: '09/23–09/29', from: '2026-09-23', to: '2026-09-29' },
            { label: '09/30–10/06', from: '2026-09-30', to: '2026-10-06' },
            { label: '10/07–10/13', from: '2026-10-07', to: '2026-10-13' },
            { label: '10/14–10/20', from: '2026-10-14', to: '2026-10-20' },
        ]);
        // Сонгосон хугацаа Даваа гарагт дуусвал Мягмар→Даваа (9-р слайдтай нэг дүрэм).
        expect(meetingDetailWeeks('2026-11-16').map(week => week.label)).toEqual(['10/20–10/26', '10/27–11/02', '11/03–11/09', '11/10–11/16']);
    });
});

describe('interest helpers', () => {
    it('reads the first interest item and ignores malformed ones', () => {
        expect(firstInterest(interest('Б1', 'E7', 89.734))).toEqual({ block: 'Б1', model: 'E7', area: 89.73 });
        expect(firstInterest([{ block: 'Б1', model: 'E7' }, ...interest('Б2', 'A', 57.87)])).toEqual({ block: 'Б1', model: 'E7', area: null });
        expect(firstInterest([])).toBeNull();
        expect(firstInterest(null)).toBeNull();
        expect(firstInterest([{ block: ' ', model: 'E7' }])).toBeNull();
        expect(firstInterest({ block: 'Б1', model: 'E7' })).toBeNull();
    });

    it('maps block + model to rooms only when the register is single-valued', () => {
        const rooms = modelRooms(units);
        expect(rooms.get('B1|E7')).toBe(3);
        expect(rooms.get('B2|A')).toBe(2);
        expect(rooms.get('B2|X')).toBeNull();
        expect(rooms.has('B2|B')).toBe(false);
        expect(modelLabel('Б1', 'E7', 89.73, 3)).toBe('Б1 E7 · 89.73 м² · 3 өрөө');
        expect(modelLabel('Б2', 'X', null, null)).toBe('Б2 X');
    });
});

describe('buildMeetingDetails', () => {
    it('counts only new-customer meetings: groups each week by the first interest model, meetings without one separately', () => {
        const report = buildMeetingDetails({
            meetingDate: '2026-10-21', units, referrals: none,
            meetings: [
                meeting('a', '2026-10-14', 'new_customer', interest('Б1', 'E7', 89.73)),
                meeting('b', '2026-10-15', 'repeat_customer', interest('Б1', 'E7', 89.73)),
                meeting('c', '2026-10-16', 'existing_buyer', interest('Б1', 'E7', 85.19)),
                meeting('d', '2026-10-17', null, interest('Б2', 'A', 57.87)),
                meeting('e', '2026-10-18', 'new_customer', []),
                meeting('f', '2026-10-08', 'new_customer', interest('Б2', 'X', 60)),
                meeting('g', '2026-10-21', 'new_customer', interest('Б2', 'A', 57.87)),
            ],
        });
        expect(report.range).toEqual({ from: '2026-10-14', to: '2026-10-20' });
        // Давтан (b), захиалагч (c), төрөлгүй (d) уулзалт орохгүй (багийн хүсэлт 2026-12-01).
        expect(report.weeks.map(week => week.total)).toEqual([0, 0, 1, 2]);
        expect(report.weeks[3]).toMatchObject({
            withoutInterest: 1,
            byModel: [{ key: 'B1|E7', label: 'Б1 E7 · 89.73 м² · 3 өрөө', count: 1 }],
        });
        expect(report.weeks[2].byModel).toEqual([{ key: 'B2|X', label: 'Б2 X · 60 м²', count: 1 }]);
        expect(report.notes).toEqual(['1 шинэ уулзалтад сонирхсон загвар бүртгэгдээгүй («Сонголтгүй»).',
            '«Сэжим» — уулзалтад сонгосон сэжим, сонгоогүй бол уулзалтын «Тэмдэглэл»-д бичсэн үгээр (Facebook, ойрхон амьдардаг, танил …); таних үггүй тэмдэглэл «Бусад»-д.',
            '2 шинэ уулзалтад сэжим сонгоогүй, тэмдэглэл ч хоосон («Тодорхойгүй»).',
            'Төлбөрийн нөхцөлийн талбар хараахан нэмэгдээгүй тул уулзалт бүгд «Тодорхойгүй».']);
    });

    it('merges one model written in Cyrillic/Latin or another case into one slice, named as in the unit register', () => {
        // Нэгийг байр сонгогчоос («Б1»/«E7»), нөгөөг AI-ийн schedule_viewing-ээс («B1»/«e7») хадгалсан.
        const report = buildMeetingDetails({
            meetingDate: '2026-10-21', units, referrals: none,
            meetings: [
                meeting('a', '2026-10-14', 'new_customer', interest('B1', 'e7', 89.73)),
                meeting('b', '2026-10-15', 'new_customer', interest('Б1', 'E7', 89.73)),
                // Бүртгэлд байхгүй загвар: эхэлж бичигдсэн нэрээр.
                meeting('c', '2026-10-16', 'new_customer', interest('Б3', 'Е2', 70)),
                meeting('d', '2026-10-17', 'new_customer', interest('b3', 'e2', 70)),
            ],
        });
        expect(report.weeks[3].byModel).toEqual([
            { key: 'B1|E7', label: 'Б1 E7 · 89.73 м² · 3 өрөө', count: 2 },
            { key: 'B3|E2', label: 'Б3 Е2 · 70 м²', count: 2 },
        ]);
    });

    it('names each model once for all four weeks: the most frequent area over the window, the register or first-written name', () => {
        // Прод 10-28: тайлбар «Б1 E5 · 79.91 м²», 10/21–10/27-ны график «Б1 E5 · 78.87 м²» — нэг өнгө хоёр нэртэй байсан.
        const report = buildMeetingDetails({
            meetingDate: '2026-10-21', units: [...units, { block: 'Б1', model: 'E5', rooms: 3 }], referrals: none,
            meetings: [
                meeting('a', '2026-10-08', 'new_customer', interest('Б1', 'E5', 79.91)),
                meeting('b', '2026-10-09', 'new_customer', interest('Б1', 'E5', 79.91)),
                meeting('c', '2026-10-15', 'new_customer', interest('Б1', 'E5', 78.87)),
                // Бүртгэлгүй загвар: долоо хоног бүр өөр бичсэн ч эхэлж бичигдсэн нэрээр.
                meeting('d', '2026-10-01', 'new_customer', interest('Б3', 'Е2', 70)),
                meeting('e', '2026-10-16', 'new_customer', interest('b3', 'e2', 72)),
                // Тэнцвэл бага талбай.
                meeting('f', '2026-09-24', 'new_customer', interest('Б2', 'A', 58.2)),
                meeting('g', '2026-10-17', 'new_customer', interest('Б2', 'A', 57.87)),
            ],
        });
        const labels = new Map<string, Set<string>>();
        for (const week of report.weeks) for (const model of week.byModel) labels.set(model.key, (labels.get(model.key) ?? new Set()).add(model.label));
        expect(Object.fromEntries([...labels].map(([key, set]) => [key, [...set]]))).toEqual({
            'B1|E5': ['Б1 E5 · 79.91 м² · 3 өрөө'],
            'B3|E2': ['Б3 Е2 · 70 м²'],
            'B2|A': ['Б2 A · 57.87 м² · 2 өрөө'],
        });
        expect(report.weeks[3].byModel).toEqual([
            { key: 'B1|E5', label: 'Б1 E5 · 79.91 м² · 3 өрөө', count: 1 },
            { key: 'B2|A', label: 'Б2 A · 57.87 м² · 2 өрөө', count: 1 },
            { key: 'B3|E2', label: 'Б3 Е2 · 70 м²', count: 1 },
        ]);
    });

    it('counts this week\'s new meetings by «Сэжим» (chosen or recognised from the note) and keeps the rest unknown', () => {
        const meetings = [
            meeting('a', '2026-10-14', 'new_customer'), meeting('b', '2026-10-15', 'new_customer'), meeting('c', '2026-10-16', 'new_customer'),
            meeting('d', '2026-10-17', 'new_customer'), meeting('e', '2026-10-17', 'repeat_customer'), meeting('f', '2026-10-10', 'new_customer'),
        ];
        const byViewing = new Map<string, string | null>([['a', 'Ойрхон амьдардаг'], ['b', 'Ойрхон амьдардаг'], ['c', 'Facebook'], ['d', null], ['e', 'Facebook'], ['f', 'Facebook']]);
        const report = buildMeetingDetails({ meetingDate: '2026-10-21', units, meetings, referrals: { available: true, byViewing } });
        expect(report.referral).toEqual({ rows: [{ label: 'Ойрхон амьдардаг', count: 2 }, { label: 'Facebook', count: 1 }], unknown: 1, total: 4, available: true });

        expect(report.notes).toContain('«Сэжим» — уулзалтад сонгосон сэжим, сонгоогүй бол уулзалтын «Тэмдэглэл»-д бичсэн үгээр (Facebook, ойрхон амьдардаг, танил …); таних үггүй тэмдэглэл «Бусад»-д.');
        expect(report.notes).toContain('1 шинэ уулзалтад сэжим сонгоогүй, тэмдэглэл ч хоосон («Тодорхойгүй»).');

        // Сэжим сонгох багана алга (migration ороогүй) ч тэмдэглэлээс таньсан нэрс тоологдоно — «Тодорхойгүй» болгохгүй.
        const missing = buildMeetingDetails({ meetingDate: '2026-10-21', units, meetings, referrals: { available: false, byViewing, fromNotes: 3 } });
        expect(missing.referral).toEqual({ rows: [{ label: 'Ойрхон амьдардаг', count: 2 }, { label: 'Facebook', count: 1 }], unknown: 1, total: 4, available: false });
    });

    // Борлуулалтын багийн хүснэгт (2026-11-12): сонирхсон байр м²-ийн бүлгээр, блок хамаарахгүй.
    it('groups the first interest by area band regardless of block, and other kinds by their category', () => {
        const register = [...units,
            { block: 'Б1', model: 'G01', rooms: 1, category: 'commercial' }, { block: 'Б1', model: 'A-1', rooms: 1, category: 'parking' },
            { block: 'Б1', model: 'E5', rooms: 3, category: 'residential' }, { block: 'Б2', model: 'C', rooms: 3, category: 'residential' },
        ];
        const report = buildMeetingDetails({
            meetingDate: '2026-10-21', units: register, referrals: none,
            meetings: [
                meeting('a', '2026-10-14', 'new_customer', interest('Б1', 'E6', 51.17)), meeting('b', '2026-10-14', 'new_customer', interest('Б2', 'A', 57.87)),
                // Б1 E5 (80.32) ба Б2 C (80.35) — нэг төрлийн байр «80 м²»; Б1 E3 (80.53–85.19) — «81/85 м²».
                meeting('c', '2026-10-15', 'new_customer', interest('Б1', 'E5', 80.32)), meeting('d', '2026-10-15', 'new_customer', interest('Б2', 'C', 80.35)),
                meeting('e', '2026-10-16', 'new_customer', interest('Б1', 'E3', 80.53)), meeting('f', '2026-10-16', 'new_customer', interest('Б1', 'E3', 85.19)),
                meeting('g', '2026-10-17', 'new_customer', interest('Б2', 'E', 88.79)),
                meeting('h', '2026-10-17', 'new_customer', interest('Б2', 'B', 100.05)), meeting('i', '2026-10-18', 'new_customer', interest('Б1', 'E4', 139.08)),
                // Орон сууц биш: талбайгаар биш ангиллаар.
                meeting('j', '2026-10-18', 'new_customer', interest('Б1', 'G01', 84)), meeting('k', '2026-10-19', 'new_customer', interest('Б1', 'A-1', 12.5)),
                meeting('l', '2026-10-19', 'new_customer', []),
                // Талбайгүй сонирхол → «Бусад» (таамаглахгүй).
                meeting('m', '2026-10-08', 'new_customer', [{ block: 'Б1', model: 'E7' }]),
            ],
        });
        expect(report.weeks[3].byBand).toEqual({ a51: 2, a80: 2, a81: 2, a89: 1, a102: 2, 'cat:commercial': 1, 'cat:parking': 1 });
        expect(report.weeks[3]).toMatchObject({ total: 12, withoutInterest: 1 });
        expect(report.weeks[2].byBand).toEqual({ other: 1 });
        expect(report.bands.map(band => band.label)).toEqual(['Үйлчилгээ', '51–64 м²', '80 м²', '81/85 м²', '89 м²', '102/138 м²', 'Зогсоол', 'Бусад']);
        // Уулзалт бүр яг нэг баганад: мөрийн нийлбэр = уулзалтын тоо.
        for (const week of report.weeks) expect(Object.values(week.byBand).reduce((sum, value) => sum + value, 0) + week.withoutInterest).toBe(week.total);
    });

    it('always lists «Үйлчилгээ» and the five apartment bands, other kinds only when a meeting chose one', () => {
        const report = buildMeetingDetails({ meetingDate: '2026-10-21', units, referrals: none, meetings: [meeting('a', '2026-10-14', 'new_customer', interest('Б1', 'E7', 89.73))] });
        expect(report.bands.map(band => band.key)).toEqual(['cat:commercial', 'a51', 'a80', 'a81', 'a89', 'a102']);
        expect(report.weeks[3].byBand).toEqual({ a89: 1 });
    });

    it('counts this week\'s held new meetings by advance and remainder term; unset stays unknown', () => {
        const held = (id: string, day: string, type: string, advanceTerm: string | null, remainderTerm: string | null): MeetingDetailRow => ({ ...meeting(id, day, type), advanceTerm, remainderTerm });
        const meetings = [
            held('a', '2026-10-14', 'new_customer', 'cash', 'bank_loan'), held('b', '2026-10-15', 'new_customer', 'cash', 'mortgage'),
            held('c', '2026-10-16', 'new_customer', 'barter', null), held('d', '2026-10-17', 'new_customer', null, 'old_code'),
            // Өмнөх 7 хоног, давтан уулзалт, захиалагчийн уулзалт — тоологдохгүй.
            held('e', '2026-10-10', 'new_customer', 'split', 'leasing'), held('r', '2026-10-15', 'repeat_customer', 'split', 'leasing'), held('x', '2026-10-16', 'existing_buyer', 'split', 'cash'),
        ];
        const report = buildMeetingDetails({ meetingDate: '2026-10-21', units, meetings, referrals: none, paymentTermsAvailable: true });
        expect(report.paymentTerms).toEqual({
            // Жагсаалтын дарааллаар бүх сонголт (0-тэй нь ч); жагсаалтад байхгүй хуучин код сүүлд, өөрөөрөө.
            advance: { rows: [{ label: 'Бэлэн', count: 2 }, { label: 'Бартер', count: 1 }, { label: 'Урьдчилгаа хуваах', count: 0 }], unknown: 1 },
            remainder: { rows: [{ label: 'Ипотек', count: 1 }, { label: 'Энгийн зээл', count: 1 }, { label: 'Хувь лизинг', count: 0 }, { label: 'Бэлэн', count: 0 }, { label: 'old_code', count: 1 }], unknown: 1 },
            total: 4, available: true,
        });
        expect(report.notes).toContain('Тайлант 7 хоногийн 4 шинэ уулзалтаас урьдчилгааны нөхцөл сонгоогүй 1, үлдэгдлийн нөхцөл сонгоогүй 1.');

        // Талбар DB-д алга: бүгд «Тодорхойгүй», 0 гэж хасахгүй.
        const missing = buildMeetingDetails({ meetingDate: '2026-10-21', units, meetings, referrals: none });
        expect(missing.paymentTerms).toMatchObject({ advance: { unknown: 4 }, remainder: { unknown: 4 }, total: 4, available: false });
        expect(missing.paymentTerms.advance.rows.every(row => row.count === 0)).toBe(true);
    });

    it('a chosen period: weeks end on its last day, referral and payment terms cover the whole period', () => {
        const held = (id: string, day: string, type: string, advanceTerm: string | null): MeetingDetailRow => ({ ...meeting(id, day, type), advanceTerm, remainderTerm: null });
        const meetings = [
            held('a', '2026-10-31', 'new_customer', 'cash'), held('b', '2026-11-05', 'new_customer', 'barter'),
            held('c', '2026-11-16', 'new_customer', null),
            // Хугацаанаас гадуур (өмнөх ба хурлын өмнөх Мягмар) — тоологдохгүй.
            held('d', '2026-10-30', 'new_customer', 'cash'), held('e', '2026-11-17', 'new_customer', 'cash'),
        ];
        const byViewing = new Map<string, string | null>([['a', 'Facebook'], ['b', 'Facebook'], ['c', 'Танил'], ['d', 'Facebook'], ['e', 'Facebook']]);
        const report = buildMeetingDetails({
            meetingDate: '2026-11-18', range: { from: '2026-10-31', to: '2026-11-16' }, units, meetings,
            referrals: { available: true, byViewing }, paymentTermsAvailable: true,
        });
        expect(report.range).toEqual({ from: '2026-10-31', to: '2026-11-16' });
        expect(report.weeks.map(week => [week.label, week.total])).toEqual([['10/20–10/26', 0], ['10/27–11/02', 2], ['11/03–11/09', 1], ['11/10–11/16', 1]]);
        expect(report.referral).toMatchObject({ unknown: 0, total: 3 });
        expect(report.referral.rows).toHaveLength(2);
        expect(report.referral.rows).toEqual(expect.arrayContaining([{ label: 'Facebook', count: 2 }, { label: 'Танил', count: 1 }]));
        expect(report.paymentTerms).toMatchObject({ total: 3, advance: { rows: [{ label: 'Бэлэн', count: 1 }, { label: 'Бартер', count: 1 }, { label: 'Урьдчилгаа хуваах', count: 0 }], unknown: 1 } });
        expect(report.notes).toContain('Тайлант хугацааны 3 шинэ уулзалтаас урьдчилгааны нөхцөл сонгоогүй 1, үлдэгдлийн нөхцөл сонгоогүй 3.');
    });
});
