import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Printer } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { useTheme } from '../context/ThemeContext';
import {
  buildCsv,
  computeFinancialSummary,
  computeHrSummary,
  computeInventorySummary,
  computeSalesSummary,
  formatCurrency,
} from '../lib/calculations';
import { triggerFileDownload } from '../lib/db';
import { Button, EmptyState, PageHeader, StatMetric, useToast } from '../components/ui';

export function ReportsView() {
  const { organization, data, canRead } = useWorkspace();
  const { chartColors } = useTheme();
  const { notify } = useToast();
  const currency = organization?.currency || 'USD';
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const fin = useMemo(
    () =>
      computeFinancialSummary(
        data.transactions,
        data.invoices,
        new Date().toISOString().slice(0, 10),
        startDate || undefined,
        endDate || undefined,
      ),
    [data.transactions, data.invoices, startDate, endDate],
  );
  const inv = useMemo(() => computeInventorySummary(data.products), [data.products]);
  const sales = useMemo(() => computeSalesSummary(data.sales, data.leads, data.customers), [data.sales, data.leads, data.customers]);
  const hr = useMemo(
    () => computeHrSummary(data.employees, data.attendance, data.leaveRequests, data.payrollRuns, data.performanceReviews),
    [data.employees, data.attendance, data.leaveRequests, data.payrollRuns, data.performanceReviews],
  );

  const tooltipStyle = {
    backgroundColor: chartColors.tooltipBg,
    borderColor: chartColors.tooltipBorder,
    color: chartColors.tooltipText,
    borderRadius: 6,
    fontSize: 12,
  };

  const downloadExecutiveCsv = () => {
    const csv = buildCsv(
      ['Metric', 'Value', 'Notes'],
      [
        ['Organization', organization?.name || '', organization?.industry || ''],
        ['Reporting Period', `${startDate || 'All time'} to ${endDate || 'Present'}`, currency],
        ['Total Revenue', fin.totalRevenue, 'Active income transactions'],
        ['Total Expenses', fin.totalExpenses, 'Active expense transactions'],
        ['Net Profit', fin.netProfit, `${fin.profitMarginPct}% margin`],
        ['Outstanding Invoices', fin.outstandingInvoicesAmount, `${fin.overdueInvoicesCount} overdue`],
        ['Inventory Cost Valuation', inv.costValuation, `${inv.totalUnits} units`],
        ['Completed Sales Revenue', sales.totalSalesRevenue, `${sales.totalSalesOrders} orders`],
        ['Open Pipeline Value', sales.pipelineValue, `Weighted: ${sales.weightedPipeline}`],
        ['Active Employees', hr.activeCount, `${hr.attendanceRatePct}% attendance`],
      ],
    );
    triggerFileDownload(`executive-report-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    notify('Executive summary CSV downloaded.');
  };

  const hasData = data.transactions.length > 0 || data.products.length > 0 || data.leads.length > 0 || data.employees.length > 0;

  return (
    <div>
      <PageHeader
        title="Reports & Analytics"
        subtitle="Cross-module business intelligence derived exclusively from live database records"
        actions={
          <>
            <input
              type="date"
              aria-label="Filter start date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="h-8 px-2 text-xs bg-surface text-ink border border-line-strong rounded-md"
            />
            <input
              type="date"
              aria-label="Filter end date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="h-8 px-2 text-xs bg-surface text-ink border border-line-strong rounded-md"
            />
            <Button variant="secondary" size="sm" onClick={downloadExecutiveCsv}>
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </Button>
            <Button variant="dark" size="sm" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5" />
              Print / PDF
            </Button>
          </>
        }
      />

      {!hasData ? (
        <EmptyState
          title="No analytics available yet"
          description="Charts and downloadable summaries will populate automatically once financial transactions, inventory, sales, or employee records are entered."
        />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatMetric label="Revenue" value={formatCurrency(fin.totalRevenue, currency)} />
            <StatMetric label="Expenses" value={formatCurrency(fin.totalExpenses, currency)} />
            <StatMetric label="Net Profit Margin" value={`${fin.profitMarginPct}%`} tone={fin.netProfit >= 0 ? 'positive' : 'danger'} />
            <StatMetric label="Sales Win Rate" value={`${sales.winRatePct}%`} meta={`${sales.repeatCustomers} repeat customers`} />
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            {canRead('finance') && (
              <div className="bg-surface border border-line rounded-lg p-5">
                <h2 className="font-display text-[15px] font-semibold text-ink mb-1">Net Profitability Trend</h2>
                <p className="text-xs text-ink-secondary mb-4">Monthly net cash flow (income minus expenses)</p>
                {fin.cashFlowSeries.length === 0 ? (
                  <p className="text-xs text-ink-secondary py-14 text-center">No ledger entries in selected period.</p>
                ) : (
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={fin.cashFlowSeries}>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} vertical={false} />
                        <XAxis dataKey="month" tick={{ fontSize: 11, fill: chartColors.axisText }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 11, fill: chartColors.axisText }} axisLine={false} tickLine={false} width={56} />
                        <Tooltip contentStyle={tooltipStyle} labelStyle={{ color: chartColors.tooltipText, fontWeight: 600 }} formatter={(val) => formatCurrency(Number(val ?? 0), currency)} />
                        <Area type="monotone" dataKey="net" name="Net Profit" stroke={chartColors.primary} fill={chartColors.areaFill} strokeWidth={2} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            )}

            {canRead('inventory') && (
              <div className="bg-surface border border-line rounded-lg p-5">
                <h2 className="font-display text-[15px] font-semibold text-ink mb-1">Inventory Valuation by Category</h2>
                <p className="text-xs text-ink-secondary mb-4">Cost valuation across tracked product categories</p>
                {inv.categoryValuation.length === 0 ? (
                  <p className="text-xs text-ink-secondary py-14 text-center">No physical inventory products logged yet.</p>
                ) : (
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={inv.categoryValuation}>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: chartColors.axisText }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 11, fill: chartColors.axisText }} axisLine={false} tickLine={false} width={56} />
                        <Tooltip contentStyle={tooltipStyle} labelStyle={{ color: chartColors.tooltipText, fontWeight: 600 }} formatter={(val) => formatCurrency(Number(val ?? 0), currency)} />
                        <Bar dataKey="value" name="Cost Value" fill={chartColors.secondary} radius={[3, 3, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            )}

            {canRead('sales') && (
              <div className="bg-surface border border-line rounded-lg p-5">
                <h2 className="font-display text-[15px] font-semibold text-ink mb-1">Pipeline Value by Stage</h2>
                <p className="text-xs text-ink-secondary mb-4">Estimated value across sales funnel stages</p>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={sales.pipelineByStage}>
                      <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} vertical={false} />
                      <XAxis dataKey="stage" tick={{ fontSize: 11, fill: chartColors.axisText }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 11, fill: chartColors.axisText }} axisLine={false} tickLine={false} width={56} />
                      <Tooltip contentStyle={tooltipStyle} labelStyle={{ color: chartColors.tooltipText, fontWeight: 600 }} formatter={(val) => formatCurrency(Number(val ?? 0), currency)} />
                      <Bar dataKey="value" name="Estimated Value" fill={chartColors.primary} radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {canRead('employees') && (
              <div className="bg-surface border border-line rounded-lg p-5">
                <h2 className="font-display text-[15px] font-semibold text-ink mb-1">Headcount by Department</h2>
                <p className="text-xs text-ink-secondary mb-4">Active and on-leave personnel distribution</p>
                {hr.byDepartment.length === 0 ? (
                  <p className="text-xs text-ink-secondary py-14 text-center">No employees registered yet.</p>
                ) : (
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={hr.byDepartment}>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: chartColors.axisText }} axisLine={false} tickLine={false} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: chartColors.axisText }} axisLine={false} tickLine={false} width={36} />
                        <Tooltip contentStyle={tooltipStyle} labelStyle={{ color: chartColors.tooltipText, fontWeight: 600 }} />
                        <Bar dataKey="count" name="Employees" fill={chartColors.muted} radius={[3, 3, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
