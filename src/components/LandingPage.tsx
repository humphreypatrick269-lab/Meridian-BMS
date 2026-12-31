import { useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Briefcase,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  GitBranch,
  Layers,
  Lock,
  Menu,
  Package,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { PricingSection } from './PricingSection';
import { Modal, ThemeToggle } from './ui';

type PreviewTab = 'dashboard' | 'finance' | 'ai';
type InfoModalKey = 'docs' | 'contact' | 'privacy' | 'terms' | 'acceptable_use' | null;

const INFO_CONTENT: Record<Exclude<InfoModalKey, null>, { title: string; subtitle: string; sections: { heading: string; body: string }[] }> = {
  docs: {
    title: 'Platform Documentation',
    subtitle: 'Architecture and operating model overview',
    sections: [
      {
        heading: 'Getting Started',
        body: 'Sign in with Google to create your isolated organization workspace. Configure industry, default reporting currency, fiscal year start month, and default tax rate during onboarding.',
      },
      {
        heading: 'Double-Entry Ledger',
        body: 'Initialize your Chart of Accounts under Finance, post balanced journal entries, record atomic invoice payments, and inspect Trial Balance or AR/AP ageing directly from live database entries.',
      },
      {
        heading: 'Role-Based Access & Appearance',
        body: 'Administrators manage built-in Admin, Manager, Employee, or custom role permissions across 14 modules. Every user can personalize light, dark, or system themes, accent palettes, density, and text scale under Settings → Appearance.',
      },
    ],
  },
  contact: {
    title: 'Contact & Workspace Inquiries',
    subtitle: 'How to reach the workspace administration team',
    sections: [
      {
        heading: 'Existing Organization Users',
        body: 'Please contact your organization Administrator for role adjustments, module access permissions, or backup exports.',
      },
      {
        heading: 'Evaluation & Onboarding',
        body: 'Sign in using your Google account to launch a private multi-tenant workspace and configure modules for your industry.',
      },
    ],
  },
  privacy: {
    title: 'Privacy Policy (Review-Ready Draft)',
    subtitle: 'Not certified legal advice — review with counsel before commercial launch',
    sections: [
      {
        heading: 'Tenant Isolation',
        body: 'Operational records, financial entries, documents, and audit logs are scoped strictly to your organization identifier with authenticated database security rules.',
      },
      {
        heading: 'Sensitive HR Records',
        body: 'Confidential employee PII and payroll records are separated into Administrator-only collections.',
      },
      {
        heading: 'Data Export & Deletion Rights',
        body: 'Workspace members may export records as CSV/JSON at any time and submit formal data export or account deletion requests under Billing → Support & Data Rights.',
      },
      {
        heading: 'Appearance Preferences',
        body: 'Theme, accent, density, and navigation settings are scoped per user account and stored privately under your profile preferences.',
      },
    ],
  },
  terms: {
    title: 'Terms of Service (Review-Ready Draft)',
    subtitle: 'Not certified legal advice — review with counsel before commercial launch',
    sections: [
      {
        heading: 'Authorized Access',
        body: 'Members may access only the organizations and modules explicitly authorized by their assigned role permissions.',
      },
      {
        heading: 'Audit Integrity',
        body: 'Posted journal entries, stock movements, and audit logs are designed to remain traceable. Corrections should be recorded using controlled reversals rather than deleting historical records.',
      },
      {
        heading: 'AI Proposal Review',
        body: 'AI Copilot analyses summarize authorized records and propose operational actions that require explicit human approval before execution.',
      },
      {
        heading: 'Subscriptions & Billing',
        body: 'Paid plans renew according to selected billing interval and payment method. Cancellation stops future renewals while keeping existing business records accessible and exportable.',
      },
    ],
  },
  acceptable_use: {
    title: 'Acceptable Use Policy (Review-Ready Draft)',
    subtitle: 'Not certified legal advice — review with counsel before commercial launch',
    sections: [
      {
        heading: 'Permitted Business Operations',
        body: 'Meridian BMS is intended for lawful accounting, inventory, CRM, HR, procurement, project management, and business intelligence workflows.',
      },
      {
        heading: 'Prohibited Conduct',
        body: 'Users must not upload unlawful content, attempt cross-tenant access, probe rate limits, share credentials, or submit abusive automated traffic against API or AI endpoints.',
      },
      {
        heading: 'Enforcement',
        body: 'Platform administrators reserve the right to suspend workspaces exhibiting malicious activity, payment fraud, or security abuse while preserving audit evidence.',
      },
    ],
  },
};

export function LandingPage() {
  const { signInWithGoogle, error } = useWorkspace();
  const [signingIn, setSigningIn] = useState(false);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [infoModal, setInfoModal] = useState<InfoModalKey>(null);

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch {
      // surfaced via context error
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-app text-ink overflow-x-clip">
      {/* Sticky Editorial Header */}
      <header className="sticky top-0 z-30 bg-surface/92 backdrop-blur border-b border-line">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a
            href="#top"
            className="flex items-center gap-2.5 font-display text-[15px] font-semibold tracking-[-0.02em] text-ink whitespace-nowrap shrink-0"
          >
            <span className="w-2.5 h-2.5 rounded-[2px] bg-accent shrink-0" aria-hidden="true" />
            Meridian BMS
          </a>

          <nav className="hidden lg:flex items-center gap-7 text-[13.5px] font-medium text-ink-secondary" aria-label="Main navigation">
            <a href="#product" className="hover:text-ink transition-colors whitespace-nowrap">Product</a>
            <a href="#solutions" className="hover:text-ink transition-colors whitespace-nowrap">Solutions</a>
            <a href="#features" className="hover:text-ink transition-colors whitespace-nowrap">Features</a>
            <a href="#pricing" className="hover:text-ink transition-colors whitespace-nowrap">Pricing</a>
            <a href="#security" className="hover:text-ink transition-colors whitespace-nowrap">Security</a>
            <a href="#about" className="hover:text-ink transition-colors whitespace-nowrap">About</a>
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <div className="hidden sm:block">
              <ThemeToggle />
            </div>
            <div className="sm:hidden">
              <ThemeToggle compact />
            </div>
            <button
              type="button"
              onClick={handleSignIn}
              disabled={signingIn}
              className="hidden sm:inline-flex items-center justify-center h-9 px-3.5 text-[13px] font-medium text-ink bg-surface border border-line-strong rounded-md hover:bg-secondary transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={handleSignIn}
              disabled={signingIn}
              className="inline-flex items-center justify-center h-9 px-3.5 sm:px-4 text-[13px] font-medium text-accent-fg bg-accent rounded-md hover:bg-accent-hover transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              {signingIn ? 'Connecting...' : 'Get started'}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="lg:hidden inline-flex items-center justify-center h-9 w-9 rounded-md border border-line bg-surface text-ink-secondary hover:text-ink cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-line bg-surface px-4 py-4 space-y-2 animate-view-in">
            {[
              ['#product', 'Product'],
              ['#solutions', 'Solutions'],
              ['#features', 'Features'],
              ['#pricing', 'Pricing'],
              ['#security', 'Security'],
              ['#about', 'About'],
            ].map(([href, label]) => (
              <a
                key={href}
                href={href}
                onClick={() => setMobileMenuOpen(false)}
                className="block py-2 text-sm font-medium text-ink-secondary hover:text-ink border-b border-line/60 last:border-0"
              >
                {label}
              </a>
            ))}
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                void handleSignIn();
              }}
              className="w-full mt-2 h-9 rounded-md border border-line-strong text-sm font-medium text-ink bg-secondary hover:bg-elevated cursor-pointer"
            >
              Sign in with Google
            </button>
          </div>
        )}
      </header>

      <main id="top">
        {/* 1. Hero Section */}
        <section id="product" className="max-w-7xl mx-auto px-4 sm:px-6 pt-10 pb-16 sm:pt-14 sm:pb-20">
          <div className="max-w-3xl">
            <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-accent mb-4">
              Enterprise Business Management System
            </p>
            <h1 className="font-display text-[40px] sm:text-[52px] lg:text-[60px] font-semibold tracking-[-0.032em] text-ink leading-[1.06] text-balance">
              Run your business with clarity.
            </h1>
            <p className="mt-5 text-[16px] sm:text-[18px] text-ink-secondary leading-[1.6] max-w-2xl">
              One centralized platform connecting double-entry accounting, inventory, sales CRM, procurement, human resources, projects, workflows, and specialist AI intelligence over your live company records.
            </p>

            {error && (
              <div className="mt-6 px-4 py-3 text-sm text-status-danger bg-status-danger-bg border border-status-danger/25 rounded-md max-w-xl">
                {error}
              </div>
            )}

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={handleSignIn}
                disabled={signingIn}
                className="inline-flex items-center gap-2 h-11 px-6 text-[14px] font-medium text-accent-fg bg-accent rounded-md hover:bg-accent-hover transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                {signingIn ? 'Connecting to Google...' : 'Get started'}
                <ArrowRight className="w-4 h-4" />
              </button>
              <a
                href="#solutions"
                className="inline-flex items-center justify-center h-11 px-5 text-[14px] font-medium text-ink bg-surface border border-line-strong rounded-md hover:bg-secondary transition-colors whitespace-nowrap"
              >
                Explore the platform
              </a>
            </div>
          </div>

          {/* Interactive Real-UI Workspace Preview (Illustrative layout only — no fake stats) */}
          <div className="mt-10 sm:mt-12 w-full min-w-0 rounded-xl border border-line-strong bg-surface shadow-token-card overflow-hidden">
            {/* Window Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 bg-secondary/75 border-b border-line">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-accent shrink-0" aria-hidden="true" />
                <span className="font-display text-[12.5px] font-semibold text-ink truncate">
                  Meridian Workspace
                </span>
                <span className="hidden sm:inline text-[11px] text-ink-muted border-l border-line-strong pl-2">
                  Workspace Preview — Sample layout
                </span>
              </div>

              <div className="inline-flex items-center p-0.5 bg-app border border-line rounded-md overflow-x-auto max-w-full" role="tablist" aria-label="Workspace preview tabs">
                {([
                  ['dashboard', 'Dashboard'],
                  ['finance', 'Finance Ledger'],
                  ['ai', 'AI Copilot'],
                ] as [PreviewTab, string][]).map(([key, label]) => {
                  const active = previewTab === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setPreviewTab(key)}
                      className={`px-3 py-1 text-[12px] font-medium rounded-[5px] whitespace-nowrap transition-colors cursor-pointer ${
                        active
                          ? 'bg-surface text-ink border border-line shadow-xs'
                          : 'text-ink-secondary hover:text-ink border border-transparent'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Interactive Preview Body */}
            <div className="grid lg:grid-cols-12 min-w-0 bg-app">
              {/* Mock Rail */}
              <div className="hidden lg:flex lg:col-span-3 flex-col gap-1 p-4 bg-sidebar border-r border-sidebar-line">
                <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-sidebar-muted">
                  Modules
                </p>
                {[
                  { label: 'Dashboard', icon: LayoutIcon, active: previewTab === 'dashboard' },
                  { label: 'Finance', icon: Wallet, active: previewTab === 'finance' },
                  { label: 'Sales & CRM', icon: TrendingUp, active: false },
                  { label: 'Inventory', icon: Package, active: false },
                  { label: 'Procurement', icon: ShoppingCart, active: false },
                  { label: 'AI Copilot', icon: Sparkles, active: previewTab === 'ai' },
                ].map((item) => (
                  <div
                    key={item.label}
                    className={`flex items-center gap-2.5 px-2.5 h-8 rounded-md text-[12.5px] font-medium ${
                      item.active ? 'bg-accent-soft text-accent' : 'text-sidebar-muted'
                    }`}
                  >
                    <item.icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </div>
                ))}
              </div>

              {/* Preview Canvas */}
              <div className="lg:col-span-9 p-4 sm:p-6 min-w-0">
                {previewTab === 'dashboard' && (
                  <div className="space-y-4 animate-view-in">
                    <div className="grid md:grid-cols-3 gap-3">
                      {[
                        { label: 'Revenue Tracking', tag: 'Live ledger', title: 'Live ledger totals', desc: 'Aggregated from active income transactions' },
                        { label: 'Receivables Ageing', tag: '0–90+ days', title: 'Ageing breakdown', desc: 'Automatic overdue invoice alerts' },
                        { label: 'Inventory Valuation', tag: 'Cost basis', title: 'Cost-basis balance', desc: 'Synced with sales & purchase orders' },
                      ].map((card) => (
                        <div key={card.label} className="bg-surface border border-line rounded-lg p-4 min-w-0">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-[11.5px] font-medium text-ink-secondary whitespace-nowrap">{card.label}</span>
                            <span className="text-[10.5px] font-mono text-accent bg-accent-soft px-1.5 py-0.5 rounded whitespace-nowrap shrink-0">
                              {card.tag}
                            </span>
                          </div>
                          <p className="mt-2.5 font-display text-[15px] font-semibold text-ink">
                            {card.title}
                          </p>
                          <p className="mt-1 text-[11.5px] text-ink-muted leading-snug">{card.desc}</p>
                        </div>
                      ))}
                    </div>

                    <div className="grid sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-7 bg-surface border border-line rounded-lg p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-[12.5px] font-semibold text-ink">Monthly Cash Flow Structure</span>
                          <span className="text-[11px] font-mono text-ink-muted">Income vs Expense</span>
                        </div>
                        <div className="grid grid-cols-6 gap-2 items-end h-24 pt-2 border-b border-line pb-1">
                          {[48, 62, 54, 78, 68, 86].map((h, i) => (
                            <div key={i} className="flex items-end gap-1 h-full">
                              <div className="w-1/2 rounded-t-[2px] bg-ink/80" style={{ height: `${h}%` }} />
                              <div className="w-1/2 rounded-t-[2px] bg-accent/85" style={{ height: `${Math.max(24, h - 22)}%` }} />
                            </div>
                          ))}
                        </div>
                        <p className="text-[11px] text-ink-muted">Illustrative layout proportions only — live charts reflect your database entries.</p>
                      </div>
                      <div className="sm:col-span-5 bg-surface border border-line rounded-lg p-4 space-y-2.5">
                        <span className="text-[12.5px] font-semibold text-ink block">Operational Queue</span>
                        {[
                          { title: 'Invoice payment review', module: 'Finance' },
                          { title: 'Reorder level check', module: 'Inventory' },
                          { title: 'AI action approval', module: 'AI Copilot' },
                        ].map((row) => (
                          <div key={row.title} className="flex items-center justify-between gap-2 py-1.5 border-b border-line last:border-0 text-xs">
                            <span className="text-ink truncate">{row.title}</span>
                            <span className="text-[10.5px] font-mono text-ink-muted shrink-0">{row.module}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {previewTab === 'finance' && (
                  <div className="space-y-4 animate-view-in">
                    <div className="bg-surface border border-line rounded-lg overflow-hidden">
                      <div className="px-4 py-3 bg-secondary/60 border-b border-line flex items-center justify-between">
                        <span className="text-[12.5px] font-semibold text-ink">Journal Entry Integrity Check</span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-status-success-bg text-status-success text-[11px] font-medium">
                          <CheckCircle2 className="w-3 h-3" />
                          Balanced
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="border-b border-line text-ink-secondary">
                            <tr>
                              <th className="text-left px-4 py-2 font-medium">Account</th>
                              <th className="text-left px-4 py-2 font-medium">Type</th>
                              <th className="text-right px-4 py-2 font-medium">Debit</th>
                              <th className="text-right px-4 py-2 font-medium">Credit</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            <tr>
                              <td className="px-4 py-2.5 text-ink font-medium">1100 · Accounts Receivable</td>
                              <td className="px-4 py-2.5 text-ink-secondary">Asset</td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink">Debit entry</td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink-muted">—</td>
                            </tr>
                            <tr>
                              <td className="px-4 py-2.5 text-ink font-medium">4000 · Operating Revenue</td>
                              <td className="px-4 py-2.5 text-ink-secondary">Revenue</td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink-muted">—</td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink">Credit entry</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                    <p className="text-[11.5px] text-ink-secondary">
                      Posted entries remain immutable for audit integrity. Corrections execute via atomic reversal entries preserving complete ledger lineage.
                    </p>
                  </div>
                )}

                {previewTab === 'ai' && (
                  <div className="space-y-3 animate-view-in">
                    <div className="bg-surface border border-line rounded-lg p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-line">
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                          <Sparkles className="w-3.5 h-3.5 text-accent" />
                          Multi-Specialist Orchestrator
                        </span>
                        <span className="text-[11px] font-mono text-ink-muted">7 domain specialists</span>
                      </div>
                      <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
                        {[
                          ['Finance Analyst', 'P&L, receivables ageing, cash position'],
                          ['Inventory Monitor', 'Reorder levels, valuation, slow stock'],
                          ['Sales Strategist', 'Pipeline stages, win rates, open deals'],
                          ['Operations Advisor', 'Overdue tasks, HR & procurement risks'],
                        ].map(([name, role]) => (
                          <div key={name} className="p-2.5 rounded-md bg-secondary/60 border border-line">
                            <p className="font-semibold text-ink">{name}</p>
                            <p className="text-[11px] text-ink-secondary mt-0.5">{role}</p>
                          </div>
                        ))}
                      </div>
                      <div className="pt-2 flex items-center justify-between gap-2 text-[11.5px] text-ink-secondary border-t border-line">
                        <span>Server-side tool trace + clickable record citations</span>
                        <span className="text-accent font-medium shrink-0">Approval required</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-line flex flex-wrap items-center gap-x-6 gap-y-2 text-[12.5px] text-ink-secondary">
            <span>Double-entry accounting</span>
            <span aria-hidden="true" className="hidden sm:inline text-line-strong">·</span>
            <span>Per-tenant database isolation</span>
            <span aria-hidden="true" className="hidden sm:inline text-line-strong">·</span>
            <span>Role-based access across 14 modules</span>
            <span aria-hidden="true" className="hidden sm:inline text-line-strong">·</span>
            <span>Light, dark &amp; personalized themes</span>
          </div>
        </section>

        {/* 2. Business Operations Overview */}
        <section id="solutions" className="border-t border-line bg-surface">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-20 lg:py-24">
            <div className="max-w-2xl mb-14">
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-accent mb-2.5">
                Unified Operations
              </p>
              <h2 className="font-display text-[30px] sm:text-[36px] font-semibold tracking-[-0.025em] text-ink leading-[1.15] text-balance">
                Every core discipline connected to one operational spine.
              </h2>
              <p className="mt-3 text-[15.5px] text-ink-secondary leading-relaxed">
                Replace scattered spreadsheets with consistent records where sales, purchasing, stock levels, project tasks, and financial statements reinforce each other automatically.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-10">
              {[
                { icon: Wallet, title: 'Finance & Accounting', desc: 'Chart of Accounts, balanced journals, atomic payments, budgets, and P&L exports.' },
                { icon: Package, title: 'Inventory & Stock', desc: 'SKUs, categories, cost valuation, reorder alerts, and append-only stock movement logs.' },
                { icon: ShoppingCart, title: 'Procurement', desc: 'Supplier directory, purchase orders, partial receipts, and automatic ledger posting.' },
                { icon: TrendingUp, title: 'Sales & CRM', desc: 'Customer profiles, deal pipeline stages, win rates, and order fulfillment tracking.' },
                { icon: UserCheck, title: 'Human Resources', desc: 'Departments, attendance, leave approvals, and admin-isolated payroll records.' },
                { icon: Briefcase, title: 'Projects & Tasks', desc: 'Deliverables, budgets, Kanban workflows, deadlines, and progress summaries.' },
                { icon: FileText, title: 'Documents & Workflows', desc: 'Centralized record archive, automation rules, and structured execution logs.' },
                { icon: BarChart3, title: 'Analytics & Reporting', desc: 'Theme-aware visualizations, period filters, CSV exports, and print-ready summaries.' },
              ].map((item) => (
                <div key={item.title} className="pt-5 border-t border-line">
                  <item.icon className="w-5 h-5 text-accent mb-3.5" strokeWidth={1.75} />
                  <h3 className="font-display text-[15.5px] font-semibold text-ink">{item.title}</h3>
                  <p className="mt-2 text-[14px] text-ink-secondary leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 3. Finance & Business Intelligence */}
        <section id="features" className="border-t border-line bg-app">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-20 lg:py-24 grid lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 space-y-5">
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-accent">
                Finance &amp; Accounting
              </p>
              <h2 className="font-display text-[30px] sm:text-[34px] font-semibold tracking-[-0.025em] text-ink leading-[1.15]">
                Audit-ready ledgers with zero reconciliation guesswork.
              </h2>
              <p className="text-[15px] text-ink-secondary leading-relaxed">
                Track revenue, expenses, and cash flow alongside true double-entry accounting. Every posted journal entry enforces equal debits and credits, while corrections use immutable reversal records.
              </p>
              <ul className="space-y-2.5 pt-2 text-[14px] text-ink">
                {[
                  'Configurable reporting currencies, tax rates, and fiscal year start',
                  'Atomic invoice payment recording synced to receivables and ledger',
                  'Real-time Trial Balance, AR/AP ageing buckets, and CSV/PDF exports',
                ].map((line) => (
                  <li key={line} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-status-success shrink-0 mt-0.5" />
                    <span className="text-ink-secondary">{line}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:col-span-6 bg-surface border border-line rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-line pb-3">
                <span className="font-display text-[14px] font-semibold text-ink">Core Financial Capabilities</span>
                <span className="text-[11px] font-mono text-ink-muted">Double-Entry</span>
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                {[
                  { label: 'Chart of Accounts', desc: 'Asset, liability, equity, revenue, and expense classes.' },
                  { label: 'Journal Entries', desc: 'Balanced lines with immutable posting and reversals.' },
                  { label: 'AR / AP Ageing', desc: 'Current, 1–30, 31–60, 61–90, and 90+ day visibility.' },
                  { label: 'Budgets & P&L', desc: 'Compare actual expenses against planned category limits.' },
                ].map((card) => (
                  <div key={card.label} className="p-4 rounded-lg bg-app border border-line">
                    <p className="text-[13.5px] font-semibold text-ink">{card.label}</p>
                    <p className="text-[12.5px] text-ink-secondary mt-1 leading-snug">{card.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 4. Inventory & Procurement */}
        <section className="border-t border-line bg-surface">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-20 lg:py-24 grid lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 order-2 lg:order-1 bg-app border border-line rounded-xl p-6 space-y-3">
              <div className="flex items-center justify-between pb-3 border-b border-line">
                <span className="font-display text-[14px] font-semibold text-ink">Inventory Flow Guarantees</span>
                <Layers className="w-4 h-4 text-accent" />
              </div>
              {[
                { step: '01', title: 'Purchase Order Issued', desc: 'Track supplier terms, expected delivery, and quantities.' },
                { step: '02', title: 'Stock Receipt Confirmed', desc: 'Atomic increment updates SKU balance and writes movement log.' },
                { step: '03', title: 'Sales Order Deducted', desc: 'Fulfilled orders reduce stock and prevent silent inventory drift.' },
                { step: '04', title: 'Low-Stock Alert Surfaced', desc: 'Items below reorder level appear in the executive alert bell.' },
              ].map((s) => (
                <div key={s.step} className="flex items-start gap-3.5 p-3 rounded-lg bg-surface border border-line">
                  <span className="font-mono text-[11px] font-semibold text-accent bg-accent-soft px-2 py-0.5 rounded shrink-0 mt-0.5">
                    {s.step}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-ink">{s.title}</p>
                    <p className="text-[12px] text-ink-secondary mt-0.5">{s.desc}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="lg:col-span-6 order-1 lg:order-2 space-y-5">
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-accent">
                Inventory &amp; Procurement
              </p>
              <h2 className="font-display text-[30px] sm:text-[34px] font-semibold tracking-[-0.025em] text-ink leading-[1.15]">
                Accurate stock quantities from supplier order to sale.
              </h2>
              <p className="text-[15px] text-ink-secondary leading-relaxed">
                Manage physical products and billable services side by side. Track cost valuation by category, document supplier terms, and review every stock adjustment through an append-only movement history.
              </p>
            </div>
          </div>
        </section>

        {/* 5. Customer & Sales Management */}
        <section className="border-t border-line bg-app">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-20 lg:py-24 grid lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-5 space-y-5">
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-accent">
                Sales &amp; CRM
              </p>
              <h2 className="font-display text-[30px] sm:text-[34px] font-semibold tracking-[-0.025em] text-ink leading-[1.15]">
                Clear pipeline visibility across every customer relationship.
              </h2>
              <p className="text-[15px] text-ink-secondary leading-relaxed">
                Centralize account profiles, lead qualification, weighted pipeline forecasts, and completed sales orders so commercial teams and finance share the same numbers.
              </p>
            </div>

            <div className="lg:col-span-7 grid sm:grid-cols-3 gap-4">
              {[
                { icon: Users, title: 'Customer Directory', desc: 'Contacts, company records, status history, and linked orders.' },
                { icon: GitBranch, title: 'Deal Pipeline', desc: 'Structured stages from qualified lead through negotiation and win.' },
                { icon: ClipboardCheck, title: 'Order Fulfillment', desc: 'Directly converts sales orders into inventory and billing records.' },
              ].map((card) => (
                <div key={card.title} className="bg-surface border border-line rounded-lg p-5">
                  <card.icon className="w-5 h-5 text-accent mb-3" strokeWidth={1.75} />
                  <h3 className="font-display text-[15px] font-semibold text-ink">{card.title}</h3>
                  <p className="mt-2 text-[13px] text-ink-secondary leading-relaxed">{card.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 6. AI Business Intelligence */}
        <section className="border-t border-line bg-surface">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-20 lg:py-24 grid lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-5 space-y-5">
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-accent">
                AI Business Intelligence
              </p>
              <h2 className="font-display text-[30px] sm:text-[34px] font-semibold tracking-[-0.025em] text-ink leading-[1.15]">
                Specialist insights grounded strictly in your records.
              </h2>
              <p className="text-[15px] text-ink-secondary leading-relaxed">
                Ask financial, operational, sales, or inventory questions in natural language. A central orchestrator dispatches specialist checks over authorized records, shows its tool trace, and queues consequential actions for human approval.
              </p>
            </div>

            <div className="lg:col-span-7 grid sm:grid-cols-2 gap-4">
              {[
                { title: 'Deterministic Tool Execution', desc: 'Queries authorized database state and calculates exact totals rather than guessing.' },
                { title: 'Record References & Trace', desc: 'Highlights cited invoices, SKUs, and execution steps behind each recommendation.' },
                { title: 'Role-Aware Boundaries', desc: 'Respects module permissions so staff only receive insights they are permitted to view.' },
                { title: 'Human-Approved Actions', desc: 'Managers and administrators explicitly approve or reject proposed workspace updates.' },
              ].map((card) => (
                <div key={card.title} className="bg-app border border-line rounded-lg p-5">
                  <Sparkles className="w-4 h-4 text-accent mb-2.5" strokeWidth={1.75} />
                  <h3 className="font-display text-[14.5px] font-semibold text-ink">{card.title}</h3>
                  <p className="mt-1.5 text-[13px] text-ink-secondary leading-relaxed">{card.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 7. Commercial Pricing & Plans */}
        <section id="pricing" className="border-t border-line bg-app">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-20 lg:py-24">
            <div className="max-w-2xl mb-10">
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-accent mb-2.5">
                Subscription Plans
              </p>
              <h2 className="font-display text-[30px] sm:text-[36px] font-semibold tracking-[-0.025em] text-ink leading-[1.15] text-balance">
                Transparent pricing built to scale with your organization.
              </h2>
              <p className="mt-3 text-[15px] text-ink-secondary leading-relaxed">
                Start with a 14-day Free Trial with no payment card required. Upgrade, downgrade, or add AI credit packs anytime while keeping full access to your business records.
              </p>
            </div>
            <PricingSection mode="marketing" onSelectPlan={() => void handleSignIn()} />
          </div>
        </section>

        {/* 8. Security & Trust */}
        <section id="security" className="border-t border-line bg-surface">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-20 lg:py-24">
            <div className="max-w-2xl mb-12">
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-accent mb-2.5">
                Security &amp; Governance
              </p>
              <h2 className="font-display text-[30px] sm:text-[34px] font-semibold tracking-[-0.025em] text-ink leading-[1.15]">
                Built around verifiable access controls and auditability.
              </h2>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {[
                { icon: ShieldCheck, title: 'Verified Authentication', desc: 'Google authentication guards database reads, writes, and server-side AI endpoints.' },
                { icon: Lock, title: 'Tenant Isolation', desc: 'Every record lives under its organization scope enforced directly by database rules.' },
                { icon: Users, title: 'Granular RBAC', desc: 'Built-in Admin, Manager, Employee, and custom module permissions across 14 areas.' },
                { icon: BookOpen, title: 'Append-Only Audit Trail', desc: 'Critical ledger, stock, and administrative actions record immutable audit events.' },
              ].map((item) => (
                <div key={item.title} className="bg-surface border border-line rounded-lg p-5">
                  <item.icon className="w-5 h-5 text-accent mb-3" strokeWidth={1.75} />
                  <h3 className="font-display text-[15px] font-semibold text-ink">{item.title}</h3>
                  <p className="mt-2 text-[13px] text-ink-secondary leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 8. About & Final Call to Action */}
        <section id="about" className="border-t border-line bg-surface">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-20 lg:py-24 text-center">
            <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-accent mb-3">
              Ready to centralize operations
            </p>
            <h2 className="font-display text-[32px] sm:text-[40px] font-semibold tracking-[-0.028em] text-ink leading-[1.12] text-balance">
              Calm, dependable software for growing organizations.
            </h2>
            <p className="mt-4 text-[15.5px] text-ink-secondary leading-relaxed max-w-2xl mx-auto">
              Launch your private Meridian BMS workspace tailored to your industry, currency, and fiscal calendar—complete with light, dark, and personalized appearance controls for every team member.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
              <button
                type="button"
                onClick={handleSignIn}
                disabled={signingIn}
                className="inline-flex items-center gap-2 h-11 px-6 text-[14px] font-medium text-accent-fg bg-accent rounded-md hover:bg-accent-hover transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                {signingIn ? 'Connecting...' : 'Get started'}
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setInfoModal('docs')}
                className="inline-flex items-center justify-center h-11 px-5 text-[14px] font-medium text-ink bg-surface border border-line-strong rounded-md hover:bg-secondary transition-colors whitespace-nowrap cursor-pointer"
              >
                Read documentation
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* 9. Footer */}
      <footer className="border-t border-line bg-app">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-8">
            <div>
              <div className="flex items-center gap-2.5 font-display text-[15px] font-semibold text-ink">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-accent shrink-0" aria-hidden="true" />
                Meridian BMS
              </div>
              <p className="text-[12.5px] text-ink-secondary mt-2 max-w-xs">
                Centralized enterprise operations, double-entry accounting, and role-aware AI intelligence.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 text-[13px] font-medium text-ink-secondary">
              <a href="#product" className="hover:text-ink transition-colors">Product</a>
              <a href="#solutions" className="hover:text-ink transition-colors">Solutions</a>
              <a href="#pricing" className="hover:text-ink transition-colors">Pricing</a>
              <button type="button" onClick={() => setInfoModal('docs')} className="hover:text-ink transition-colors cursor-pointer">
                Documentation
              </button>
              <a href="#security" className="hover:text-ink transition-colors">Security</a>
              <button type="button" onClick={() => setInfoModal('contact')} className="hover:text-ink transition-colors cursor-pointer">
                Contact
              </button>
              <button type="button" onClick={() => setInfoModal('privacy')} className="hover:text-ink transition-colors cursor-pointer">
                Privacy (Draft)
              </button>
              <button type="button" onClick={() => setInfoModal('terms')} className="hover:text-ink transition-colors cursor-pointer">
                Terms (Draft)
              </button>
              <button type="button" onClick={() => setInfoModal('acceptable_use')} className="hover:text-ink transition-colors cursor-pointer">
                Acceptable Use (Draft)
              </button>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-line flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-[12px] text-ink-muted">
            <span>Meridian BMS — Enterprise Business Management System</span>
            <span>Real-time cloud workspace</span>
          </div>
        </div>
      </footer>

      {/* Footer Info Modal */}
      {infoModal && (
        <Modal
          open={true}
          onClose={() => setInfoModal(null)}
          title={INFO_CONTENT[infoModal].title}
          subtitle={INFO_CONTENT[infoModal].subtitle}
          maxWidth="max-w-lg"
        >
          <div className="space-y-4">
            {INFO_CONTENT[infoModal].sections.map((s) => (
              <div key={s.heading} className="space-y-1">
                <h3 className="font-display text-[13.5px] font-semibold text-ink">{s.heading}</h3>
                <p className="text-[13px] text-ink-secondary leading-relaxed">{s.body}</p>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

function LayoutIcon({ className }: { className?: string }) {
  return <BarChart3 className={className} />;
}
