import type {
  AttendanceRecord,
  Budget,
  Customer,
  Employee,
  FinancialTransaction,
  Invoice,
  Lead,
  LeaveRequest,
  OrgMember,
  PayrollRun,
  PerformanceReview,
  Product,
  Project,
  PurchaseOrder,
  SaleOrder,
  Supplier,
  TaskItem,
  WorkspaceData,
} from './types';

export function formatCurrency(value: number, currency = 'USD'): string {
  const safe = Number.isFinite(value) ? value : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: Math.abs(safe) >= 1000 ? 0 : 2,
    }).format(safe);
  } catch {
    return `${currency} ${safe.toFixed(2)}`;
  }
}

export function formatCurrencyExact(value: number, currency = 'USD'): string {
  const safe = Number.isFinite(value) ? value : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `${currency} ${safe.toFixed(2)}`;
  }
}

export function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

export function buildCsv(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return [headerLine, ...bodyLines].join('\r\n');
}

export function isDateInPeriod(dateStr: string, startDate?: string, endDate?: string): boolean {
  if (!dateStr) return false;
  if (startDate && dateStr < startDate) return false;
  if (endDate && dateStr > endDate) return false;
  return true;
}

export function computeLineTotals(
  items: { quantity: number; unitPrice: number }[],
  taxRatePercent: number,
): { subtotal: number; taxAmount: number; total: number } {
  const subtotal = round2(
    items.reduce((sum, item) => sum + Math.max(0, item.quantity) * Math.max(0, item.unitPrice), 0),
  );
  const clampedRate = Math.max(0, Math.min(100, Number.isFinite(taxRatePercent) ? taxRatePercent : 0));
  const taxAmount = round2(subtotal * (clampedRate / 100));
  return { subtotal, taxAmount, total: round2(subtotal + taxAmount) };
}

export function isInvoiceOverdue(invoice: Invoice, todayIso: string): boolean {
  if (invoice.docType !== 'invoice') return false;
  if (invoice.status === 'paid' || invoice.status === 'cancelled' || invoice.status === 'draft') return false;
  return Boolean(invoice.dueDate && invoice.dueDate < todayIso && invoice.amountPaid < invoice.total);
}

export interface MonthlyCashFlowPoint {
  month: string;
  income: number;
  expenses: number;
  net: number;
}

export interface FinancialSummary {
  totalRevenue: number;
  totalExpenses: number;
  netProfit: number;
  profitMarginPct: number;
  outstandingInvoicesAmount: number;
  outstandingInvoicesCount: number;
  overdueInvoicesCount: number;
  cashFlowSeries: MonthlyCashFlowPoint[];
  expensesByCategory: { name: string; value: number }[];
}

export function computeFinancialSummary(
  transactions: FinancialTransaction[],
  invoices: Invoice[],
  todayIso = new Date().toISOString().slice(0, 10),
  periodStart?: string,
  periodEnd?: string,
): FinancialSummary {
  const activeTx = transactions.filter(
    (t) => t.status !== 'void' && isDateInPeriod(t.date, periodStart, periodEnd),
  );

  let totalRevenue = 0;
  let totalExpenses = 0;
  const monthlyMap = new Map<string, { income: number; expenses: number }>();
  const expenseCatMap = new Map<string, number>();

  for (const tx of activeTx) {
    const monthKey = (tx.date || '').slice(0, 7) || 'Unknown';
    const bucket = monthlyMap.get(monthKey) ?? { income: 0, expenses: 0 };
    if (tx.type === 'income') {
      totalRevenue += tx.amount;
      bucket.income += tx.amount;
    } else {
      totalExpenses += tx.amount;
      bucket.expenses += tx.amount;
      expenseCatMap.set(tx.category, round2((expenseCatMap.get(tx.category) ?? 0) + tx.amount));
    }
    monthlyMap.set(monthKey, bucket);
  }

  totalRevenue = round2(totalRevenue);
  totalExpenses = round2(totalExpenses);
  const netProfit = round2(totalRevenue - totalExpenses);
  const profitMarginPct = totalRevenue > 0 ? round2((netProfit / totalRevenue) * 100) : 0;

  let outstandingInvoicesAmount = 0;
  let outstandingInvoicesCount = 0;
  let overdueInvoicesCount = 0;
  for (const inv of invoices) {
    if (inv.docType !== 'invoice' || inv.status === 'cancelled' || inv.status === 'draft') continue;
    const balance = Math.max(0, round2(inv.total - inv.amountPaid));
    if (balance > 0) {
      outstandingInvoicesAmount += balance;
      outstandingInvoicesCount += 1;
      if (isInvoiceOverdue(inv, todayIso)) overdueInvoicesCount += 1;
    }
  }

  const cashFlowSeries = Array.from(monthlyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      income: round2(v.income),
      expenses: round2(v.expenses),
      net: round2(v.income - v.expenses),
    }));

  const expensesByCategory = Array.from(expenseCatMap.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  return {
    totalRevenue,
    totalExpenses,
    netProfit,
    profitMarginPct,
    outstandingInvoicesAmount: round2(outstandingInvoicesAmount),
    outstandingInvoicesCount,
    overdueInvoicesCount,
    cashFlowSeries,
    expensesByCategory,
  };
}

export interface BudgetUtilizationRow {
  budget: Budget;
  spent: number;
  remaining: number;
  utilizationPct: number;
  isExceeded: boolean;
}

export function computeBudgetUtilization(
  budgets: Budget[],
  transactions: FinancialTransaction[],
): BudgetUtilizationRow[] {
  return budgets.map((budget) => {
    const spent = round2(
      transactions
        .filter(
          (t) =>
            t.type === 'expense' &&
            t.status !== 'void' &&
            t.category.toLowerCase() === budget.category.toLowerCase() &&
            isDateInPeriod(t.date, budget.startDate, budget.endDate),
        )
        .reduce((sum, t) => sum + t.amount, 0),
    );
    const remaining = round2(budget.limitAmount - spent);
    const utilizationPct = budget.limitAmount > 0 ? round2((spent / budget.limitAmount) * 100) : 0;
    return {
      budget,
      spent,
      remaining,
      utilizationPct,
      isExceeded: spent > budget.limitAmount,
    };
  });
}

export interface InventorySummary {
  totalItems: number;
  physicalProducts: number;
  services: number;
  totalUnits: number;
  costValuation: number;
  retailValuation: number;
  lowStockProducts: Product[];
  categoryValuation: { name: string; value: number; units: number }[];
}

export function computeInventorySummary(products: Product[]): InventorySummary {
  let physicalProducts = 0;
  let services = 0;
  let totalUnits = 0;
  let costValuation = 0;
  let retailValuation = 0;
  const lowStockProducts: Product[] = [];
  const catMap = new Map<string, { value: number; units: number }>();

  for (const p of products) {
    if (p.type === 'product') {
      physicalProducts += 1;
      totalUnits += p.stockQty;
      const costVal = p.stockQty * p.costPrice;
      const retailVal = p.stockQty * p.unitPrice;
      costValuation += costVal;
      retailValuation += retailVal;
      if (p.stockQty <= p.reorderLevel) {
        lowStockProducts.push(p);
      }
      const existing = catMap.get(p.category) ?? { value: 0, units: 0 };
      catMap.set(p.category, {
        value: round2(existing.value + costVal),
        units: existing.units + p.stockQty,
      });
    } else {
      services += 1;
    }
  }

  return {
    totalItems: products.length,
    physicalProducts,
    services,
    totalUnits,
    costValuation: round2(costValuation),
    retailValuation: round2(retailValuation),
    lowStockProducts: lowStockProducts.sort((a, b) => a.stockQty - b.stockQty),
    categoryValuation: Array.from(catMap.entries())
      .map(([name, v]) => ({ name, value: v.value, units: v.units }))
      .sort((a, b) => b.value - a.value),
  };
}

export function computeSalesSummary(sales: SaleOrder[], leads: Lead[], customers: Customer[]) {
  const completedSales = sales.filter((s) => s.status === 'completed');
  const totalSalesRevenue = round2(completedSales.reduce((s, o) => s + o.total, 0));
  const avgOrderValue = completedSales.length > 0 ? round2(totalSalesRevenue / completedSales.length) : 0;

  const openLeads = leads.filter((l) => l.stage !== 'won' && l.stage !== 'lost');
  const wonLeads = leads.filter((l) => l.stage === 'won');
  const lostLeads = leads.filter((l) => l.stage === 'lost');
  const pipelineValue = round2(openLeads.reduce((s, l) => s + l.estimatedValue, 0));
  const weightedPipeline = round2(
    openLeads.reduce((s, l) => s + l.estimatedValue * (Math.max(0, Math.min(100, l.probability)) / 100), 0),
  );
  const closedCount = wonLeads.length + lostLeads.length;
  const winRatePct = closedCount > 0 ? round2((wonLeads.length / closedCount) * 100) : 0;

  const stageOrder: Lead['stage'][] = ['new', 'qualified', 'proposal', 'negotiation', 'won', 'lost'];
  const pipelineByStage = stageOrder.map((stage) => {
    const matching = leads.filter((l) => l.stage === stage);
    return {
      stage,
      count: matching.length,
      value: round2(matching.reduce((s, l) => s + l.estimatedValue, 0)),
    };
  });

  const activeCustomers = customers.filter((c) => c.status === 'active').length;
  const repeatCustomers = (() => {
    const counts = new Map<string, number>();
    for (const s of completedSales) {
      const key = s.customerId || s.customerName;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return Array.from(counts.values()).filter((c) => c >= 2).length;
  })();

  return {
    totalSalesOrders: completedSales.length,
    totalSalesRevenue,
    avgOrderValue,
    openLeadsCount: openLeads.length,
    pipelineValue,
    weightedPipeline,
    winRatePct,
    pipelineByStage,
    activeCustomers,
    repeatCustomers,
  };
}

export function computeHrSummary(
  employees: Employee[],
  attendance: AttendanceRecord[],
  leaveRequests: LeaveRequest[],
  payrollRuns: PayrollRun[],
  reviews: PerformanceReview[],
) {
  const activeCount = employees.filter((e) => e.status === 'active').length;
  const onLeaveCount = employees.filter((e) => e.status === 'on_leave').length;
  const deptMap = new Map<string, number>();
  for (const e of employees) {
    if (e.status === 'terminated') continue;
    deptMap.set(e.department, (deptMap.get(e.department) ?? 0) + 1);
  }
  const presentOrRemote = attendance.filter((a) => a.status === 'present' || a.status === 'remote').length;
  const attendanceRatePct = attendance.length > 0 ? round2((presentOrRemote / attendance.length) * 100) : 0;
  const pendingLeaveCount = leaveRequests.filter((l) => l.status === 'pending').length;
  const totalPayrollPaid = round2(
    payrollRuns.filter((p) => p.status === 'paid').reduce((s, p) => s + p.netPay, 0),
  );
  const avgRating =
    reviews.length > 0 ? round2(reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) : 0;

  return {
    totalEmployees: employees.length,
    activeCount,
    onLeaveCount,
    attendanceRatePct,
    pendingLeaveCount,
    totalPayrollPaid,
    avgRating,
    byDepartment: Array.from(deptMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
  };
}

export function computeProcurementSummary(suppliers: Supplier[], pos: PurchaseOrder[]) {
  const activeSuppliers = suppliers.filter((s) => s.status === 'active').length;
  const avgSupplierRating =
    suppliers.length > 0 ? round2(suppliers.reduce((s, x) => s + x.rating, 0) / suppliers.length) : 0;
  const activePos = pos.filter((p) => p.status !== 'cancelled');
  const totalSpend = round2(activePos.reduce((s, p) => s + p.total, 0));
  const unpaidBalance = round2(
    activePos.reduce((s, p) => s + Math.max(0, p.total - p.amountPaid), 0),
  );
  const openOrdersCount = pos.filter((p) => p.status === 'draft' || p.status === 'ordered').length;
  return {
    activeSuppliers,
    avgSupplierRating,
    totalSpend,
    unpaidBalance,
    openOrdersCount,
    receivedCount: pos.filter((p) => p.status === 'received').length,
  };
}

export function computeProjectSummary(projects: Project[], tasks: TaskItem[], todayIso = new Date().toISOString().slice(0, 10)) {
  const activeProjects = projects.filter((p) => p.status === 'active').length;
  const totalBudget = round2(projects.reduce((s, p) => s + p.budget, 0));
  const totalSpent = round2(projects.reduce((s, p) => s + p.spent, 0));
  const doneTasks = tasks.filter((t) => t.status === 'done').length;
  const openTasks = tasks.filter((t) => t.status !== 'done').length;
  const overdueTasks = tasks.filter(
    (t) => t.status !== 'done' && Boolean(t.dueDate && t.dueDate < todayIso),
  ).length;
  const completionPct = tasks.length > 0 ? round2((doneTasks / tasks.length) * 100) : 0;

  return {
    totalProjects: projects.length,
    activeProjects,
    totalBudget,
    totalSpent,
    budgetUtilizationPct: totalBudget > 0 ? round2((totalSpent / totalBudget) * 100) : 0,
    totalTasks: tasks.length,
    doneTasks,
    openTasks,
    overdueTasks,
    completionPct,
  };
}

/**
 * Builds a strictly permission-scoped summary context for the AI Business Intelligence Assistant.
 * Never exposes payroll or restricted HR/Finance records to unauthorized roles.
 */
export function buildAiContext(
  data: WorkspaceData,
  member: OrgMember,
  currency: string,
  orgName: string,
  industry: string,
): Record<string, unknown> {
  const canRead = (mod: keyof OrgMember['permissions']) =>
    member.role === 'admin' ||
    member.permissions?.[mod] === 'read' ||
    member.permissions?.[mod] === 'write';

  const context: Record<string, unknown> = {
    organization: { name: orgName, industry, currency },
    callerRole: member.role,
    asOfDate: new Date().toISOString().slice(0, 10),
    authorizedModules: Object.entries(member.permissions)
      .filter(([, level]) => level !== 'none' || member.role === 'admin')
      .map(([k]) => k),
  };

  if (canRead('finance')) {
    const fin = computeFinancialSummary(data.transactions, data.invoices);
    const todayIso = new Date().toISOString().slice(0, 10);
    const overdueInvoices = data.invoices
      .filter((inv) => isInvoiceOverdue(inv, todayIso))
      .slice(0, 8)
      .map((inv) => ({
        invoiceNumber: inv.invoiceNumber,
        customerName: inv.customerName,
        dueDate: inv.dueDate,
        balance: round2(Math.max(0, inv.total - inv.amountPaid)),
      }));
    context.finance = {
      recordCount: data.transactions.length,
      invoiceCount: data.invoices.length,
      budgetCount: data.budgets.length,
      totalRevenue: fin.totalRevenue,
      totalExpenses: fin.totalExpenses,
      netProfit: fin.netProfit,
      profitMarginPct: fin.profitMarginPct,
      outstandingInvoicesAmount: fin.outstandingInvoicesAmount,
      outstandingInvoicesCount: fin.outstandingInvoicesCount,
      overdueInvoicesCount: fin.overdueInvoicesCount,
      overdueInvoices,
      recentCashFlowByMonth: fin.cashFlowSeries.slice(-6),
      topExpenseCategories: fin.expensesByCategory.slice(0, 6),
      budgets: computeBudgetUtilization(data.budgets, data.transactions).slice(0, 10).map((b) => ({
        name: b.budget.name,
        category: b.budget.category,
        limit: b.budget.limitAmount,
        spent: b.spent,
        utilizationPct: b.utilizationPct,
      })),
    };
    if (data.journalEntries.length > 0 || data.accounts.length > 0) {
      const posted = data.journalEntries.filter((e) => e.status !== 'draft');
      const totalDr = round2(posted.reduce((s, e) => s + e.totalDebit, 0));
      const totalCr = round2(posted.reduce((s, e) => s + e.totalCredit, 0));
      context.accounting = {
        accountCount: data.accounts.length,
        journalEntryCount: data.journalEntries.length,
        postedEntryCount: posted.length,
        totalPostedDebit: totalDr,
        totalPostedCredit: totalCr,
        trialBalanceBalanced: Math.abs(totalDr - totalCr) <= 0.005,
      };
    }
  }

  if (canRead('inventory')) {
    const inv = computeInventorySummary(data.products);
    context.inventory = {
      totalItems: inv.totalItems,
      physicalProducts: inv.physicalProducts,
      services: inv.services,
      costValuation: inv.costValuation,
      retailValuation: inv.retailValuation,
      lowStockCount: inv.lowStockProducts.length,
      lowStockItems: inv.lowStockProducts.slice(0, 10).map((p) => ({
        sku: p.sku,
        name: p.name,
        stockQty: p.stockQty,
        reorderLevel: p.reorderLevel,
      })),
      categoryValuation: inv.categoryValuation.slice(0, 6),
    };
  }

  if (canRead('sales') || canRead('customers')) {
    const sales = computeSalesSummary(data.sales, data.leads, data.customers);
    const topOpenDeals = data.leads
      .filter((l) => l.stage !== 'won' && l.stage !== 'lost')
      .sort((a, b) => b.estimatedValue - a.estimatedValue)
      .slice(0, 6)
      .map((l) => ({
        title: l.title,
        customerName: l.customerName,
        estimatedValue: l.estimatedValue,
        stage: l.stage,
        probability: l.probability,
      }));
    context.salesAndCrm = {
      completedOrders: sales.totalSalesOrders,
      salesRevenue: sales.totalSalesRevenue,
      avgOrderValue: sales.avgOrderValue,
      activeCustomers: sales.activeCustomers,
      repeatCustomers: sales.repeatCustomers,
      openLeadsCount: sales.openLeadsCount,
      pipelineValue: sales.pipelineValue,
      weightedPipeline: sales.weightedPipeline,
      winRatePct: sales.winRatePct,
      topOpenDeals,
    };
  }

  if (canRead('procurement')) {
    context.procurement = computeProcurementSummary(data.suppliers, data.purchaseOrders);
  }

  if (canRead('projects')) {
    const todayIso = new Date().toISOString().slice(0, 10);
    const proj = computeProjectSummary(data.projects, data.tasks, todayIso);
    const overdueTaskItems = data.tasks
      .filter((t) => t.status !== 'done' && Boolean(t.dueDate && t.dueDate < todayIso))
      .slice(0, 6)
      .map((t) => ({
        title: t.title,
        projectName: t.projectName,
        priority: t.priority,
        dueDate: t.dueDate,
      }));
    context.projects = { ...proj, overdueTaskItems };
  }

  if (canRead('employees')) {
    // Only Admins receive payroll figures
    const hr = computeHrSummary(
      data.employees,
      data.attendance,
      data.leaveRequests,
      member.role === 'admin' ? data.payrollRuns : [],
      member.role === 'admin' || member.role === 'manager' ? data.performanceReviews : [],
    );
    context.humanResources = {
      totalEmployees: hr.totalEmployees,
      activeCount: hr.activeCount,
      onLeaveCount: hr.onLeaveCount,
      attendanceRatePct: hr.attendanceRatePct,
      pendingLeaveCount: hr.pendingLeaveCount,
      byDepartment: hr.byDepartment,
      ...(member.role === 'admin' ? { totalPayrollPaid: hr.totalPayrollPaid } : {}),
      ...(member.role === 'admin' || member.role === 'manager' ? { avgPerformanceRating: hr.avgRating } : {}),
    };
  }

  return context;
}
