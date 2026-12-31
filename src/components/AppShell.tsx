import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  ChevronLeft,
  ChevronRight,
  Command,
  CreditCard,
  FileText,
  GitBranch,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShoppingCart,
  Sparkles,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { useSubscription } from '../context/SubscriptionContext';
import { useTheme } from '../context/ThemeContext';
import { isInvoiceOverdue } from '../lib/calculations';
import { ThemeToggle } from './ui';
import type { ModuleKey } from '../lib/types';

interface NavItem {
  key: ModuleKey;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  group: 'Core' | 'Operations' | 'Intelligence' | 'System';
}

const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Core' },
  { key: 'finance', label: 'Finance', icon: Wallet, group: 'Core' },
  { key: 'sales', label: 'Sales & CRM', icon: TrendingUp, group: 'Core' },
  { key: 'customers', label: 'Customers', icon: Users, group: 'Core' },
  { key: 'inventory', label: 'Inventory', icon: Package, group: 'Operations' },
  { key: 'procurement', label: 'Procurement', icon: ShoppingCart, group: 'Operations' },
  { key: 'employees', label: 'Human Resources', icon: UserCheck, group: 'Operations' },
  { key: 'projects', label: 'Projects', icon: Briefcase, group: 'Operations' },
  { key: 'documents', label: 'Documents', icon: FileText, group: 'Operations' },
  { key: 'workflows', label: 'Workflows', icon: GitBranch, group: 'Intelligence' },
  { key: 'reports', label: 'Analytics', icon: BarChart3, group: 'Intelligence' },
  { key: 'ai', label: 'AI Copilot', icon: Sparkles, group: 'Intelligence' },
  { key: 'integrations', label: 'Integrations', icon: Plug, group: 'System' },
  { key: 'billing', label: 'Billing & Plans', icon: CreditCard, group: 'System' },
  { key: 'platform_admin', label: 'Platform Admin', icon: Shield, group: 'System' },
  { key: 'settings', label: 'Settings', icon: Settings, group: 'System' },
];

const GROUP_ORDER: NavItem['group'][] = ['Core', 'Operations', 'Intelligence', 'System'];

interface AlertItem {
  id: string;
  title: string;
  detail: string;
  module: ModuleKey;
  tone: 'danger' | 'warning' | 'info';
}

export function AppShell({
  activeModule,
  onSelectModule,
  children,
}: {
  activeModule: ModuleKey;
  onSelectModule: (mod: ModuleKey) => void;
  children: React.ReactNode;
}) {
  const { organization, member, data, loadingData, refreshWorkspace, signOut, canRead } = useWorkspace();
  const { currentPlan, subscription, aiBalance, isPlatformAdmin } = useSubscription();
  const { prefs, updatePrefs } = useTheme();
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (prefs.sidebarMode === 'collapsed') return true;
    if (prefs.sidebarMode === 'expanded') return false;
    return prefs.sidebarCollapsed;
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  // Sync sidebar state when user updates SidebarMode in Settings
  useEffect(() => {
    if (prefs.sidebarMode === 'collapsed') setCollapsed(true);
    else if (prefs.sidebarMode === 'expanded') setCollapsed(false);
    else setCollapsed(prefs.sidebarCollapsed);
  }, [prefs.sidebarMode, prefs.sidebarCollapsed]);

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev;
      if (prefs.sidebarMode === 'remember') {
        updatePrefs({ sidebarCollapsed: next });
      }
      return next;
    });
  };

  const visibleItems = useMemo(
    () =>
      NAV_ITEMS.filter((item) => {
        if (item.key === 'platform_admin') return isPlatformAdmin;
        if (item.key === 'billing') return true;
        return item.key === 'dashboard' || item.key === 'settings' || canRead(item.key);
      }),
    [canRead, isPlatformAdmin],
  );
  const currentLabel = NAV_ITEMS.find((n) => n.key === activeModule)?.label || 'Dashboard';

  // Keyboard shortcut Cmd/Ctrl + K for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((open) => !open);
        setNotifOpen(false);
        setQuickOpen(false);
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
        setNotifOpen(false);
        setQuickOpen(false);
        setHelpOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Real operational alerts computed strictly from live Firestore records
  const alerts = useMemo<AlertItem[]>(() => {
    const list: AlertItem[] = [];
    const today = new Date().toISOString().slice(0, 10);

    if (canRead('finance')) {
      const overdue = data.invoices.filter((i) => isInvoiceOverdue(i, today));
      for (const inv of overdue.slice(0, 4)) {
        list.push({
          id: `inv_${inv.id}`,
          title: `Overdue invoice ${inv.invoiceNumber}`,
          detail: `${inv.customerName} · Due ${inv.dueDate}`,
          module: 'finance',
          tone: 'danger',
        });
      }
    }
    if (canRead('inventory')) {
      const low = data.products.filter((p) => p.type === 'product' && p.stockQty <= p.reorderLevel);
      for (const p of low.slice(0, 4)) {
        list.push({
          id: `stk_${p.id}`,
          title: `Low stock: ${p.name}`,
          detail: `${p.stockQty} / ${p.reorderLevel} ${p.unit} remaining (${p.sku})`,
          module: 'inventory',
          tone: 'warning',
        });
      }
    }
    if (canRead('projects')) {
      const overdueTasks = data.tasks.filter((t) => t.status !== 'done' && t.dueDate && t.dueDate < today);
      for (const t of overdueTasks.slice(0, 3)) {
        list.push({
          id: `tsk_${t.id}`,
          title: `Overdue task: ${t.title}`,
          detail: `${t.projectName || 'General'} · Due ${t.dueDate}`,
          module: 'projects',
          tone: 'warning',
        });
      }
    }
    if (canRead('employees') && (member?.role === 'admin' || member?.role === 'manager')) {
      const pendingLeave = data.leaveRequests.filter((l) => l.status === 'pending');
      if (pendingLeave.length > 0) {
        list.push({
          id: 'leave_pending',
          title: `${pendingLeave.length} pending leave request(s)`,
          detail: 'Awaiting manager review in Human Resources',
          module: 'employees',
          tone: 'info',
        });
      }
    }
    if (canRead('ai') && (member?.role === 'admin' || member?.role === 'manager')) {
      const pendingAi = data.aiProposals.filter((p) => p.status === 'pending');
      if (pendingAi.length > 0) {
        list.push({
          id: 'ai_pending',
          title: `${pendingAi.length} AI proposal(s) awaiting approval`,
          detail: 'Review recommended actions in AI Copilot',
          module: 'ai',
          tone: 'info',
        });
      }
    }
    return list;
  }, [data, canRead, member]);

  // Live search results for Command Palette
  const searchResults = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    const out: { id: string; label: string; sub: string; module: ModuleKey; group: string }[] = [];
    for (const nav of visibleItems) {
      if (!q || nav.label.toLowerCase().includes(q) || nav.group.toLowerCase().includes(q)) {
        out.push({ id: `nav_${nav.key}`, label: nav.label, sub: `${nav.group} module`, module: nav.key, group: 'Navigation' });
      }
    }
    if (q.length >= 2) {
      if (canRead('customers')) {
        for (const c of data.customers.filter((x) => `${x.name} ${x.company || ''}`.toLowerCase().includes(q)).slice(0, 4)) {
          out.push({ id: `c_${c.id}`, label: c.name, sub: c.company || 'Customer', module: 'customers', group: 'Customers' });
        }
      }
      if (canRead('inventory')) {
        for (const p of data.products.filter((x) => `${x.sku} ${x.name}`.toLowerCase().includes(q)).slice(0, 4)) {
          out.push({ id: `p_${p.id}`, label: p.name, sub: `${p.sku} · ${p.stockQty} ${p.unit}`, module: 'inventory', group: 'Inventory' });
        }
      }
      if (canRead('finance')) {
        for (const inv of data.invoices.filter((x) => `${x.invoiceNumber} ${x.customerName}`.toLowerCase().includes(q)).slice(0, 4)) {
          out.push({ id: `i_${inv.id}`, label: inv.invoiceNumber, sub: `${inv.customerName} · ${inv.status}`, module: 'finance', group: 'Invoices' });
        }
      }
      if (canRead('projects')) {
        for (const pj of data.projects.filter((x) => x.name.toLowerCase().includes(q)).slice(0, 3)) {
          out.push({ id: `pj_${pj.id}`, label: pj.name, sub: `Project · ${pj.status}`, module: 'projects', group: 'Projects' });
        }
      }
    }
    return out;
  }, [cmdQuery, visibleItems, data, canRead]);

  const handleSelect = (key: ModuleKey) => {
    onSelectModule(key);
    setMobileOpen(false);
    setCmdOpen(false);
    setNotifOpen(false);
    setQuickOpen(false);
  };

  const userInitials = (member?.displayName || member?.email || 'M')
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

  return (
    <div className="min-h-screen flex bg-app text-ink">
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 lg:hidden backdrop-blur-[1px]"
          style={{ backgroundColor: 'var(--bg-overlay)' }}
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex flex-col bg-sidebar text-sidebar-fg border-r border-sidebar-line transition-all duration-200 lg:static lg:translate-x-0 no-print ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } ${collapsed ? 'lg:w-[68px]' : 'w-60'}`}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-sidebar-line shrink-0">
          {!collapsed && (
            <button
              type="button"
              onClick={() => handleSelect('dashboard')}
              className="flex items-center gap-2.5 font-display text-[14.5px] font-semibold tracking-[-0.02em] text-sidebar-fg whitespace-nowrap truncate cursor-pointer"
            >
              <span className="w-2.5 h-2.5 rounded-[2px] bg-accent shrink-0" aria-hidden="true" />
              Meridian BMS
            </button>
          )}
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:inline-flex p-1.5 text-sidebar-muted hover:text-sidebar-fg rounded-md hover:bg-sidebar-hover cursor-pointer transition-colors"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden p-1.5 text-sidebar-muted hover:text-sidebar-fg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Organization indicator */}
        {!collapsed && (
          <div className="px-3 pt-3 pb-1 space-y-1.5">
            <div className="flex items-center gap-2 px-2.5 py-2 rounded-md bg-secondary/70 border border-line">
              <Building2 className="w-3.5 h-3.5 text-accent shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold text-ink truncate leading-tight">{organization?.name}</p>
                <p className="text-[10.5px] text-ink-muted truncate mt-0.5">{organization?.currency} · {organization?.industry}</p>
              </div>
            </div>
            {currentPlan && (
              <button
                type="button"
                onClick={() => handleSelect('billing')}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-line bg-app hover:border-accent/40 text-left transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <span className="text-[11px] font-semibold text-ink truncate block leading-tight">
                    {currentPlan.name}
                    {subscription?.status === 'trialing' ? ' Trial' : ''}
                  </span>
                </div>
                {aiBalance && (
                  <span className="text-[10px] font-mono tabular-nums text-accent bg-accent-soft px-1.5 py-0.5 rounded shrink-0">
                    {aiBalance.remainingTotal.toLocaleString()} AI cr
                  </span>
                )}
              </button>
            )}
          </div>
        )}

        <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-4" aria-label="Primary navigation">
          {GROUP_ORDER.map((group) => {
            const items = visibleItems.filter((i) => i.group === group);
            if (items.length === 0) return null;
            return (
              <div key={group} className="space-y-0.5">
                {!collapsed && (
                  <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-sidebar-muted">
                    {group}
                  </p>
                )}
                {items.map((item) => {
                  const active = activeModule === item.key;
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => handleSelect(item.key)}
                      title={collapsed ? item.label : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full flex items-center gap-2.5 px-3 h-9 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-accent-soft text-accent'
                          : 'text-sidebar-muted hover:text-sidebar-fg hover:bg-sidebar-hover'
                      } ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}
                    >
                      <Icon className="w-4 h-4 shrink-0" strokeWidth={active ? 2 : 1.75} />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t border-sidebar-line shrink-0">
          {!collapsed && (
            <button
              type="button"
              onClick={() => handleSelect('settings')}
              className="w-full flex items-center gap-2.5 px-2 pb-2.5 mb-2 border-b border-sidebar-line text-left cursor-pointer group"
            >
              <span className="w-7 h-7 rounded-full bg-accent-soft text-accent text-[11px] font-semibold flex items-center justify-center shrink-0">
                {userInitials}
              </span>
              <div className="min-w-0 flex-1 text-xs">
                <p className="text-sidebar-fg font-medium truncate group-hover:text-accent transition-colors">
                  {member?.displayName}
                </p>
                <p className="text-sidebar-muted capitalize truncate mt-0.5">{member?.role}</p>
              </div>
            </button>
          )}
          <button
            type="button"
            onClick={() => void signOut()}
            title={collapsed ? 'Sign out' : undefined}
            className={`w-full flex items-center gap-2.5 px-3 h-8 rounded-md text-xs font-medium text-sidebar-muted hover:text-sidebar-fg hover:bg-sidebar-hover transition-colors cursor-pointer ${
              collapsed ? 'lg:justify-center lg:px-0' : ''
            }`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!collapsed && <span>Sign out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-14 bg-surface/95 backdrop-blur border-b border-line px-4 lg:px-8 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 text-ink-secondary hover:text-ink rounded-md cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-[13px] min-w-0">
              <span className="text-ink-muted truncate hidden md:inline">{organization?.name}</span>
              <span className="text-line-strong hidden md:inline">/</span>
              <span className="font-display font-semibold text-ink whitespace-nowrap">{currentLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Global Command Palette Trigger */}
            <button
              type="button"
              onClick={() => {
                setCmdOpen(true);
                setNotifOpen(false);
                setQuickOpen(false);
              }}
              className="inline-flex items-center gap-2 h-8 px-2.5 sm:px-3 text-xs text-ink-secondary bg-app border border-line rounded-md hover:border-line-strong hover:text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="Open global search and command palette"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Search...</span>
              <span className="hidden lg:inline-flex items-center gap-0.5 text-[10px] font-mono text-ink-muted pl-1.5 border-l border-line">
                <Command className="w-2.5 h-2.5" />K
              </span>
            </button>

            {/* Theme Mode Toggle */}
            <div className="hidden sm:block">
              <ThemeToggle />
            </div>
            <div className="sm:hidden">
              <ThemeToggle compact />
            </div>

            {/* Quick-Create Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setQuickOpen((o) => !o);
                  setNotifOpen(false);
                }}
                aria-label="Quick navigate to create"
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-accent-fg bg-accent rounded-md hover:bg-accent-hover transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">New</span>
              </button>
              {quickOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-elevated border border-line rounded-lg shadow-token-popover py-1.5 z-40 animate-view-in">
                  <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-muted">Jump to module</p>
                  {canRead('finance') && (
                    <button type="button" onClick={() => handleSelect('finance')} className="w-full text-left px-3 py-2 text-xs text-ink hover:bg-secondary cursor-pointer transition-colors">
                      Transaction / Journal / Invoice
                    </button>
                  )}
                  {canRead('sales') && (
                    <button type="button" onClick={() => handleSelect('sales')} className="w-full text-left px-3 py-2 text-xs text-ink hover:bg-secondary cursor-pointer transition-colors">
                      Sales Order / Lead
                    </button>
                  )}
                  {canRead('inventory') && (
                    <button type="button" onClick={() => handleSelect('inventory')} className="w-full text-left px-3 py-2 text-xs text-ink hover:bg-secondary cursor-pointer transition-colors">
                      Product / Stock Adjustment
                    </button>
                  )}
                  {canRead('projects') && (
                    <button type="button" onClick={() => handleSelect('projects')} className="w-full text-left px-3 py-2 text-xs text-ink hover:bg-secondary cursor-pointer transition-colors">
                      Project / Task
                    </button>
                  )}
                  {canRead('documents') && (
                    <button type="button" onClick={() => handleSelect('documents')} className="w-full text-left px-3 py-2 text-xs text-ink hover:bg-secondary cursor-pointer transition-colors">
                      Document Record
                    </button>
                  )}
                  {canRead('ai') && (
                    <button type="button" onClick={() => handleSelect('ai')} className="w-full text-left px-3 py-2 text-xs text-accent font-medium hover:bg-accent-soft cursor-pointer border-t border-line mt-1 transition-colors">
                      Ask AI Copilot
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setQuickOpen(false);
                }}
                aria-label="Operational notifications"
                className="relative inline-flex items-center justify-center h-8 w-8 text-ink-secondary bg-surface border border-line rounded-md hover:bg-secondary hover:text-ink transition-colors shrink-0 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" />
                {alerts.length > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-accent text-accent-fg text-[10px] font-mono leading-4 text-center">
                    {alerts.length > 9 ? '9+' : alerts.length}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] bg-elevated border border-line rounded-lg shadow-token-popover z-40 overflow-hidden animate-view-in">
                  <div className="px-4 py-2.5 border-b border-line flex items-center justify-between bg-secondary/60">
                    <span className="text-xs font-semibold text-ink">Operational Alerts</span>
                    <span className="text-[11px] text-ink-secondary font-mono tabular-nums">{alerts.length}</span>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-line">
                    {alerts.length === 0 ? (
                      <p className="px-4 py-6 text-xs text-ink-secondary text-center">No active operational alerts.</p>
                    ) : (
                      alerts.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => handleSelect(a.module)}
                          className="w-full text-left px-4 py-2.5 hover:bg-secondary/60 transition-colors cursor-pointer"
                        >
                          <p
                            className={`text-xs font-medium ${
                              a.tone === 'danger'
                                ? 'text-status-danger'
                                : a.tone === 'warning'
                                  ? 'text-status-warning'
                                  : 'text-ink'
                            }`}
                          >
                            {a.title}
                          </p>
                          <p className="text-[11px] text-ink-secondary mt-0.5 truncate">{a.detail}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label="Workspace shortcuts and help"
              className="hidden md:inline-flex items-center justify-center h-8 w-8 text-ink-secondary bg-surface border border-line rounded-md hover:bg-secondary hover:text-ink transition-colors shrink-0 cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void refreshWorkspace()}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-ink-secondary bg-surface border border-line rounded-md hover:bg-secondary hover:text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              aria-label="Refresh workspace data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              <span className="hidden xl:inline">Sync</span>
            </button>
          </div>
        </header>

        <main
          key={activeModule}
          className="flex-1 px-4 sm:px-6 lg:px-8 max-w-[1440px] w-full mx-auto animate-view-in"
          style={{ paddingTop: 'var(--density-page-py)', paddingBottom: 'var(--density-page-py)' }}
        >
          {children}
        </main>
      </div>

      {/* Command Palette Modal */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 backdrop-blur-[2px] flex items-start justify-center pt-[12vh] px-4"
          style={{ backgroundColor: 'var(--bg-overlay)' }}
          onClick={() => setCmdOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
        >
          <div
            className="w-full max-w-lg bg-elevated border border-line rounded-xl shadow-token-popover overflow-hidden animate-view-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 px-4 border-b border-line">
              <Search className="w-4 h-4 text-ink-muted shrink-0" />
              <input
                type="text"
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Search modules, customers, SKUs, invoices, or projects..."
                className="w-full h-12 text-[13px] bg-transparent text-ink placeholder:text-ink-muted focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setCmdOpen(false)}
                className="text-[11px] font-mono text-ink-muted hover:text-ink cursor-pointer"
              >
                ESC
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto py-2">
              {searchResults.length === 0 ? (
                <p className="px-4 py-8 text-center text-xs text-ink-secondary">No matching modules or records found.</p>
              ) : (
                searchResults.map((res) => (
                  <button
                    key={res.id}
                    type="button"
                    onClick={() => {
                      handleSelect(res.module);
                      setCmdQuery('');
                    }}
                    className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-secondary/70 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-ink truncate">{res.label}</p>
                      <p className="text-[11px] text-ink-secondary truncate">{res.sub}</p>
                    </div>
                    <span className="text-[10px] font-medium text-ink-muted uppercase tracking-[0.05em] shrink-0">{res.group}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Help Drawer */}
      {helpOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end backdrop-blur-[1px]"
          style={{ backgroundColor: 'var(--bg-overlay)' }}
          onClick={() => setHelpOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Help and shortcuts"
        >
          <div className="w-full max-w-sm bg-elevated h-full border-l border-line p-6 space-y-6 overflow-y-auto animate-view-in" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-line pb-4">
              <h2 className="font-display text-[15px] font-semibold text-ink">Workspace Guide</h2>
              <button type="button" onClick={() => setHelpOpen(false)} className="text-ink-muted hover:text-ink cursor-pointer" aria-label="Close help">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <p className="font-semibold text-ink">Keyboard Shortcuts</p>
              <div className="flex justify-between py-1.5 border-b border-line">
                <span className="text-ink-secondary">Command Palette</span>
                <kbd className="font-mono text-[11px] text-ink bg-secondary px-1.5 py-0.5 rounded border border-line">Cmd / Ctrl + K</kbd>
              </div>
              <div className="flex justify-between py-1.5 border-b border-line">
                <span className="text-ink-secondary">Close dialog / menu</span>
                <kbd className="font-mono text-[11px] text-ink bg-secondary px-1.5 py-0.5 rounded border border-line">Esc</kbd>
              </div>
            </div>
            <div className="space-y-2 text-xs text-ink-secondary leading-relaxed">
              <p className="font-semibold text-ink">Personalization</p>
              <p>Open Settings → Appearance to customize light, dark, or system themes, accent palettes, density, sidebar behavior, and typography scale.</p>
            </div>
            <div className="space-y-2 text-xs text-ink-secondary leading-relaxed">
              <p className="font-semibold text-ink">Integrity Guarantees</p>
              <p>All financial KPIs, trial balances, ageing reports, and AI citations come strictly from your organization&apos;s live records.</p>
              <p>Posted journal entries cannot be silently deleted—use controlled reversals to preserve auditability.</p>
              <p>AI Copilot recommendations execute only after explicit human approval from an Administrator or Manager.</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
