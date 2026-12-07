'use client';

import { useState, useEffect, useRef } from 'react';
import { Plus, Trash2, Save, Loader2, X, Check, AlertCircle, Lock } from 'lucide-react';
import { ALL_MODULES, DATA_SCOPES, DATA_SCOPE_LABELS, MODULE_LABELS, MODULE_LEVELS, MODULE_LEVEL_LABELS } from '@/lib/rbac';
import { confirmToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/Dialog';
import { PageHeader } from '@/components/dashboard/PageHeader';

interface Role {
    id: string;
    name: string;
    display_name: string;
    display_name_mn: string;
    description: string | null;
    can_write: boolean;
    can_delete: boolean;
    can_access_admin: boolean;
    is_system: boolean;
    data_scope?: string | null;
    role_permissions: { id: string; module: string; level?: string | null }[];
}

export default function RolesPage() {
    const [roles, setRoles] = useState<Role[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState<string[]>([]);
    const pendingRoles = useRef(new Set<string>());
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);
    /** Migration 20261207120000 хэрэглэгдсэн эсэх: үгүй бол түвшин, өгөгдлийн хүрээг тохируулахгүй. */
    const [levelsAvailable, setLevelsAvailable] = useState(false);

    // New role dialog
    const [showCreate, setShowCreate] = useState(false);
    const [newRole, setNewRole] = useState({
        name: '', display_name: '', display_name_mn: '', description: '',
        can_write: false, can_delete: false, can_access_admin: false,
        modules: ['dashboard'] as string[],
    });

    useEffect(() => { fetchRoles(); }, []);

    async function fetchRoles() {
        try {
            const res = await fetch('/api/admin/roles');
            const data = await res.json();
            if (res.ok) {
                setRoles(data.roles || []);
                setLevelsAvailable(!!data.levelsAvailable);
            } else {
                setError(data.error || 'Дүрүүд ачаалахад алдаа гарлаа');
            }
        } catch { setError('Сүлжээний алдаа'); }
        finally { setLoading(false); }
    }

    function startSaving(roleId: string) {
        if (pendingRoles.current.has(roleId)) return false;
        pendingRoles.current.add(roleId);
        setSaving(prev => [...prev, roleId]);
        return true;
    }

    function stopSaving(roleId: string) {
        pendingRoles.current.delete(roleId);
        setSaving(prev => prev.filter(id => id !== roleId));
    }

    async function updateRole(roleId: string, changes: Record<string, boolean | string | null | string[] | Record<string, string | null>>) {
        if (!startSaving(roleId)) return;
        try {
            const res = await fetch(`/api/admin/roles/${roleId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(changes),
            });
            const data = await res.json();
            if (res.ok) {
                if (data.role?.id !== roleId) throw new Error('Дүрийн хариу буруу байна');
                setRoles(prev => prev.map(r => r.id === roleId ? data.role : r));
            } else {
                setError(data.error || 'Дүр шинэчлэгдсэнгүй');
            }
        } catch { setError('Шинэчлэхэд алдаа гарлаа'); }
        finally { stopSaving(roleId); }
    }

    async function toggleModule(roleId: string, module: string) {
        const role = roles.find(r => r.id === roleId);
        if (!role) return;
        const currentModules = role.role_permissions.map(rp => rp.module)
            .filter(m => (ALL_MODULES as readonly string[]).includes(m));
        await updateRole(roleId, { modules: currentModules.includes(module)
            ? currentModules.filter(m => m !== module)
            : [...currentModules, module] });
    }

    /** Модулийн түвшний даралт: '' = дүрийн «Бичих / Устгах» тугаар. */
    async function setModuleLevel(roleId: string, module: string, level: string) {
        await updateRole(roleId, { levels: { [module]: level || null } });
    }

    async function setDataScope(roleId: string, scope: string) {
        await updateRole(roleId, { data_scope: scope || null });
    }

    async function updateRoleField(roleId: string, field: string, value: boolean) {
        await updateRole(roleId, { [field]: value });
    }

    async function createRole() {
        if (!newRole.name || !newRole.display_name || !newRole.display_name_mn) {
            setError('Бүх талбарыг бөглөнө үү');
            return;
        }

        if (!startSaving('new')) return;
        try {
            const res = await fetch('/api/admin/roles', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(newRole),
            });
            const data = await res.json();
            if (res.ok) {
                setRoles(prev => [...prev, data.role]);
                setShowCreate(false);
                setNewRole({
                    name: '', display_name: '', display_name_mn: '', description: '',
                    can_write: false, can_delete: false, can_access_admin: false,
                    modules: ['dashboard'],
                });
                setSuccess('Дүр амжилттай үүсгэлээ');
                setTimeout(() => setSuccess(null), 3000);
            } else {
                setError(data.error || 'Үүсгэхэд алдаа гарлаа');
            }
        } catch { setError('Сүлжээний алдаа'); }
        finally { stopSaving('new'); }
    }

    async function deleteRole(roleId: string) {
        const ok = await confirmToast({
            title: 'Энэ дүрийг устгах уу?',
            description: 'Энэ үйлдлийг буцаах боломжгүй.',
            confirmLabel: 'Устгах',
            destructive: true,
        });
        if (!ok || !startSaving(roleId)) return;
        try {
            const res = await fetch(`/api/admin/roles/${roleId}`, { method: 'DELETE' });
            if (res.ok) {
                setRoles(prev => prev.filter(r => r.id !== roleId));
                setSuccess('Дүр устгагдлаа');
                setTimeout(() => setSuccess(null), 3000);
            } else {
                const data = await res.json();
                setError(data.error || 'Устгахад алдаа гарлаа');
            }
        } catch { setError('Сүлжээний алдаа'); }
        finally { stopSaving(roleId); }
    }

    const header = (
        <PageHeader
            title="Дүрүүд удирдах"
            subtitle="Дүр (role) тус бүрт module хандалтын зөвшөөрөл тохируулна"
            primaryAction={<Button onClick={() => setShowCreate(true)} disabled={loading}><Plus />Шинэ дүр</Button>}
        />
    );

    if (loading) {
        return (
            <div>
                {header}
                <div className="flex items-center justify-center h-64">
                    <Loader2 className="w-8 h-8 animate-spin text-brand-strong" />
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {header}
            <p className="mb-4 max-w-3xl text-sm text-muted-foreground">
                Модулийг чеклэвэл дүр тэр хэсгийг харна. Доорх сонголтоор модуль тус бүрт «Харах / Засах / Устгах» түвшин өгч болно; «Дүрээр» бол
                «Бичих эрх», «Устгах эрх» мөрийн тохиргоо үйлчилнэ. «Өгөгдлийн хүрээ»: «Зөвхөн өөрийн» = өөрт оноосон лид, хувийн тайлан
                (менежерийн бүртгэлд акаунтаараа холбогдсон байх ёстой); «Төслийн бүх» = төслийн бүх өгөгдөл. Хэрэглэгч дээрх бодит үр дүнг Хэрэглэгчид → «Эрх»-ээс шалгана.
                {!levelsAvailable && ' Түвшин, өгөгдлийн хүрээг тохируулахын тулд өгөгдлийн сангийн шинэчлэл (20261207120000) хэрэгтэй.'}
            </p>

            {/* Alerts */}
            {error && (
                <div className="p-4 bg-status-danger-soft border border-status-danger/30 rounded-xl text-status-danger flex items-center justify-between">
                    <div className="flex items-center gap-2"><AlertCircle className="w-5 h-5" />{error}</div>
                    <button onClick={() => setError(null)}><X className="w-4 h-4" /></button>
                </div>
            )}
            {success && (
                <div className="p-4 bg-status-success-soft border border-status-success/30 rounded-xl text-status-success flex items-center gap-2">
                    <Check className="w-5 h-5" />{success}
                </div>
            )}

            {/* Permissions Grid */}
            <div className="bg-surface rounded-xl border border-border overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full">
                        <thead className="bg-surface-2/40 border-b border-border">
                            <tr>
                                <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider sticky left-0 bg-surface-2/40 min-w-[180px]">
                                    Модуль
                                </th>
                                {roles.map(role => (
                                    <th key={role.id} className="text-center px-3 py-3 min-w-[120px]">
                                        <div className="flex flex-col items-center gap-1">
                                            <span className="text-sm font-semibold text-foreground">
                                                {role.display_name_mn}
                                            </span>
                                            <span className="text-[10px] text-muted-foreground/70 font-mono">
                                                {role.name}
                                            </span>
                                            {role.is_system && (
                                                <Lock className="w-3 h-3 text-muted-foreground/70" />
                                            )}
                                        </div>
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                            {ALL_MODULES.map(module => {
                                const label = MODULE_LABELS[module];
                                return (
                                    <tr key={module} className="hover:bg-surface-2/40">
                                        <td className="px-4 py-3 sticky left-0 bg-surface">
                                            <div>
                                                <p className="text-sm font-medium text-foreground">{label?.mn || module}</p>
                                                <p className="text-[11px] text-muted-foreground/70">{module}</p>
                                            </div>
                                        </td>
                                        {roles.map(role => {
                                            const hasModule = role.role_permissions.some(rp => rp.module === module);
                                            const isSaving = saving.includes(role.id);
                                            return (
                                                <td key={role.id} className="text-center px-3 py-3">
                                                    <button
                                                        onClick={() => toggleModule(role.id, module)}
                                                        disabled={isSaving}
                                                        className={`w-8 h-8 rounded-lg border-2 flex items-center justify-center transition-all ${
                                                            hasModule
                                                                ? 'bg-status-success border-transparent text-background'
                                                                : 'bg-surface border-border text-muted-2 hover:border-border-strong'
                                                        } ${isSaving ? 'opacity-50' : ''}`}
                                                    >
                                                        {isSaving ? (
                                                            <Loader2 className="w-4 h-4 animate-spin" />
                                                        ) : hasModule ? (
                                                            <Check className="w-4 h-4" />
                                                        ) : null}
                                                    </button>
                                                    {hasModule && levelsAvailable && role.name !== 'super_admin' && (
                                                        <select
                                                            aria-label={`${role.display_name_mn}: ${label?.mn || module} түвшин`}
                                                            value={role.role_permissions.find(rp => rp.module === module)?.level || ''}
                                                            disabled={isSaving}
                                                            onChange={event => setModuleLevel(role.id, module, event.target.value)}
                                                            className="mx-auto mt-1 block rounded border border-control bg-surface px-1 py-0.5 text-xs text-foreground disabled:opacity-50"
                                                        >
                                                            <option value="">Дүрээр</option>
                                                            {MODULE_LEVELS.map(level => <option key={level} value={level}>{MODULE_LEVEL_LABELS[level]}</option>)}
                                                        </select>
                                                    )}
                                                </td>
                                            );
                                        })}
                                    </tr>
                                );
                            })}
                            {/* Divider */}
                            <tr className="bg-surface-2/40">
                                <td className="px-4 py-2 text-xs font-bold text-muted-foreground uppercase sticky left-0 bg-surface-2/40">
                                    Эрхүүд
                                </td>
                                {roles.map(role => (
                                    <td key={role.id} className="px-3 py-2" />
                                ))}
                            </tr>
                            {/* canWrite */}
                            <tr className="hover:bg-surface-2/40">
                                <td className="px-4 py-3 sticky left-0 bg-surface">
                                    <p className="text-sm font-medium text-foreground">Бичих эрх</p>
                                    <p className="text-[11px] text-muted-foreground/70">Бүртгэл үүсгэх, засах — модулийн түвшин «Дүрээр» үед</p>
                                </td>
                                {roles.map(role => (
                                    <td key={role.id} className="text-center px-3 py-3">
                                        <button
                                            onClick={() => updateRoleField(role.id, 'can_write', !role.can_write)}
                                            disabled={saving.includes(role.id)}
                                            className={`w-8 h-8 rounded-lg border-2 flex items-center justify-center transition-all ${
                                                role.can_write
                                                    ? 'bg-status-info border-transparent text-background'
                                                    : 'bg-surface border-border text-muted-2 hover:border-border-strong'
                                            }`}
                                        >
                                            {role.can_write && <Check className="w-4 h-4" />}
                                        </button>
                                    </td>
                                ))}
                            </tr>
                            {/* canDelete */}
                            <tr className="hover:bg-surface-2/40">
                                <td className="px-4 py-3 sticky left-0 bg-surface">
                                    <p className="text-sm font-medium text-foreground">Устгах эрх</p>
                                    <p className="text-[11px] text-muted-foreground/70">Бүртгэл устгах — модулийн түвшин «Дүрээр» үед</p>
                                </td>
                                {roles.map(role => (
                                    <td key={role.id} className="text-center px-3 py-3">
                                        <button
                                            onClick={() => updateRoleField(role.id, 'can_delete', !role.can_delete)}
                                            disabled={saving.includes(role.id)}
                                            className={`w-8 h-8 rounded-lg border-2 flex items-center justify-center transition-all ${
                                                role.can_delete
                                                    ? 'bg-status-danger border-transparent text-background'
                                                    : 'bg-surface border-border text-muted-2 hover:border-border-strong'
                                            }`}
                                        >
                                            {role.can_delete && <Check className="w-4 h-4" />}
                                        </button>
                                    </td>
                                ))}
                            </tr>
                            {/* data scope */}
                            <tr className="hover:bg-surface-2/40">
                                <td className="px-4 py-3 sticky left-0 bg-surface">
                                    <p className="text-sm font-medium text-foreground">Өгөгдлийн хүрээ</p>
                                    <p className="text-xs text-muted-foreground">Лид, уулзалт, тайланд хэний өгөгдлийг харах</p>
                                </td>
                                {roles.map(role => (
                                    <td key={role.id} className="text-center px-3 py-3">
                                        {role.name === 'super_admin' || role.name === 'admin'
                                            ? <span className="text-xs text-muted-foreground">Хязгааргүй</span>
                                            : <select
                                                aria-label={`${role.display_name_mn}: өгөгдлийн хүрээ`}
                                                value={role.data_scope || ''}
                                                disabled={!levelsAvailable || saving.includes(role.id)}
                                                onChange={event => setDataScope(role.id, event.target.value)}
                                                className="rounded border border-control bg-surface px-1 py-1 text-xs text-foreground disabled:opacity-50"
                                            >
                                                <option value="">Хуучин дүрэм</option>
                                                {DATA_SCOPES.map(scope => <option key={scope} value={scope}>{DATA_SCOPE_LABELS[scope]}</option>)}
                                            </select>}
                                    </td>
                                ))}
                            </tr>
                            {/* canAccessAdmin */}
                            <tr className="hover:bg-surface-2/40">
                                <td className="px-4 py-3 sticky left-0 bg-surface">
                                    <p className="text-sm font-medium text-foreground">AI аудитын хандалт</p>
                                    <p className="text-[11px] text-muted-foreground/70">Админ самбар зөвхөн super_admin-д нээлттэй</p>
                                </td>
                                {roles.map(role => (
                                    <td key={role.id} className="text-center px-3 py-3">
                                        <button
                                            onClick={() => updateRoleField(role.id, 'can_access_admin', !role.can_access_admin)}
                                            disabled={saving.includes(role.id)}
                                            className={`w-8 h-8 rounded-lg border-2 flex items-center justify-center transition-all ${
                                                role.can_access_admin
                                                    ? 'bg-brand border-transparent text-brand-fg'
                                                    : 'bg-surface border-border text-muted-2 hover:border-border-strong'
                                            }`}
                                        >
                                            {role.can_access_admin && <Check className="w-4 h-4" />}
                                        </button>
                                    </td>
                                ))}
                            </tr>
                            {/* Delete row */}
                            <tr className="bg-surface-2/40">
                                <td className="px-4 py-3 text-xs font-bold text-muted-foreground uppercase sticky left-0 bg-surface-2/40">
                                    Үйлдэл
                                </td>
                                {roles.map(role => (
                                    <td key={role.id} className="text-center px-3 py-3">
                                        {role.is_system ? (
                                            <span className="text-xs text-muted-foreground/70">Системийн</span>
                                        ) : (
                                            <button
                                                onClick={() => deleteRole(role.id)}
                                                disabled={saving.includes(role.id)}
                                                className="p-2 text-status-danger hover:text-status-danger hover:bg-status-danger-soft rounded-lg transition-colors"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        )}
                                    </td>
                                ))}
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Create Role Dialog */}
            {showCreate && (
                <Dialog open onOpenChange={open => { if (!open && !saving.includes('new')) setShowCreate(false); }}>
                    <DialogContent showCloseButton={false} className="bg-surface max-w-xl max-h-[calc(100vh-2rem)] overflow-y-auto p-0 gap-0 rounded-2xl">
                        <div className="flex items-center justify-between p-6 border-b border-border/60">
                            <DialogTitle className="text-lg font-bold text-foreground">Шинэ дүр үүсгэх</DialogTitle>
                            <button onClick={() => setShowCreate(false)} disabled={saving.includes('new')} aria-label="Хаах" className="p-2 hover:bg-surface-2 rounded-xl disabled:opacity-50">
                                <X className="w-5 h-5 text-muted-foreground" />
                            </button>
                        </div>
                        <DialogDescription className="sr-only">Шинэ дүрийн нэр, модулийн эрхийг тохируулах</DialogDescription>
                        <div className="p-6 space-y-4">
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-sm font-medium text-foreground mb-1">Код (English)</label>
                                    <input
                                        type="text"
                                        value={newRole.name}
                                        onChange={e => setNewRole(p => ({ ...p, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') }))}
                                        className="w-full px-3 py-2 border border-border-strong rounded-lg text-sm"
                                        placeholder="sales_agent"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-foreground mb-1">Нэр (English)</label>
                                    <input
                                        type="text"
                                        value={newRole.display_name}
                                        onChange={e => setNewRole(p => ({ ...p, display_name: e.target.value }))}
                                        className="w-full px-3 py-2 border border-border-strong rounded-lg text-sm"
                                        placeholder="Борлуулалтын менежер"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-foreground mb-1">Нэр (Монгол)</label>
                                    <input
                                        type="text"
                                        value={newRole.display_name_mn}
                                        onChange={e => setNewRole(p => ({ ...p, display_name_mn: e.target.value }))}
                                        className="w-full px-3 py-2 border border-border-strong rounded-lg text-sm"
                                        placeholder="Борлуулалтын ажилтан"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-foreground mb-1">Тайлбар</label>
                                    <input
                                        type="text"
                                        value={newRole.description}
                                        onChange={e => setNewRole(p => ({ ...p, description: e.target.value }))}
                                        className="w-full px-3 py-2 border border-border-strong rounded-lg text-sm"
                                        placeholder="Хандалтын тайлбар"
                                    />
                                </div>
                            </div>

                            {/* Module selection */}
                            <div>
                                <label className="block text-sm font-medium text-foreground mb-2">Модулийн зөвшөөрөл</label>
                                <div className="grid grid-cols-3 gap-2">
                                    {ALL_MODULES.map(module => {
                                        const label = MODULE_LABELS[module];
                                        const checked = newRole.modules.includes(module);
                                        return (
                                            <button
                                                key={module}
                                                type="button"
                                                onClick={() => {
                                                    setNewRole(p => ({
                                                        ...p,
                                                        modules: checked
                                                            ? p.modules.filter(m => m !== module)
                                                            : [...p.modules, module]
                                                    }));
                                                }}
                                                className={`px-3 py-2 rounded-lg text-xs font-medium border transition-all text-left ${
                                                    checked
                                                        ? 'bg-status-success-soft border-status-success/40 text-status-success'
                                                        : 'bg-surface border-border text-muted-foreground hover:border-border-strong'
                                                }`}
                                            >
                                                {label?.mn || module}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Permissions toggles */}
                            <div className="flex gap-4">
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={newRole.can_write}
                                        onChange={e => setNewRole(p => ({ ...p, can_write: e.target.checked }))}
                                        className="w-4 h-4 rounded border-border-strong text-brand-strong focus:ring-brand"
                                    />
                                    <span className="text-sm text-foreground">Бичих</span>
                                </label>
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={newRole.can_delete}
                                        onChange={e => setNewRole(p => ({ ...p, can_delete: e.target.checked }))}
                                        className="w-4 h-4 rounded border-border-strong text-status-danger focus:ring-ring"
                                    />
                                    <span className="text-sm text-foreground">Устгах</span>
                                </label>
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={newRole.can_access_admin}
                                        onChange={e => setNewRole(p => ({ ...p, can_access_admin: e.target.checked }))}
                                        className="w-4 h-4 rounded border-border-strong text-brand-strong focus:ring-brand"
                                    />
                                    <span className="text-sm text-foreground">AI аудитын хандалт</span>
                                </label>
                            </div>
                        </div>
                        <div className="flex justify-end gap-3 p-6 border-t border-border/60">
                            <button
                                onClick={() => setShowCreate(false)}
                                className="px-4 py-2 text-sm text-foreground bg-surface-2 rounded-lg hover:bg-surface-3"
                            >
                                Цуцлах
                            </button>
                            <button
                                onClick={createRole}
                                disabled={saving.includes('new')}
                                className="flex items-center gap-2 px-4 py-2 text-sm bg-brand text-brand-fg rounded-lg hover:bg-brand-hover disabled:opacity-50"
                            >
                                {saving.includes('new') ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                                Үүсгэх
                            </button>
                        </div>
                    </DialogContent>
                </Dialog>
            )}
        </div>
    );
}
