import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, ArrowUpRight, SlidersHorizontal } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { useTheme } from '../context/ThemeContext';
import { computeArApAgeing } from '../lib/accounting';
import {
  computeFinancialSummary,
  computeHrSummary,
  computeInventorySummary,
  computeProjectSummary,
  computeSalesSummary,
  formatCurrency,
} from '../lib/calculations';
import type { ModuleKey } from '../lib/types';
import { Button, EmptyState, PageHeader, StatMetric, StatusText } from '../components/ui';

type WidgetKey = 'cashflow' | 'alerts' | 'pipeline' | 'expenses' | 'ageing' | 'activity';

const DEFAULT_WIDGETS: Record<WidgetKey, boolean> = {
  cashflow: true,
  alerts: true,
  pipeline: true,
  expenses: true,
  ageing: true,
  activity: true,
};

const STORAGE_KEY = 'meridian_bms_dashboard_widgets_v1';

export function DashboardView({ onNavigate }: { onNavigate: (mod: ModuleKey) => void }) {
  const { organization, data, canRead, member } = useWorkspace();
  const { chartColors } = useTheme();
  const currency = organization?.currency || 'USD';

  const [widgets, setWidgets] = useState<Record<WidgetKey, boolean>>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) return { ...DEFAULT_WIDGETS, ...(JSON.parse(saved) as Partial<Record<WidgetKey, boolean>>) };
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_WIDGETS;
  });
  const [customizeOpen, setCustomizeOpen] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(widgets));
    } catch {
      // Ignore storage errors
    }
  }, [widgets]);

  const fin = useMemo(
    () => computeFinancialSummary(data.transactions, data.invoices),
    [data.transactions, data.invoices],
  );
  const ageing = useMemo(
    () => computeArApAgeing(data.invoices, data.purchaseOrders),
    [data.invoices, data.purchaseOrders],
  );
  const inv = useMemo(() => computeInventorySummary(data.products), [data.products]);
  const sales = useMemo(
    () => computeSalesSummary(data.sales, data.leads, data.customers),
    [data.sales, data.leads, data.customers],
  );
  const hr = useMemo(
    () =>
      computeHrSummary(
        data.employees,
        data.attendance,
        data.leaveRequests,
        data.payrollRuns,
        data.performanceReviews,
      ),
    [data.employees, data.attendance, data.leaveRequests, data.payrollRuns, data.performanceReviews],
  );
  const proj = useMemo(
    () => computeProjectSummary(data.projects, data.tasks),
    [data.projects, data.tasks],
  );

  const hasAnyRecords =
    data.transactions.length > 0 ||
    data.products.length > 0 ||
    data.customers.length > 0 ||
    data.sales.length > 0 ||
    data.employees.length > 0 ||
    data.projects.length > 0 ||
    data.journalEntries.length > 0;

  const pendingTasks = data.tasks.filter((t) => t.status !== 'done').slice(0, 5);
  const pendingProposals = data.aiProposals.filter((p) => p.status === 'pending').slice(0, 4);

  const toggleWidget = (key: WidgetKey) => {
    setWidgets((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div>
      <PageHeader
        title="Executive Dashboard"
        subtitle={`${organization?.name || 'Organization'} · ${organization?.industry || ''} · Reporting currency: ${currency}`}
        actions={
          <div className="flex items-center gap-2 relative">
            <Button variant="secondary" size="sm" onClick={() => setCustomizeOpen((o) => !o)}>
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Customize
            </Button>
            {canRead('ai') && (
              <Button variant="primary" size="sm" onClick={() => onNavigate('ai')}>
                Ask AI Copilot
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Button>
            )}
            {customizeOpen && (
              <div className="absolute right-0 top-10 w-60 bg-elevated border border-line rounded-lg shadow-token-popover p-3 z-30 space-y-2 text-xs">
                <p className="font-semibold text-ink pb-1 border-b border-line">Visible Widgets</p>
                {([
                  ['cashflow', 'Cash Flow Chart'],
                  ['alerts', 'Alerts & Pending Tasks'],
                  ['ageing', 'AR vs AP Summary'],
                  ['pipeline', 'Sales Pipeline'],
                  ['expenses', 'Top Expense Categories'],
                  ['activity', 'Recent Audit Activity'],
                ] as [WidgetKey, string][]).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-ink-secondary hover:text-ink cursor-pointer py-0.5">
                    <input type="checkbox" checked={widgets[key]} onChange={() => toggleWidget(key)} />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        }
      />

      {!hasAnyRecords ? (
        <EmptyState
          title="Your workspace is ready"
          description="No business records have been entered yet. Start by recording a transaction, initializing your Chart of Accounts, adding inventory items, or registering a customer. Every figure below reflects live database records only."
          actionLabel={canRead('finance') ? 'Open Finance' : 'Open Projects'}
          onAction={() => onNavigate(canRead('finance') ? 'finance' : 'projects')}
        />
      ) : (
        <div className="space-y-6">
          {/* Primary KPI Row */}
          {canRead('finance') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <StatMetric
                label="Total Revenue"
                value={formatCurrency(fin.totalRevenue, currency)}
                meta={`${data.transactions.filter((t) => t.type === 'income' && t.status !== 'void').length} income records`}
              />
              <StatMetric
                label="Total Expenses"
                value={formatCurrency(fin.totalExpenses, currency)}
                meta={`${data.transactions.filter((t) => t.type === 'expense' && t.status !== 'void').length} expense records`}
              />
              <StatMetric
                label="Net Profit & Loss"
                value={formatCurrency(fin.netProfit, currency)}
                meta={`${fin.profitMarginPct}% profit margin`}
                tone={fin.netProfit >= 0 ? 'positive' : 'danger'}
              />
              <StatMetric
                label="Receivables Open"
                value={formatCurrency(fin.outstandingInvoicesAmount, currency)}
                meta={
                  fin.overdueInvoicesCount > 0
                    ? `${fin.overdueInvoicesCount} overdue · ${fin.outstandingInvoicesCount} open`
                    : `${fin.outstandingInvoicesCount} open invoices`
                }
                tone={fin.overdueInvoicesCount > 0 ? 'danger' : 'neutral'}
              />
            </div>
          )}

          {/* Secondary Operational KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {canRead('sales') && (
              <StatMetric
                label="Sales Revenue"
                value={formatCurrency(sales.totalSalesRevenue, currency)}
                meta={`${sales.totalSalesOrders} completed orders · ${sales.winRatePct}% win rate`}
              />
            )}
            {canRead('inventory') && (
              <StatMetric
                label="Inventory Valuation (Cost)"
                value={formatCurrency(inv.costValuation, currency)}
                meta={
                  inv.lowStockProducts.length > 0
                    ? `${inv.lowStockProducts.length} low-stock alerts`
                    : `${inv.physicalProducts} products · ${inv.totalUnits} units`
                }
                tone={inv.lowStockProducts.length > 0 ? 'warning' : 'neutral'}
              />
            )}
            {canRead('employees') && (
              <StatMetric
                label="Active Workforce"
                value={String(hr.activeCount)}
                meta={`${hr.attendanceRatePct}% attendance · ${hr.pendingLeaveCount} pending leave`}
              />
            )}
            {canRead('projects') && (
              <StatMetric
                label="Project Completion"
                value={`${proj.completionPct}%`}
                meta={`${proj.activeProjects} active · ${proj.overdueTasks} overdue tasks`}
                tone={proj.overdueTasks > 0 ? 'warning' : 'neutral'}
              />
            )}
          </div>

          {/* Cash Flow + Alerts Rail */}
          {(widgets.cashflow || widgets.alerts) && (
            <div className="grid lg:grid-cols-12 gap-6">
              {widgets.cashflow && canRead('finance') && (
                <div className={`${widgets.alerts ? 'lg:col-span-8' : 'lg:col-span-12'} bg-surface border border-line rounded-lg p-5`}>
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h2 className="font-display text-[15px] font-semibold text-ink">Cash Flow Overview</h2>
                      <p className="text-xs text-ink-secondary">Monthly income vs. expenses from active ledger entries</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('finance')}
                      className="text-xs font-medium text-accent hover:text-accent-hover cursor-pointer"
                    >
                      Open ledger
                    </button>
                  </div>
                  {fin.cashFlowSeries.length === 0 ? (
                    <p className="text-[13px] text-ink-secondary py-16 text-center">No cash flow transactions logged yet.</p>
                  ) : (
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={fin.cashFlowSeries} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} vertical={false} />
                          <XAxis dataKey="month" tick={{ fontSize: 11, fill: chartColors.axisText }} axisLine={false} tickLine={false} />
                          <YAxis tick={{ fontSize: 11, fill: chartColors.axisText }} axisLine={false} tickLine={false} width={56} />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: chartColors.tooltipBg,
                              borderColor: chartColors.tooltipBorder,
                              color: chartColors.tooltipText,
                              borderRadius: 6,
                              fontSize: 12,
                            }}
                            labelStyle={{ color: chartColors.tooltipText, fontWeight: 600 }}
                            formatter={(val) => formatCurrency(Number(val ?? 0), currency)}
                          />
                          <Bar dataKey="income" name="Income" fill={chartColors.secondary} radius={[3, 3, 0, 0]} />
                          <Bar dataKey="expenses" name="Expenses" fill={chartColors.primary} radius={[3, 3, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              )}

              {widgets.alerts && (
                <div className={`${widgets.cashflow && canRead('finance') ? 'lg:col-span-4' : 'lg:col-span-12'} space-y-4`}>
                  {canRead('inventory') && inv.lowStockProducts.length > 0 && (
                    <div className="bg-surface border border-line rounded-lg p-5">
                      <div className="flex items-center gap-2 mb-3">
                        <AlertTriangle className="w-4 h-4 text-status-warning" />
                        <h2 className="font-display text-[13.5px] font-semibold text-ink">Low-Stock Alerts</h2>
                      </div>
                      <div className="divide-y divide-line">
                        {inv.lowStockProducts.slice(0, 4).map((p) => (
                          <div key={p.id} className="py-2 flex items-center justify-between text-xs gap-2">
                            <span className="text-ink truncate">{p.name}</span>
                            <span className="font-mono tabular-nums text-status-danger shrink-0">
                              {p.stockQty} / {p.reorderLevel} {p.unit}
                            </span>
                          </div>
                        ))}
                      </div>
                      <button type="button" onClick={() => onNavigate('inventory')} className="mt-3 text-xs font-medium text-accent hover:text-accent-hover cursor-pointer">
                        Manage stock
                      </button>
                    </div>
                  )}

                  {canRead('projects') && (
                    <div className="bg-surface border border-line rounded-lg p-5">
                      <div className="flex items-center justify-between mb-3">
                        <h2 className="font-display text-[13.5px] font-semibold text-ink">Open Tasks</h2>
                        <button type="button" onClick={() => onNavigate('projects')} className="text-xs font-medium text-accent hover:text-accent-hover cursor-pointer">
                          Kanban
                        </button>
                      </div>
                      {pendingTasks.length === 0 ? (
                        <p className="text-xs text-ink-secondary">No open tasks assigned.</p>
                      ) : (
                        <div className="divide-y divide-line">
                          {pendingTasks.map((t) => (
                            <div key={t.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <p className="text-ink truncate">{t.title}</p>
                                <p className="text-ink-muted font-mono text-[11px]">{t.dueDate || 'No deadline'}</p>
                              </div>
                              <StatusText status={t.priority} />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {canRead('ai') && pendingProposals.length > 0 && (member?.role === 'admin' || member?.role === 'manager') && (
                    <div className="bg-surface border border-line rounded-lg p-5">
                      <div className="flex items-center justify-between mb-3">
                        <h2 className="font-display text-[13.5px] font-semibold text-ink">Pending Approvals</h2>
                        <button type="button" onClick={() => onNavigate('ai')} className="text-xs font-medium text-accent hover:text-accent-hover cursor-pointer">
                          Review
                        </button>
                      </div>
                      <div className="divide-y divide-line">
                        {pendingProposals.map((p) => (
                          <div key={p.id} className="py-2 text-xs">
                            <p className="text-ink font-medium truncate">{p.title}</p>
                            <p className="text-ink-secondary">{p.targetModule}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* AR/AP Summary */}
          {widgets.ageing && canRead('finance') && (ageing.ar.count > 0 || ageing.ap.count > 0) && (
            <div className="grid md:grid-cols-2 gap-6">
              <div className="bg-surface border border-line rounded-lg p-5 space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-[13.5px] font-semibold text-ink">Accounts Receivable Ageing</h2>
                  <span className="font-mono tabular-nums text-xs font-semibold text-ink">{formatCurrency(ageing.ar.total, currency)}</span>
                </div>
                <div className="grid grid-cols-5 gap-2 text-center pt-2">
                  {[
                    ['Current', ageing.ar.current],
                    ['1-30d', ageing.ar.days1to30],
                    ['31-60d', ageing.ar.days31to60],
                    ['61-90d', ageing.ar.days61to90],
                    ['90+d', ageing.ar.days90plus],
                  ].map(([lbl, val]) => (
                    <div key={String(lbl)} className="bg-app border border-line rounded p-2">
                      <p className="text-[10px] text-ink-secondary">{lbl}</p>
                      <p className="text-xs font-mono tabular-nums font-semibold text-ink mt-0.5">{formatCurrency(Number(val), currency)}</p>
                    </div>
                  ))}
                </div>
              </div>
              <div className="bg-surface border border-line rounded-lg p-5 space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-[13.5px] font-semibold text-ink">Accounts Payable Ageing</h2>
                  <span className="font-mono tabular-nums text-xs font-semibold text-ink">{formatCurrency(ageing.ap.total, currency)}</span>
                </div>
                <div className="grid grid-cols-5 gap-2 text-center pt-2">
                  {[
                    ['Current', ageing.ap.current],
                    ['1-30d', ageing.ap.days1to30],
                    ['31-60d', ageing.ap.days31to60],
                    ['61-90d', ageing.ap.days61to90],
                    ['90+d', ageing.ap.days90plus],
                  ].map(([lbl, val]) => (
                    <div key={String(lbl)} className="bg-app border border-line rounded p-2">
                      <p className="text-[10px] text-ink-secondary">{lbl}</p>
                      <p className="text-xs font-mono tabular-nums font-semibold text-ink mt-0.5">{formatCurrency(Number(val), currency)}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Pipeline + Expense Breakdown */}
          {(widgets.pipeline || widgets.expenses) && (
            <div className="grid lg:grid-cols-2 gap-6">
              {widgets.pipeline && canRead('sales') && (
                <div className="bg-surface border border-line rounded-lg p-5">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h2 className="font-display text-[15px] font-semibold text-ink">Sales Pipeline</h2>
                      <p className="text-xs text-ink-secondary">
                        Open {formatCurrency(sales.pipelineValue, currency)} · Weighted {formatCurrency(sales.weightedPipeline, currency)}
                      </p>
                    </div>
                    <button type="button" onClick={() => onNavigate('sales')} className="text-xs font-medium text-accent hover:text-accent-hover cursor-pointer">
                      Open sales
                    </button>
                  </div>
                  <div className="divide-y divide-line">
                    {sales.pipelineByStage.map((s) => (
                      <div key={s.stage} className="py-2.5 flex items-center justify-between text-xs">
                        <span className="capitalize text-ink font-medium">{s.stage}</span>
                        <span className="text-ink-secondary">{s.count} deals</span>
                        <span className="font-mono tabular-nums text-ink font-medium">{formatCurrency(s.value, currency)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {widgets.expenses && canRead('finance') && (
                <div className="bg-surface border border-line rounded-lg p-5">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h2 className="font-display text-[15px] font-semibold text-ink">Top Expense Categories</h2>
                      <p className="text-xs text-ink-secondary">Aggregated from active expense ledger entries</p>
                    </div>
                  </div>
                  {fin.expensesByCategory.length === 0 ? (
                    <p className="text-xs text-ink-secondary py-8 text-center">No expenses recorded yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {fin.expensesByCategory.slice(0, 6).map((cat) => {
                        const pct = fin.totalExpenses > 0 ? Math.min(100, (cat.value / fin.totalExpenses) * 100) : 0;
                        return (
                          <div key={cat.name} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-ink truncate">{cat.name}</span>
                              <span className="font-mono tabular-nums text-ink-secondary">
                                {formatCurrency(cat.value, currency)} ({pct.toFixed(0)}%)
                              </span>
                            </div>
                            <div className="h-1.5 w-full bg-secondary rounded-full overflow-hidden">
                              <div className="h-full bg-accent rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Recent Audit Activity */}
          {widgets.activity && member?.role === 'admin' && data.auditLogs.length > 0 && (
            <div className="bg-surface border border-line rounded-lg p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-display text-[15px] font-semibold text-ink">Recent Audit Activity</h2>
                <button type="button" onClick={() => onNavigate('settings')} className="text-xs font-medium text-accent hover:text-accent-hover cursor-pointer">
                  View audit log
                </button>
              </div>
              <div className="divide-y divide-line">
                {data.auditLogs.slice(0, 5).map((log) => (
                  <div key={log.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <span className="font-medium text-ink">{log.summary}</span>
                      <span className="text-ink-muted ml-2">by {log.actorEmail}</span>
                    </div>
                    <span className="font-mono text-[11px] text-ink-muted uppercase shrink-0">{log.module}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
