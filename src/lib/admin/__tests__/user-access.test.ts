import { describe, expect, it } from 'vitest';
import { buildUserAccess, type UserAccessInput } from '../user-access';
import type { RolePermissions } from '@/lib/rbac';
import { dailyReportViewerRule } from '@/lib/sales/manager-identity';

const perms = (modules: string[], canWrite = true): RolePermissions => ({
    modules, canWrite, canDelete: false, canAccessAdmin: false, displayName: 'Role', displayNameMN: 'Дүр',
});
const U = '11111111-1111-4111-8111-111111111111';
const project = (roster: UserAccessInput['projects'][number]['roster'], registered: string[] = []) =>
    ({ shopId: 's1', name: 'Elysium', isOwner: false, roster, registeredManagers: registered });
const build = (over: Partial<UserAccessInput>) => buildUserAccess({
    userId: U, fullName: 'Идэрболд', role: 'sales_manager', permissions: perms(['dashboard', 'leads']), projects: [project([])], ...over,
});

describe('dailyReportViewerRule', () => {
    it('gives a non-roster user with the grant the team view, and leaves others unchanged', () => {
        expect(dailyReportViewerRule({ personal: true, canViewTeam: false }, { ownManager: null, modules: ['daily-report'] }))
            .toEqual({ personal: false, canViewTeam: true, ownManager: null, preparer: true });
        expect(dailyReportViewerRule({ personal: true, canViewTeam: false }, { ownManager: null, modules: ['dashboard'] }))
            .toEqual({ personal: true, canViewTeam: false, ownManager: null, preparer: false });
        expect(dailyReportViewerRule({ personal: true, canViewTeam: false }, { ownManager: 'Бат', modules: ['daily-report'] }))
            .toEqual({ personal: true, canViewTeam: true, ownManager: 'Бат', preparer: false });
    });
});

describe('buildUserAccess', () => {
    it('registered linked manager: own leads, prepares the daily report', () => {
        const access = build({ projects: [project([{ name: 'Идэрболд', user_id: U, is_active: true }], ['Идэрболд'])] });
        const [p] = access.projects;
        expect(p.leadScope).toBe('own');
        expect(p.dailyReport).toMatchObject({ view: true, prepare: true });
        expect(p.issues).toEqual([]);
    });

    it('sales manager without a roster link is blocked and told why', () => {
        const [p] = build({}).projects;
        expect(p.leadScope).toBe('blocked');
        expect(p.dailyReport.prepare).toBe(false);
        expect(p.issues).toHaveLength(1);
    });

    it('name-matched row without the account does not grant access', () => {
        const [p] = build({ projects: [project([{ name: 'Идэрболд', user_id: null, is_active: true }], ['Идэрболд'])] }).projects;
        expect(p.leadScope).toBe('blocked');
        expect(p.roster).toMatchObject({ linked: false });
        expect(p.dailyReport.prepare).toBe(false);
    });

    it('linked but not registered in the project: no leads, no daily report', () => {
        const [p] = build({ projects: [project([{ name: 'Идэрболд', user_id: U, is_active: true }])] }).projects;
        expect(p.leadScope).toBe('blocked');
        expect(p.dailyReport.view).toBe(false);
    });

    it('«Өдрийн тайлан бэлтгэх» grant lets a non-manager prepare it without team reports', () => {
        const [p] = build({ role: 'assistant', permissions: perms(['dashboard', 'daily-report']) }).projects;
        expect(p.dailyReport).toMatchObject({ view: true, prepare: true });
        expect(p.teamReports).toBe(false);
        expect(p.leadScope).toBe('all');
    });

    it('the grant without write access only views; without dashboard it does nothing', () => {
        expect(build({ role: 'assistant', permissions: perms(['dashboard', 'daily-report'], false) }).projects[0].dailyReport)
            .toMatchObject({ view: true, prepare: false });
        expect(build({ role: 'assistant', permissions: perms(['daily-report']) }).projects[0].dailyReport)
            .toMatchObject({ view: false, prepare: false });
    });

    it('module level and data scope settings are reflected', () => {
        const readOnlyBoard = build({ role: 'assistant', permissions: { ...perms(['dashboard', 'daily-report']), levels: { dashboard: 'read' } } });
        expect(readOnlyBoard.projects[0].dailyReport).toMatchObject({ view: true, prepare: false });
        const own = build({ role: 'assistant', permissions: { ...perms(['dashboard', 'leads']), dataScope: 'own' } });
        expect(own.projects[0].leadScope).toBe('blocked');
        const whole = build({
            permissions: { ...perms(['dashboard', 'leads', 'reports']), dataScope: 'project' },
            projects: [project([{ name: 'Идэрболд', user_id: U, is_active: true }], ['Идэрболд'])],
        });
        expect(whole.projects[0]).toMatchObject({ leadScope: 'all', teamReports: true });
    });

    it('missing role denies everything; super_admin has everything', () => {
        const missing = build({ role: 'ghost', permissions: null });
        expect(missing.roleMissing).toBe(true);
        expect(missing.modules.every(item => item.level === 'none')).toBe(true);
        const root = build({ role: 'super_admin', permissions: null });
        expect(root.modules.every(item => item.level === 'delete')).toBe(true);
        expect(root.projects[0]).toMatchObject({ leadScope: 'all', teamReports: true });
        expect(root.projects[0].dailyReport.prepare).toBe(true);
    });
});
