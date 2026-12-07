import { describe, expect, it } from 'vitest';
import { canDeleteModule, canWriteModule, moduleLevel, userCanWrite } from '@/lib/rbac';
import { dataScopeRule, isPersonalMode, reportViewerRule } from '@/lib/sales/manager-identity';
import { toolAccessDenial } from '@/lib/ai/tool-catalog';

const role = (over: Partial<Parameters<typeof canWriteModule>[0] & object> = {}) =>
    ({ modules: ['leads', 'contracts'], canWrite: true, canDelete: false, ...over });

describe('module levels', () => {
    it('without an override the role flags apply (today\'s behaviour)', () => {
        expect(canWriteModule(role(), 'leads')).toBe(true);
        expect(canDeleteModule(role(), 'leads')).toBe(false);
        expect(canWriteModule(role({ canWrite: false }), 'leads')).toBe(false);
        expect(canDeleteModule(role({ canWrite: false, canDelete: true }), 'leads')).toBe(true);
    });

    it('an override wins for that module only, in both directions', () => {
        const p = role({ levels: { contracts: 'read' } });
        expect(canWriteModule(p, 'contracts')).toBe(false);
        expect(canWriteModule(p, 'leads')).toBe(true);
        const q = role({ canWrite: false, levels: { leads: 'delete' } });
        expect(moduleLevel(q, 'leads')).toBe('delete');
        expect(canWriteModule(q, 'leads')).toBe(true);
        expect(moduleLevel(q, 'contracts')).toBe('read');
    });

    it('a level never grants a module the role lacks', () => {
        const p = role({ levels: { finance: 'delete' } });
        expect(canWriteModule(p, 'finance')).toBe(false);
        expect(moduleLevel(p, 'finance')).toBeNull();
        expect(canWriteModule(null, 'leads')).toBe(false);
        expect(userCanWrite({ role: 'super_admin', permissions: null }, 'finance')).toBe(true);
    });

    it('AI write tools follow the tool module level', () => {
        const base = { role: 'assistant', canWrite: true, canDelete: false, modules: ['leads', 'contracts'] };
        expect(toolAccessDenial('update_lead', base)).toBeNull();
        expect(toolAccessDenial('update_lead', { ...base, levels: { leads: 'read' } })).toContain('бичих');
        expect(toolAccessDenial('update_lead', { ...base, canWrite: false, levels: { leads: 'write' } })).toBeNull();
        expect(toolAccessDenial('update_lead', { ...base, canWrite: false })).toContain('бичих');
        expect(toolAccessDenial('set_sales_target', { ...base, levels: { leads: 'write' } })).toContain('super_admin');
    });
});

describe('data scope', () => {
    it('unset keeps the legacy rule', () => {
        expect(dataScopeRule('sales_manager').managerRole).toBe(true);
        expect(isPersonalMode('marketing', null, false)).toBe(false);
        expect(isPersonalMode('marketing', null, true)).toBe(true);
        expect(isPersonalMode('sales_manager', undefined, false)).toBe(true);
    });

    it('«own» makes any role personal; «project» never narrows, even for a roster match', () => {
        expect(isPersonalMode('assistant', 'own', false)).toBe(true);
        expect(isPersonalMode('assistant', 'project', true)).toBe(false);
        expect(isPersonalMode('sales_manager', 'project', true)).toBe(false);
        expect(reportViewerRule({ role: 'assistant', modules: ['reports'], isManager: true, dataScope: 'project' }))
            .toMatchObject({ personal: false, canViewTeam: true });
        expect(reportViewerRule({ role: 'assistant', modules: ['reports'], isManager: false, dataScope: 'own' }))
            .toMatchObject({ personal: true, canViewTeam: false });
    });

    it('admins are never restricted by a scope setting', () => {
        expect(isPersonalMode('admin', 'own', true)).toBe(false);
        expect(isPersonalMode('super_admin', 'own', true)).toBe(false);
    });
});
