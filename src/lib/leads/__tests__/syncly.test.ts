import { describe, expect, it } from 'vitest';
import {
    SynclyConfigError, SynclyLeadSchema, synclyLeadColumns, synclyLeadLines, synclyLeadNotes, synclyProjectSecrets,
    synclyPropertyType, synclyUpdateNote,
} from '../syncly';

const projectId = '7e96e44e-32e3-4fec-b1f7-2205d2064e7c';
const secret = 'secret-0123456789-0123456789-0123456789';
const base = { requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', projectId, phone: '99112233' };
const parse = (over: Record<string, unknown> = {}) => SynclyLeadSchema.parse({ ...base, ...over });

describe('synclyProjectSecrets', () => {
    it('reads the project → key map and lower-cases project ids', () => {
        const map = synclyProjectSecrets(JSON.stringify({ [projectId.toUpperCase()]: secret }));
        expect(map?.get(projectId)).toBe(secret);
    });

    it('is null when unset or empty', () => {
        expect(synclyProjectSecrets('')).toBeNull();
        expect(synclyProjectSecrets('  ')).toBeNull();
        expect(synclyProjectSecrets('{}')).toBeNull();
    });

    it('throws on a malformed value instead of silently accepting no project', () => {
        expect(() => synclyProjectSecrets('{oops')).toThrow(SynclyConfigError);
        expect(() => synclyProjectSecrets(JSON.stringify({ mandala: secret }))).toThrow(SynclyConfigError);
        expect(() => synclyProjectSecrets(JSON.stringify({ [projectId]: 'short' }))).toThrow(SynclyConfigError);
        expect(() => synclyProjectSecrets(JSON.stringify([projectId]))).toThrow(SynclyConfigError);
    });
});

describe('synclyPropertyType', () => {
    it.each([
        ['Орон сууц', 'apartment'], ['2 өрөө байр', 'apartment'], ['Хаус / амины сууц', 'house'], ['Оффис', 'office'],
        ['Зуслан', 'land'], ['Газар', 'land'], ['Үйлчилгээний талбай', 'commercial'],
    ])('%s → %s', (raw, expected) => {
        expect(synclyPropertyType(raw)).toBe(expected);
    });

    it('is null for an unknown or missing type', () => {
        expect(synclyPropertyType('Авто зогсоол')).toBeNull();
        expect(synclyPropertyType(null)).toBeNull();
        expect(synclyPropertyType('')).toBeNull();
    });
});

describe('lead columns and notes', () => {
    it('maps requirements to lead columns', () => {
        const columns = synclyLeadColumns(parse({
            name: 'Бат', channel: 'messenger',
            requirements: { rooms: 2, areaMin: 60, propertyType: 'Хаус', districts: ['ХУД'], budgetMax: 250_000_000 },
        }));
        expect(columns).toMatchObject({
            customer_name: 'Бат', customer_phone: '99112233', source: 'messenger', preferred_rooms: 2,
            preferred_type: 'house', preferred_district: 'ХУД', preferred_size_min: 60, budget_min: null, budget_max: 250_000_000,
        });
    });

    it('keeps an unrecognised type in the notes rather than dropping it', () => {
        const lead = parse({ requirements: { propertyType: 'Авто зогсоол' } });
        expect(synclyLeadColumns(lead).preferred_type).toBeNull();
        expect(synclyLeadNotes(lead)).toContain('Төрөл: Авто зогсоол');
    });

    it('formats budgets in сая / тэрбум', () => {
        const line = (requirements: Record<string, unknown>) => synclyLeadLines(parse({ requirements })).find((l) => l.startsWith('Төсөв'));
        expect(line({ budgetMax: 200_000_000 })).toBe('Төсөв: 200 сая хүртэл');
        expect(line({ budgetMin: 1_500_000_000 })).toBe('Төсөв: 1.5 тэрбум-аас дээш');
        expect(line({ budgetMin: 2e8, budgetMax: 2e8 })).toBe('Төсөв: 200 сая');
        expect(line({})).toBeUndefined();
    });

    it('a lead with only a phone still gets the origin note', () => {
        expect(synclyLeadNotes(parse())).toBe('Syncly AI чатаар ирсэн сонирхогч.');
        expect(synclyLeadLines(parse())).toEqual([]);
    });

    it('the update note carries the same lines under its own title', () => {
        const lead = parse({ requirements: { paymentMethod: 'cash' }, interests: ['A блок 2 өрөө', 'B блок 3 өрөө'] });
        expect(synclyUpdateNote(lead)).toBe([
            'Syncly: сонирхогчийн мэдээлэл шинэчлэгдлээ.', 'Төлбөр: Бэлнээр', 'Сонирхсон зар: A блок 2 өрөө; B блок 3 өрөө',
        ].join('\n'));
    });

    it('caps the note length', () => {
        const questions = Array.from({ length: 10 }, () => 'а'.repeat(500));
        expect(synclyLeadNotes(parse({ questions })).length).toBeLessThanOrEqual(2000);
    });
});
