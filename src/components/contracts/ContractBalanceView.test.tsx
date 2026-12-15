import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BalanceTotalText, ContractBalanceBreakdown, ContractBalanceLines } from './ContractBalanceView';
import { contractBalance, sumBalances } from '@/lib/contracts/balance';
import { effectiveCashReport } from '@/lib/finance/cash-report';

const TODAY = '2026-12-15';
const report = effectiveCashReport([{
    id: 'f1', sequence: 1, periodFrom: '2026-12-01', periodTo: '2026-12-14', fileName: null, createdAt: '', createdByName: null, rowCount: 1, total: 50_000_000,
    rows: [{ row: 2, date: '2026-12-04', amount: 50_000_000, contractId: 'c1', customer: null, registration: null, description: null, match: 'number' }],
}], { from: '2026-11-14', to: TODAY }, TODAY);

describe('ContractBalanceView', () => {
    it('shows the ERP paid amount with its date, the cash after it, and an upper-bound balance', () => {
        const balance = contractBalance({ contractId: 'c1', total: 300_000_000, hub: { asOf: '2026-11-13', cash: 100_000_000, barter: 20_000_000 }, cash: report, today: TODAY });
        const { container } = render(<ContractBalanceLines balance={balance} paid={null} />);
        expect(container.textContent).toContain('Төлсөн (ERP 2026.11.13)');
        expect(container.textContent).toContain('бартер');
        expect(container.textContent).toContain('Касс 2026.11.14–2026.12.14');
        expect(container.textContent).toMatch(/Үлдэгдэл: ≤ .*\(2026\.12\.14\)/);
    });

    it('says «—» (never 0₮) without a HUB paid amount, and «Илүү төлсөн» for an overpayment', () => {
        const unknown = contractBalance({ contractId: 'c1', total: 100, hub: null, cash: null, today: TODAY });
        const { container, rerender } = render(<ContractBalanceLines balance={unknown} paid={null} />);
        expect(container.textContent).toContain('Үлдэгдэл: —');
        expect(container.textContent).not.toContain('0₮');
        const over = contractBalance({ contractId: 'c1', total: 100, hub: { asOf: '2026-12-01', cash: 130, barter: null }, cash: 'hidden', today: TODAY });
        rerender(<ContractBalanceBreakdown balance={over} finance={false} />);
        expect(screen.getByText(/Илүү төлсөн/)).toBeTruthy();
        expect(container.textContent).toContain('санхүүгийн эрхтэй');
    });

    it('marks a person total with unknown contracts as incomplete', () => {
        const known = contractBalance({ contractId: 'a', total: 100, hub: { asOf: '2026-12-01', cash: 40, barter: null }, cash: null, today: TODAY });
        const unknown = contractBalance({ contractId: 'b', total: 100, hub: null, cash: null, today: TODAY });
        const { container } = render(<BalanceTotalText total={sumBalances([known, unknown])} />);
        expect(container.textContent).toMatch(/60.*\+$/);
        const empty = render(<BalanceTotalText total={sumBalances([unknown])} />);
        expect(empty.container.textContent).toBe('—');
    });
});
