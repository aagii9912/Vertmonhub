import { describe, expect, it } from 'vitest';
import { buildBuyers, buyerNameKey, filterBuyers, linkBuyerCustomers, summarizeBuyers, withBuyerBalances, type BuyerContractRow, type BuyerCustomerRow } from '../buyers';
import { contractBalance } from '@/lib/contracts/balance';

const row = (id: string, over: Partial<BuyerContractRow>): BuyerContractRow => ({ id, shop_id: 'mg', total_price: 100, contract_date: '2026-01-01', ...over });

describe('buyerNameKey', () => {
    it('ignores order, dots, case and spacing', () => {
        expect(buyerNameKey({ customer_name: 'Бат.Дорж' })).toBe(buyerNameKey({ customer_name: ' дорж  БАТ ' }));
        expect(buyerNameKey({ customer_name: null, customer_first_name: 'Бат', customer_last_name: 'Дорж' })).toBe('бат дорж');
        expect(buyerNameKey({ customer_name: ' ' })).toBeNull();
    });
});

describe('buildBuyers', () => {
    it('groups by registration across projects and counts only live contracts', () => {
        const { buyers, unidentified } = buildBuyers([
            row('1', { customer_name: 'Бат.Дорж', customer_registration: 'уу 90010112', total_price: 300 }),
            row('2', { shop_id: 'el', customer_name: 'Дорж Бат', customer_registration: 'УУ90010112', total_price: null, contract_date: '2026-03-01' }),
            row('3', { customer_name: 'Бат.Дорж', customer_registration: 'УУ90010112', contract_status: 'cancelled' }),
            row('4', { customer_name: 'Бат.Дорж', customer_registration: 'УУ90010112', contract_status: 'transferred' }),
            row('5', { customer_name: null }),
        ]);
        expect(unidentified).toBe(1);
        expect(buyers).toHaveLength(1);
        expect(buyers[0]).toMatchObject({
            matchedBy: 'registration', units: 2, cancelled: 1, moved: 1, totalValue: 300, valueMissing: 1,
            firstDate: '2026-01-01', lastDate: '2026-03-01', name: 'Дорж Бат',
            shops: [{ shopId: 'el', units: 1 }, { shopId: 'mg', units: 1 }],
        });
        expect(summarizeBuyers(buyers, unidentified)).toEqual({ buyers: 1, repeatBuyers: 1, units: 2, multiProject: 1, unidentified: 1 });
    });

    it('joins a name-only contract to the one registered person of that name, never to one of several', () => {
        const single = buildBuyers([
            row('1', { customer_name: 'Сараа.Болд', customer_registration: 'АА11111111' }),
            row('2', { customer_name: 'Болд Сараа' }),
        ]).buyers;
        expect(single).toHaveLength(1);
        expect(single[0].units).toBe(2);

        const ambiguous = buildBuyers([
            row('1', { customer_name: 'Сараа.Болд', customer_registration: 'АА11111111' }),
            row('2', { customer_name: 'Сараа.Болд', customer_registration: 'ББ22222222' }),
            row('3', { customer_name: 'Сараа.Болд' }),
        ]).buyers;
        expect(ambiguous.map(buyer => [buyer.matchedBy, buyer.units])).toEqual(expect.arrayContaining([['registration', 1], ['registration', 1], ['name', 1]]));
        expect(ambiguous).toHaveLength(3);
    });

    it('does not merge different people who share a phone', () => {
        const { buyers } = buildBuyers([
            row('1', { customer_name: 'Нараа.Д', customer_phone: '9911-2233' }),
            row('2', { customer_name: 'Туяа.Д', customer_phone: '99112233' }),
        ]);
        expect(buyers).toHaveLength(2);
        expect(buyers[0].phones).toEqual(['99112233']);
    });

    it('keeps a person with only cancelled contracts out of the buyer count', () => {
        const { buyers } = buildBuyers([row('1', { customer_name: 'Ганаа', contract_status: 'cancelled' })]);
        expect(buyers[0].units).toBe(0);
        expect(summarizeBuyers(buyers, 0).buyers).toBe(0);
    });
});

describe('filterBuyers', () => {
    const { buyers } = buildBuyers([
        row('1', { customer_name: 'Бат.Дорж', customer_phone: '99112233', contract_number: 'MG-001' }),
        row('2', { customer_name: 'Бат.Дорж', shop_id: 'el' }),
        row('3', { customer_name: 'Сараа.Болд' }),
    ]);
    it('searches name, phone and contract number, and filters by project and unit count', () => {
        expect(filterBuyers(buyers, { search: 'сараа' })).toHaveLength(1);
        expect(filterBuyers(buyers, { search: '9911' })[0].name).toBe('Бат.Дорж');
        expect(filterBuyers(buyers, { search: 'mg-001' })).toHaveLength(1);
        expect(filterBuyers(buyers, { shopId: 'el' })).toHaveLength(1);
        expect(filterBuyers(buyers, { minUnits: 2 })).toHaveLength(1);
        expect(filterBuyers(buyers, {})).toHaveLength(2);
    });
});

describe('linkBuyerCustomers', () => {
    const { buyers } = buildBuyers([
        row('1', { customer_name: 'Бат.Дорж', customer_registration: 'УУ90010112', customer_phone: '99112233' }),
        row('2', { customer_name: 'Сараа.Болд', customer_registration: 'АА11111111', customer_phone: '88001122' }),
        row('3', { customer_name: 'Туяа.Болд', customer_phone: '88001122' }),
        row('4', { customer_name: 'Ганаа.Пүрэв' }),
    ]);
    const link = (customer: Partial<BuyerCustomerRow>) => linkBuyerCustomers(buyers, [{ id: 'k', shop_id: 'mg', ...customer }])[0];

    it('links by registration number first, whatever the name or phone says', () => {
        expect(link({ name: 'Өөр Нэр', phone: '88001122', registration_number: 'УУ90010112' })).toMatchObject({ buyerKey: 'rd:УУ90010112', by: 'registration' });
    });

    it('links by phone, using the name when a number is shared', () => {
        expect(link({ name: 'Bat', phone: '+976 9911-2233' })).toMatchObject({ buyerKey: 'rd:УУ90010112', by: 'phone' });
        expect(link({ name: 'Болд Туяа', phone_normalized: '88001122' })).toMatchObject({ by: 'phone', buyerKey: 'name:болд туяа' });
        expect(link({ name: 'Хэн нэгэн', phone_normalized: '88001122' })).toBeUndefined();
    });

    it('links by a unique full name, never by a single word or against another registration', () => {
        expect(link({ name: 'Пүрэв Ганаа' })).toMatchObject({ buyerKey: 'name:ганаа пүрэв', by: 'name' });
        expect(link({ name: 'Ганаа' })).toBeUndefined();
        expect(link({ name: 'Бат.Дорж', registration_number: 'ЗЗ99999999' })).toBeUndefined();
    });
});

describe('withBuyerBalances', () => {
    it('attaches each contract balance and sums only live contracts per buyer', () => {
        const { buyers } = buildBuyers([
            row('1', { customer_registration: 'УБ90010101', customer_name: 'Бат.Дорж' }),
            row('2', { customer_registration: 'УБ90010101', customer_name: 'Бат.Дорж' }),
            row('3', { customer_registration: 'УБ90010101', customer_name: 'Бат.Дорж', contract_status: 'cancelled' }),
        ]);
        const balance = (id: string, paid: number | null) => contractBalance({ contractId: id, total: 100, hub: paid === null ? null : { asOf: '2026-12-01', cash: paid, barter: null }, cash: null, today: '2026-12-15' });
        const [buyer] = withBuyerBalances(buyers, new Map([['1', balance('1', 40)], ['2', balance('2', null)], ['3', balance('3', 0)]]));
        expect(buyer.contracts.find(contract => contract.id === '1')?.balance?.remaining).toBe(60);
        expect(buyer.balance).toMatchObject({ remaining: 60, known: 1, unknown: 1 });
    });
});
