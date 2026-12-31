import React, { useEffect, useState } from 'react';
import {
  Check,
  Download,
  Monitor,
  Moon,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { useTheme } from '../context/ThemeContext';
import {
  ACCENT_PRESETS,
  BACKGROUND_PRESETS,
  type DensityMode,
  type MotionMode,
  type SidebarMode,
  type TextScale,
  type ThemeMode,
} from '../lib/theme';
import { createOrgRecord, triggerFileDownload, updateOrgRecord } from '../lib/db';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db, getFriendlyError } from '../lib/firebase';
import { ALL_MODULES, CURRENCIES, INDUSTRIES, isOrgAdmin, ROLE_PERMISSION_TEMPLATES } from '../lib/permissions';
import type { AccessLevel, OrgMember, OrgRole, PermissionsMap } from '../lib/types';
import {
  Button,
  EmptyState,
  Field,
  inputClass,
  Modal,
  PageHeader,
  StatusText,
  TabBar,
  TableShell,
  textareaClass,
  useToast,
} from '../components/ui';

type SettingsTab = 'appearance' | 'org' | 'users' | 'roles' | 'audit' | 'security';

export function SettingsView() {
  const { organization, member, data, refreshWorkspace } = useWorkspace();
  const { prefs, resolvedTheme, effectiveBackground, syncState, updatePrefs, resetPrefs } = useTheme();
  const { notify } = useToast();
  const orgId = organization!.id;
  const admin = isOrgAdmin(member);

  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [busy, setBusy] = useState(false);

  const [orgForm, setOrgForm] = useState({
    name: organization?.name || '',
    industry: organization?.industry || INDUSTRIES[0],
    currency: organization?.currency || 'USD',
    fiscalYearStart: organization?.fiscalYearStart || 1,
    taxRate: String(organization?.taxRate ?? 0),
  });

  useEffect(() => {
    if (!organization) return;
    setOrgForm({
      name: organization.name || '',
      industry: organization.industry || INDUSTRIES[0],
      currency: organization.currency || 'USD',
      fiscalYearStart: organization.fiscalYearStart || 1,
      taxRate: String(organization.taxRate ?? 0),
    });
  }, [organization]);

  const [roleModal, setRoleModal] = useState(false);
  const [roleForm, setRoleForm] = useState({
    name: '',
    description: '',
    permissions: { ...ROLE_PERMISSION_TEMPLATES.employee } as PermissionsMap,
  });

  const saveOrgSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!admin) return;
    setBusy(true);
    const path = `organizations/${orgId}`;
    try {
      await updateDoc(doc(db, path), {
        name: orgForm.name.trim().slice(0, 140),
        industry: orgForm.industry.trim().slice(0, 80),
        currency: orgForm.currency.toUpperCase().slice(0, 3),
        fiscalYearStart: Number(orgForm.fiscalYearStart) || 1,
        taxRate: Math.max(0, Math.min(100, Number(orgForm.taxRate) || 0)),
        updatedAt: serverTimestamp(),
      });
      notify('Organization settings updated.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateMemberRole = async (m: OrgMember, role: OrgRole) => {
    if (!admin || m.uid === member?.uid) return;
    const perms = role === 'custom' ? m.permissions : ROLE_PERMISSION_TEMPLATES[role];
    try {
      await updateOrgRecord(
        orgId,
        'members',
        m.id,
        { role, permissions: perms },
        { module: 'settings', auditSummary: `Updated role for ${m.email} to ${role}` },
      );
      notify(`Updated ${m.displayName}'s role.`);
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    }
  };

  const saveCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!admin) return;
    setBusy(true);
    try {
      await createOrgRecord(
        orgId,
        'roles',
        {
          name: roleForm.name.trim(),
          description: roleForm.description.trim(),
          permissions: roleForm.permissions,
        },
        { idPrefix: 'role', module: 'settings', auditSummary: `Created custom role "${roleForm.name}"` },
      );
      setRoleModal(false);
      setRoleForm({ name: '', description: '', permissions: { ...ROLE_PERMISSION_TEMPLATES.employee } });
      notify('Custom role created.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const exportFullBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      organization,
      data,
    };
    triggerFileDownload(
      `meridian-backup-${organization?.id}-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json',
    );
    notify('Full organization backup exported as JSON.');
  };

  const themeOptions: { id: ThemeMode; label: string; desc: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'light', label: 'Light', desc: 'Warm editorial paper surface', icon: Sun },
    { id: 'dark', label: 'Dark', desc: 'Rich charcoal low-glare workspace', icon: Moon },
    { id: 'system', label: 'System', desc: 'Follows your device preference', icon: Monitor },
  ];

  const densityOptions: { id: DensityMode; label: string; desc: string }[] = [
    { id: 'comfortable', label: 'Comfortable', desc: 'Balanced spacing for daily work' },
    { id: 'compact', label: 'Compact', desc: 'Tighter rows for data-heavy tables' },
    { id: 'spacious', label: 'Spacious', desc: 'Airy editorial layout breathing room' },
  ];

  const sidebarOptions: { id: SidebarMode; label: string; desc: string }[] = [
    { id: 'expanded', label: 'Expanded', desc: 'Always show navigation labels' },
    { id: 'collapsed', label: 'Collapsed', desc: 'Compact icon rail by default' },
    { id: 'remember', label: 'Remember', desc: 'Keep your last toggled state' },
  ];

  const scaleOptions: { id: TextScale; label: string; desc: string }[] = [
    { id: 'small', label: 'Small', desc: '14.5px base' },
    { id: 'standard', label: 'Standard', desc: '15.5px base' },
    { id: 'large', label: 'Large', desc: '16.5px base' },
  ];

  const motionOptions: { id: MotionMode; label: string; desc: string }[] = [
    { id: 'standard', label: 'Standard', desc: 'Subtle crisp transitions' },
    { id: 'reduced', label: 'Reduced', desc: 'Minimize motion and animation' },
  ];

  return (
    <div>
      <PageHeader
        title="Settings & Personalization"
        subtitle="Customize your personal workspace appearance and manage organization defaults, roles, and audit trail"
        actions={
          admin ? (
            <Button variant="secondary" size="sm" onClick={exportFullBackup}>
              <Download className="w-3.5 h-3.5" />
              Export Backup (JSON)
            </Button>
          ) : undefined
        }
      />

      <div className="mb-6">
        <TabBar
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'appearance', label: 'Appearance' },
            { id: 'org', label: 'Organization' },
            { id: 'users', label: 'Users & Roles', count: data.members.length },
            { id: 'roles', label: 'Custom Roles', count: data.roles.length },
            ...(admin ? [{ id: 'audit' as SettingsTab, label: 'Audit Trail', count: data.auditLogs.length }] : []),
            { id: 'security', label: 'Security' },
          ]}
        />
      </div>

      {tab === 'appearance' && (
        <div className="grid xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-8 space-y-5">
            {/* Sync Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-surface border border-line rounded-lg px-5 py-3.5">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-ink">Personal workspace preferences</p>
                <p className="text-xs text-ink-secondary mt-0.5">
                  Changes apply instantly and are isolated to your account ({member?.email || 'current user'}).
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs font-medium text-ink-secondary">
                  {syncState === 'synced'
                    ? 'Synced to profile'
                    : syncState === 'syncing'
                      ? 'Syncing...'
                      : 'Saved locally'}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    resetPrefs();
                    notify('Appearance preferences reset to defaults.', 'info');
                  }}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset defaults
                </Button>
              </div>
            </div>

            {/* Theme Mode */}
            <section className="bg-surface border border-line rounded-lg p-5 space-y-4">
              <div>
                <h2 className="font-display text-[15px] font-semibold text-ink">Theme Mode</h2>
                <p className="text-xs text-ink-secondary mt-0.5">Choose between warm light paper, deep charcoal dark, or automatic system matching.</p>
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                {themeOptions.map(({ id, label, desc, icon: Icon }) => {
                  const active = prefs.theme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => updatePrefs({ theme: id })}
                      aria-pressed={active}
                      className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? 'bg-accent-soft border-accent text-ink'
                          : 'bg-surface border-line hover:border-line-strong text-ink'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <Icon className={`w-4 h-4 ${active ? 'text-accent' : 'text-ink-secondary'}`} />
                        {active && <Check className="w-3.5 h-3.5 text-accent" />}
                      </div>
                      <p className="text-[13px] font-semibold text-ink">{label}</p>
                      <p className="text-[11.5px] text-ink-secondary mt-0.5">{desc}</p>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Accent Color Presets */}
            <section className="bg-surface border border-line rounded-lg p-5 space-y-4">
              <div>
                <h2 className="font-display text-[15px] font-semibold text-ink">Accent Color</h2>
                <p className="text-xs text-ink-secondary mt-0.5">Refined enterprise palettes calibrated for accessible contrast in both light and dark modes.</p>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                {ACCENT_PRESETS.map((preset) => {
                  const active = prefs.accent === preset.id;
                  const swatch = resolvedTheme === 'dark' ? preset.swatchDark : preset.swatchLight;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => updatePrefs({ accent: preset.id })}
                      aria-pressed={active}
                      className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? 'border-accent bg-accent-soft'
                          : 'border-line bg-surface hover:border-line-strong'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span
                          className="w-5 h-5 rounded-full border border-line-strong shrink-0"
                          style={{ backgroundColor: swatch }}
                          aria-hidden="true"
                        />
                        {active && <Check className="w-3.5 h-3.5 text-accent" />}
                      </div>
                      <p className="text-[12px] font-semibold text-ink leading-tight">{preset.label}</p>
                      <p className="text-[11px] text-ink-muted mt-0.5 leading-snug">{preset.description}</p>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Background Style */}
            <section className="bg-surface border border-line rounded-lg p-5 space-y-4">
              <div>
                <h2 className="font-display text-[15px] font-semibold text-ink">Background Style</h2>
                <p className="text-xs text-ink-secondary mt-0.5">
                  Tuned for your active {resolvedTheme} theme to maintain readable contrast.
                </p>
              </div>
              <div className="grid sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {BACKGROUND_PRESETS.map((bg) => {
                  const compatible = bg.recommendedFor === resolvedTheme;
                  const active = effectiveBackground === bg.id;
                  return (
                    <button
                      key={bg.id}
                      type="button"
                      disabled={!compatible}
                      onClick={() => updatePrefs({ background: bg.id })}
                      aria-pressed={active}
                      className={`text-left p-3 rounded-lg border transition-colors ${
                        !compatible
                          ? 'opacity-45 cursor-not-allowed border-line bg-secondary/50'
                          : active
                            ? 'border-accent bg-accent-soft cursor-pointer'
                            : 'border-line bg-surface hover:border-line-strong cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span
                          className="w-6 h-4 rounded-[3px] border border-line-strong"
                          style={{ backgroundColor: bg.swatch }}
                          aria-hidden="true"
                        />
                        {active && <Check className="w-3.5 h-3.5 text-accent" />}
                      </div>
                      <p className="text-[12px] font-medium text-ink">{bg.label}</p>
                      <p className="text-[10.5px] text-ink-muted capitalize mt-0.5">{bg.recommendedFor} theme</p>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Density, Sidebar, Typography & Motion */}
            <div className="grid md:grid-cols-2 gap-5">
              <section className="bg-surface border border-line rounded-lg p-5 space-y-3">
                <div>
                  <h2 className="font-display text-[15px] font-semibold text-ink">Interface Density</h2>
                  <p className="text-xs text-ink-secondary mt-0.5">Adjust card padding and data table row height.</p>
                </div>
                <div className="space-y-2">
                  {densityOptions.map((opt) => {
                    const active = prefs.density === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updatePrefs({ density: opt.id })}
                        aria-pressed={active}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                          active ? 'bg-accent-soft border-accent' : 'bg-surface border-line hover:border-line-strong'
                        }`}
                      >
                        <div>
                          <p className="text-[13px] font-medium text-ink">{opt.label}</p>
                          <p className="text-[11px] text-ink-secondary">{opt.desc}</p>
                        </div>
                        {active && <Check className="w-4 h-4 text-accent shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="bg-surface border border-line rounded-lg p-5 space-y-3">
                <div>
                  <h2 className="font-display text-[15px] font-semibold text-ink">Sidebar Navigation</h2>
                  <p className="text-xs text-ink-secondary mt-0.5">Control how the left navigation rail behaves.</p>
                </div>
                <div className="space-y-2">
                  {sidebarOptions.map((opt) => {
                    const active = prefs.sidebarMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          updatePrefs({
                            sidebarMode: opt.id,
                            ...(opt.id === 'expanded'
                              ? { sidebarCollapsed: false }
                              : opt.id === 'collapsed'
                                ? { sidebarCollapsed: true }
                                : {}),
                          })
                        }
                        aria-pressed={active}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                          active ? 'bg-accent-soft border-accent' : 'bg-surface border-line hover:border-line-strong'
                        }`}
                      >
                        <div>
                          <p className="text-[13px] font-medium text-ink">{opt.label}</p>
                          <p className="text-[11px] text-ink-secondary">{opt.desc}</p>
                        </div>
                        {active && <Check className="w-4 h-4 text-accent shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="bg-surface border border-line rounded-lg p-5 space-y-3">
                <div>
                  <h2 className="font-display text-[15px] font-semibold text-ink">Typography Scale</h2>
                  <p className="text-xs text-ink-secondary mt-0.5">Adjust global readability across dashboards and tables.</p>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {scaleOptions.map((opt) => {
                    const active = prefs.textScale === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updatePrefs({ textScale: opt.id })}
                        aria-pressed={active}
                        className={`px-3 py-2.5 rounded-md border text-center transition-colors cursor-pointer ${
                          active ? 'bg-accent-soft border-accent' : 'bg-surface border-line hover:border-line-strong'
                        }`}
                      >
                        <p className="text-[13px] font-semibold text-ink">{opt.label}</p>
                        <p className="text-[10.5px] text-ink-muted mt-0.5">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="bg-surface border border-line rounded-lg p-5 space-y-3">
                <div>
                  <h2 className="font-display text-[15px] font-semibold text-ink">Motion Preference</h2>
                  <p className="text-xs text-ink-secondary mt-0.5">Honors your OS reduced-motion setting automatically.</p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {motionOptions.map((opt) => {
                    const active = prefs.motion === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updatePrefs({ motion: opt.id })}
                        aria-pressed={active}
                        className={`px-3 py-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                          active ? 'bg-accent-soft border-accent' : 'bg-surface border-line hover:border-line-strong'
                        }`}
                      >
                        <p className="text-[13px] font-semibold text-ink">{opt.label}</p>
                        <p className="text-[10.5px] text-ink-muted mt-0.5">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>

          {/* Live Preview Panel */}
          <aside className="xl:col-span-4 xl:sticky xl:top-20 bg-surface border border-line rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-line bg-secondary/60 flex items-center justify-between">
              <span className="text-xs font-semibold text-ink">Live Theme Preview</span>
              <span className="text-[11px] font-mono text-ink-muted capitalize">{resolvedTheme} · {prefs.accent}</span>
            </div>
            <div className="p-4 bg-app space-y-3">
              <div className="bg-surface border border-line rounded-lg p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-ink-secondary">Sample Metric Card</span>
                  <StatusText status="active" />
                </div>
                <p className="font-display text-[20px] font-semibold text-ink tabular-nums">124,800.00</p>
                <p className="text-[11px] text-ink-muted">Displays Manrope headings and DM Sans UI scale.</p>
              </div>
              <div className="bg-surface border border-line rounded-lg p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-ink font-medium">Primary Action</span>
                  <span className="font-mono text-[11px] text-ink-muted">REF-01</span>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <span className="inline-flex items-center justify-center h-8 px-3 rounded-md bg-accent text-accent-fg text-xs font-medium">
                    Post entry
                  </span>
                  <span className="inline-flex items-center justify-center h-8 px-3 rounded-md bg-surface border border-line-strong text-ink text-xs font-medium">
                    Secondary
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <StatusText status="paid" />
                <StatusText status="pending" />
                <StatusText status="overdue" />
              </div>
              <p className="text-[10.5px] text-ink-muted leading-relaxed">
                Preview uses illustrative layout labels only. Live workspace KPIs always derive from organization database records.
              </p>
            </div>
          </aside>
        </div>
      )}

      {tab === 'org' && (
        <div className="bg-surface border border-line rounded-lg p-6 max-w-2xl">
          <form onSubmit={saveOrgSettings} className="space-y-4">
            <Field label="Organization name" htmlFor="set-name" required>
              <input id="set-name" required disabled={!admin} value={orgForm.name} onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })} className={inputClass} />
            </Field>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Industry" htmlFor="set-ind">
                <select id="set-ind" disabled={!admin} value={orgForm.industry} onChange={(e) => setOrgForm({ ...orgForm, industry: e.target.value })} className={inputClass}>
                  {INDUSTRIES.map((i) => <option key={i} value={i}>{i}</option>)}
                </select>
              </Field>
              <Field label="Default currency" htmlFor="set-cur">
                <select id="set-cur" disabled={!admin} value={orgForm.currency} onChange={(e) => setOrgForm({ ...orgForm, currency: e.target.value })} className={inputClass}>
                  {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
                </select>
              </Field>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Fiscal year start month" htmlFor="set-fy">
                <select id="set-fy" disabled={!admin} value={orgForm.fiscalYearStart} onChange={(e) => setOrgForm({ ...orgForm, fiscalYearStart: Number(e.target.value) })} className={inputClass}>
                  {['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, idx) => (
                    <option key={m} value={idx + 1}>{m}</option>
                  ))}
                </select>
              </Field>
              <Field label="Default tax rate (%)" htmlFor="set-tax">
                <input id="set-tax" type="number" min="0" max="100" step="0.01" disabled={!admin} value={orgForm.taxRate} onChange={(e) => setOrgForm({ ...orgForm, taxRate: e.target.value })} className={`${inputClass} font-mono`} />
              </Field>
            </div>
            {admin && (
              <div className="pt-2 flex justify-end">
                <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save settings'}</Button>
              </div>
            )}
          </form>
        </div>
      )}

      {tab === 'users' && (
        <TableShell>
          <table className="w-full text-sm">
            <thead className="bg-secondary/70 border-b border-line text-xs text-ink-secondary font-medium">
              <tr>
                <th className="text-left px-4 py-2.5">Member</th>
                <th className="text-left px-4 py-2.5">Email</th>
                <th className="text-left px-4 py-2.5">Role</th>
                <th className="text-left px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.members.map((m) => (
                <tr key={m.id} className="hover:bg-secondary/40 transition-colors">
                  <td className="px-4 py-2.5 font-medium text-ink">{m.displayName}</td>
                  <td className="px-4 py-2.5 text-ink-secondary">{m.email}</td>
                  <td className="px-4 py-2.5">
                    {admin && m.uid !== member?.uid ? (
                      <select
                        aria-label={`Role for ${m.displayName}`}
                        value={m.role}
                        onChange={(e) => void updateMemberRole(m, e.target.value as OrgRole)}
                        className="h-7 px-2 text-xs bg-surface text-ink border border-line-strong rounded capitalize"
                      >
                        <option value="admin">Admin</option>
                        <option value="manager">Manager</option>
                        <option value="employee">Employee</option>
                      </select>
                    ) : (
                      <span className="capitalize text-xs font-medium text-ink">{m.role}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5"><StatusText status={m.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableShell>
      )}

      {tab === 'roles' && (
        <div className="space-y-4">
          {admin && (
            <div className="flex justify-end">
              <Button variant="primary" size="sm" onClick={() => setRoleModal(true)}>
                <Plus className="w-3.5 h-3.5" />
                Create custom role
              </Button>
            </div>
          )}
          {data.roles.length === 0 ? (
            <EmptyState title="No custom roles created" description="Built-in Admin, Manager, and Employee roles are active. Create custom role templates to tailor module access." />
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {data.roles.map((r) => (
                <div key={r.id} className="bg-surface border border-line rounded-lg p-5">
                  <h3 className="font-display text-sm font-semibold text-ink">{r.name}</h3>
                  {r.description && <p className="text-xs text-ink-secondary mt-0.5 mb-3">{r.description}</p>}
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                    {ALL_MODULES.map((m) => (
                      <div key={m.key} className="flex justify-between py-0.5 border-b border-line/50">
                        <span className="text-ink-secondary">{m.label}</span>
                        <span className="font-mono text-ink">{r.permissions[m.key] || 'none'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'audit' && admin && (
        data.auditLogs.length === 0 ? (
          <EmptyState title="No audit events yet" description="Every create, update, delete, stock movement, and approval action writes an immutable audit log entry." />
        ) : (
          <TableShell>
            <table className="w-full text-sm">
              <thead className="bg-secondary/70 border-b border-line text-xs text-ink-secondary font-medium">
                <tr>
                  <th className="text-left px-4 py-2.5">Actor</th>
                  <th className="text-left px-4 py-2.5">Module</th>
                  <th className="text-left px-4 py-2.5">Action</th>
                  <th className="text-left px-4 py-2.5">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-secondary/40 transition-colors">
                    <td className="px-4 py-2.5 text-xs text-ink">{log.actorEmail}</td>
                    <td className="px-4 py-2.5 capitalize text-xs text-ink-secondary">{log.module}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-ink">{log.action}</td>
                    <td className="px-4 py-2.5 text-xs text-ink-secondary">{log.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableShell>
        )
      )}

      {tab === 'security' && (
        <div className="bg-surface border border-line rounded-lg p-6 max-w-2xl space-y-4">
          <div className="flex items-center gap-2 text-ink font-display font-semibold text-sm">
            <ShieldCheck className="w-4 h-4 text-status-success" />
            Active Workspace Safeguards
          </div>
          <ul className="space-y-2.5 text-sm text-ink-secondary leading-relaxed">
            <li>Verified Google Authentication is enforced for every database request and server-side AI call.</li>
            <li>Hard tenant isolation keeps all records strictly scoped under your organization identifier.</li>
            <li>Confidential employee PII and payroll records are separated into Administrator-only collections.</li>
            <li>Audit trails and stock movement logs are append-only and cannot be modified or deleted by clients.</li>
            <li>AI credentials remain strictly on the server and are never exposed to the browser.</li>
          </ul>
          <p className="text-xs text-ink-muted pt-3 border-t border-line">
            Organization ID: <span className="font-mono text-ink">{orgId}</span>
          </p>
        </div>
      )}

      <Modal open={roleModal} onClose={() => setRoleModal(false)} title="Create custom role" maxWidth="max-w-xl">
        <form onSubmit={saveCustomRole} className="space-y-4">
          <Field label="Role name" htmlFor="r-name" required><input id="r-name" required maxLength={60} placeholder="e.g., Inventory Auditor" value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} className={inputClass} /></Field>
          <Field label="Description" htmlFor="r-desc"><textarea id="r-desc" rows={2} maxLength={300} value={roleForm.description} onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })} className={textareaClass} /></Field>
          <div className="space-y-2">
            <p className="text-xs font-medium text-ink-secondary">Module permissions</p>
            <div className="border border-line rounded-md divide-y divide-line">
              {ALL_MODULES.map((mod) => (
                <div key={mod.key} className="px-3 py-2 flex items-center justify-between gap-4 text-xs">
                  <span className="font-medium text-ink">{mod.label}</span>
                  <select
                    aria-label={`Permission for ${mod.label}`}
                    value={roleForm.permissions[mod.key]}
                    onChange={(e) =>
                      setRoleForm({
                        ...roleForm,
                        permissions: { ...roleForm.permissions, [mod.key]: e.target.value as AccessLevel },
                      })
                    }
                    className="h-7 px-2 bg-surface text-ink border border-line-strong rounded"
                  >
                    <option value="none">None</option>
                    <option value="read">Read</option>
                    <option value="write">Read & Write</option>
                  </select>
                </div>
              ))}
            </div>
          </div>
          <div className="pt-2 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setRoleModal(false)}>Cancel</Button><Button type="submit" disabled={busy}>Create role</Button></div>
        </form>
      </Modal>
    </div>
  );
}
