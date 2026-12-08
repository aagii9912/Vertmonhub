import { describe, expect, it } from 'vitest';
import { contractChannelLabel, contractStatusLabel, isContractChannel, isMissingContractChannel, parseContractChannel } from '../labels';

describe('contractStatusLabel', () => {
    it('labels every stored contract status, including transferred units', () => {
        expect(contractStatusLabel('active')).toBe('Идэвхтэй');
        expect(contractStatusLabel('closed')).toBe('Хаагдсан');
        expect(contractStatusLabel('cancelled')).toBe('Цуцалсан');
        expect(contractStatusLabel('transferred')).toBe('Тоот шилжсэн');
        expect(contractStatusLabel(null)).toBe('—');
    });
});

describe('«Суваг» (contract_channel)', () => {
    it('reads Бартер / Пропертис case- and whitespace-insensitively (also the stored keys), empty as null, anything else as unknown', () => {
        expect(parseContractChannel('Бартер')).toBe('barter');
        expect(parseContractChannel('  пропертис ')).toBe('properties');
        expect(parseContractChannel('ПРОПЕРТИС')).toBe('properties');
        expect(parseContractChannel('barter')).toBe('barter');
        expect(parseContractChannel('')).toBeNull();
        expect(parseContractChannel('   ')).toBeNull();
        expect(parseContractChannel(null)).toBeNull();
        expect(parseContractChannel('Онлайн')).toBeUndefined();
        expect(parseContractChannel('Бартер гэрээ')).toBeUndefined();
    });

    it('labels only the two stored keys; anything else (NULL, missing column, legacy text) has no label', () => {
        expect(contractChannelLabel('barter')).toBe('Бартер');
        expect(contractChannelLabel('properties')).toBe('Пропертис');
        expect(contractChannelLabel(null)).toBeNull();
        expect(contractChannelLabel(undefined)).toBeNull();
        expect(contractChannelLabel('Бартер')).toBeNull();
        expect(contractChannelLabel('toString')).toBeNull();
        expect(isContractChannel('properties')).toBe(true);
        expect(isContractChannel('none')).toBe(false);
    });

    it('recognises the column-missing errors (PostgREST code or a code-less fetchAllRows message), nothing else', () => {
        expect(isMissingContractChannel({ code: '42703', message: 'column property_contracts.contract_channel does not exist' })).toBe(true);
        expect(isMissingContractChannel({ code: 'PGRST204', message: "Could not find the 'contract_channel' column of 'property_contracts' in the schema cache" })).toBe(true);
        expect(isMissingContractChannel({ message: 'column property_contracts.contract_channel does not exist' })).toBe(true);
        expect(isMissingContractChannel({ code: '42703', message: 'column property_contracts.other does not exist' })).toBe(false);
        expect(isMissingContractChannel({ code: '57014', message: 'canceling statement due to statement timeout' })).toBe(false);
        expect(isMissingContractChannel(null)).toBe(false);
    });
});
