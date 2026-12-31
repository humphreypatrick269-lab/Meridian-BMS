export type SpecialistId =
  | 'auto'
  | 'executive'
  | 'finance'
  | 'sales'
  | 'inventory'
  | 'hr'
  | 'operations'
  | 'reporting';

export type ResolvedSpecialist = Exclude<SpecialistId, 'auto'>;

export interface ToolTraceEntry {
  tool: string;
  module: string;
  status: 'ok' | 'restricted' | 'empty';
  summary: string;
  durationMs: number;
}

export interface RecordReference {
  label: string;
  detail: string;
  module: string;
}

export interface SpecialistSpec {
  id: ResolvedSpecialist;
  label: string;
  description: string;
  focusPrompt: string;
  actionTier: 'READ' | 'PREPARE';
}

export const SPECIALISTS: Record<ResolvedSpecialist, SpecialistSpec> = {
  executive: {
    id: 'executive',
    label: 'Executive Briefing',
    description: 'Cross-functional KPI summary, risks, and strategic priorities',
    focusPrompt: 'Synthesize cross-module company performance concisely for leadership. Highlight top risks and highest-leverage next steps.',
    actionTier: 'READ',
  },
  finance: {
    id: 'finance',
    label: 'Finance Controller',
    description: 'Cash flow, P&L, budgets, AR/AP ageing, and journal balance',
    focusPrompt: 'Analyze revenue, expenses, net margin, receivables, overdue invoices, budgets, and double-entry balance status with exact numbers.',
    actionTier: 'PREPARE',
  },
  sales: {
    id: 'sales',
    label: 'Sales & CRM Analyst',
    description: 'Pipeline value, win rates, average order size, and retention',
    focusPrompt: 'Evaluate sales orders, pipeline conversion, weighted forecast, customer repeat rate, and follow-up opportunities.',
    actionTier: 'PREPARE',
  },
  inventory: {
    id: 'inventory',
    label: 'Inventory Planner',
    description: 'Valuation, low-stock alerts, SKUs, and reorder priorities',
    focusPrompt: 'Identify stockout risks, reorder quantities, slow-moving or high-value categories, and cost vs retail valuation.',
    actionTier: 'PREPARE',
  },
  hr: {
    id: 'hr',
    label: 'People Operations',
    description: 'Headcount, attendance, leave queue, and admin-only payroll',
    focusPrompt: 'Summarize workforce health, department staffing, attendance rate, and pending leave. Never speculate about restricted payroll if omitted.',
    actionTier: 'READ',
  },
  operations: {
    id: 'operations',
    label: 'Operations & Projects',
    description: 'Procurement, supplier performance, project budgets, and tasks',
    focusPrompt: 'Audit open purchase orders, supplier unpaid balances, project budget utilization, task completion, and overdue milestones.',
    actionTier: 'PREPARE',
  },
  reporting: {
    id: 'reporting',
    label: 'Report Writer',
    description: 'Formal management report drafts grounded in verified records',
    focusPrompt: 'Produce a crisp, board-ready management report structured around verified figures, variances, risks, and recommended actions.',
    actionTier: 'READ',
  },
};

export function classifySpecialist(question: string, requested: SpecialistId = 'auto'): ResolvedSpecialist {
  if (requested !== 'auto' && requested in SPECIALISTS) {
    return requested;
  }
  const q = question.toLowerCase();
  if (/(report|board|monthly summary|annual summary|management summary|memo)/.test(q)) return 'reporting';
  if (/(revenue|expense|profit|loss|p&l|margin|cash|invoice|overdue|budget|journal|debit|credit|ageing|aging|receivable|payable|balance sheet|trial balance)/.test(q)) return 'finance';
  if (/(stock|inventory|sku|reorder|warehouse|shortage|product|valuation|restock)/.test(q)) return 'inventory';
  if (/(sale|sales|lead|pipeline|win rate|crm|customer|deal|quote|quotation|retention)/.test(q)) return 'sales';
  if (/(employee|staff|headcount|attendance|leave|payroll|salary|hr|performance review|department)/.test(q)) return 'hr';
  if (/(project|task|deadline|supplier|procurement|purchase order|\bpo\b|vendor|milestone|workflow)/.test(q)) return 'operations';
  return 'executive';
}

function asObj(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

function asArr(val: unknown): Record<string, unknown>[] {
  return Array.isArray(val) ? (val.filter((x) => x && typeof x === 'object') as Record<string, unknown>[]) : [];
}

function fmtNum(val: unknown, currency: string): string {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : 0;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

export interface OrchestratorToolOutput {
  specialist: ResolvedSpecialist;
  actionTier: 'READ' | 'PREPARE';
  toolTrace: ToolTraceEntry[];
  verifiedFigures: { label: string; value: string; source: string }[];
  references: RecordReference[];
  deterministicFacts: Record<string, unknown>;
}

/**
 * Runs deterministic, permission-scoped inspection tools over the caller's authorized context.
 * No record outside companyContext is ever accessed or fabricated.
 */
export function runAuthorizedTools(
  specialist: ResolvedSpecialist,
  companyContext: Record<string, unknown>,
): OrchestratorToolOutput {
  const org = asObj(companyContext.organization);
  const currency = typeof org?.currency === 'string' ? org.currency : 'USD';
  const toolTrace: ToolTraceEntry[] = [];
  const verifiedFigures: { label: string; value: string; source: string }[] = [];
  const references: RecordReference[] = [];
  const deterministicFacts: Record<string, unknown> = {};

  const fin = asObj(companyContext.finance);
  const inv = asObj(companyContext.inventory);
  const sales = asObj(companyContext.salesAndCrm);
  const proc = asObj(companyContext.procurement);
  const proj = asObj(companyContext.projects);
  const hr = asObj(companyContext.humanResources);
  const accounting = asObj(companyContext.accounting);

  const runFinanceTool = () => {
    const t0 = Date.now();
    if (!fin) {
      toolTrace.push({ tool: 'finance.summarize_ledger', module: 'finance', status: 'restricted', summary: 'Caller role does not have finance read access.', durationMs: Date.now() - t0 });
      return;
    }
    const txCount = Number(fin.recordCount ?? 0);
    const invCount = Number(fin.invoiceCount ?? 0);
    const status = txCount === 0 && invCount === 0 ? 'empty' : 'ok';
    verifiedFigures.push(
      { label: 'Total Revenue', value: fmtNum(fin.totalRevenue, currency), source: 'transactions' },
      { label: 'Total Expenses', value: fmtNum(fin.totalExpenses, currency), source: 'transactions' },
      { label: 'Net Profit / (Loss)', value: fmtNum(fin.netProfit, currency), source: 'transactions' },
      { label: 'Outstanding Receivables', value: fmtNum(fin.outstandingInvoicesAmount, currency), source: 'invoices' },
    );
    deterministicFacts.finance = {
      revenue: fin.totalRevenue,
      expenses: fin.totalExpenses,
      netProfit: fin.netProfit,
      profitMarginPct: fin.profitMarginPct,
      overdueInvoicesCount: fin.overdueInvoicesCount,
      outstandingInvoicesCount: fin.outstandingInvoicesCount,
      topExpenseCategories: fin.topExpenseCategories,
      budgetsExceeded: asArr(fin.budgets).filter((b) => Number(b.spent ?? 0) > Number(b.limit ?? 0)).length,
    };
    const overdueList = asArr(fin.overdueInvoices);
    for (const o of overdueList.slice(0, 4)) {
      references.push({
        label: String(o.invoiceNumber || 'Invoice'),
        detail: `${String(o.customerName || 'Customer')} · Balance ${fmtNum(o.balance, currency)} · Due ${String(o.dueDate || 'N/A')}`,
        module: 'finance',
      });
    }
    if (accounting) {
      const tbBalanced = Boolean(accounting.trialBalanceBalanced);
      verifiedFigures.push({
        label: 'Trial Balance',
        value: tbBalanced ? 'Balanced' : 'Out of Balance',
        source: 'journalEntries',
      });
      deterministicFacts.accounting = accounting;
    }
    toolTrace.push({
      tool: 'finance.summarize_ledger',
      module: 'finance',
      status,
      summary: status === 'empty'
        ? '0 transactions and 0 invoices recorded.'
        : `Analyzed ${txCount} transactions, ${invCount} invoices, ${Number(fin.overdueInvoicesCount ?? 0)} overdue.`,
      durationMs: Date.now() - t0,
    });
  };

  const runInventoryTool = () => {
    const t0 = Date.now();
    if (!inv) {
      toolTrace.push({ tool: 'inventory.check_stock_health', module: 'inventory', status: 'restricted', summary: 'Caller role does not have inventory read access.', durationMs: Date.now() - t0 });
      return;
    }
    const items = Number(inv.totalItems ?? 0);
    const lowCount = Number(inv.lowStockCount ?? 0);
    verifiedFigures.push(
      { label: 'Inventory Cost Valuation', value: fmtNum(inv.costValuation, currency), source: 'products' },
      { label: 'Low-Stock Items', value: String(lowCount), source: 'products' },
    );
    const lowItems = asArr(inv.lowStockItems);
    for (const p of lowItems.slice(0, 5)) {
      references.push({
        label: `${String(p.sku || 'SKU')} — ${String(p.name || 'Item')}`,
        detail: `On hand ${String(p.stockQty ?? 0)} / Reorder ${String(p.reorderLevel ?? 0)}`,
        module: 'inventory',
      });
    }
    deterministicFacts.inventory = {
      totalItems: items,
      physicalProducts: inv.physicalProducts,
      costValuation: inv.costValuation,
      retailValuation: inv.retailValuation,
      lowStockCount: lowCount,
      lowStockItems: lowItems.slice(0, 8),
    };
    toolTrace.push({
      tool: 'inventory.check_stock_health',
      module: 'inventory',
      status: items === 0 ? 'empty' : 'ok',
      summary: items === 0
        ? '0 catalog items recorded.'
        : `Checked ${items} items; ${lowCount} at or below reorder threshold.`,
      durationMs: Date.now() - t0,
    });
  };

  const runSalesTool = () => {
    const t0 = Date.now();
    if (!sales) {
      toolTrace.push({ tool: 'sales.analyze_pipeline', module: 'sales', status: 'restricted', summary: 'Caller role does not have sales/CRM read access.', durationMs: Date.now() - t0 });
      return;
    }
    const orders = Number(sales.completedOrders ?? 0);
    const openLeads = Number(sales.openLeadsCount ?? 0);
    verifiedFigures.push(
      { label: 'Completed Sales', value: fmtNum(sales.salesRevenue, currency), source: 'sales' },
      { label: 'Weighted Pipeline', value: fmtNum(sales.weightedPipeline, currency), source: 'leads' },
    );
    const topDeals = asArr(sales.topOpenDeals);
    for (const d of topDeals.slice(0, 4)) {
      references.push({
        label: String(d.title || 'Deal'),
        detail: `${String(d.customerName || 'Prospect')} · ${fmtNum(d.estimatedValue, currency)} · Stage: ${String(d.stage || 'new')}`,
        module: 'sales',
      });
    }
    deterministicFacts.salesAndCrm = sales;
    toolTrace.push({
      tool: 'sales.analyze_pipeline',
      module: 'sales',
      status: orders === 0 && openLeads === 0 ? 'empty' : 'ok',
      summary: orders === 0 && openLeads === 0
        ? '0 completed orders and 0 open leads.'
        : `Evaluated ${orders} completed orders, ${openLeads} open leads, win rate ${Number(sales.winRatePct ?? 0)}%.`,
      durationMs: Date.now() - t0,
    });
  };

  const runOperationsTool = () => {
    const t0 = Date.now();
    if (!proc && !proj) {
      toolTrace.push({ tool: 'operations.inspect_delivery', module: 'projects', status: 'restricted', summary: 'Caller role lacks procurement and project read access.', durationMs: Date.now() - t0 });
      return;
    }
    if (proc) {
      verifiedFigures.push(
        { label: 'Open Purchase Orders', value: String(Number(proc.openOrdersCount ?? 0)), source: 'purchaseOrders' },
        { label: 'Unpaid Supplier Balance', value: fmtNum(proc.unpaidBalance, currency), source: 'purchaseOrders' },
      );
      deterministicFacts.procurement = proc;
    }
    if (proj) {
      verifiedFigures.push(
        { label: 'Task Completion', value: `${Number(proj.completionPct ?? 0)}%`, source: 'tasks' },
        { label: 'Overdue Tasks', value: String(Number(proj.overdueTasks ?? 0)), source: 'tasks' },
      );
      for (const tk of asArr(proj.overdueTaskItems).slice(0, 4)) {
        references.push({
          label: String(tk.title || 'Task'),
          detail: `${String(tk.projectName || 'General')} · Due ${String(tk.dueDate || 'N/A')} · ${String(tk.priority || 'medium')}`,
          module: 'projects',
        });
      }
      deterministicFacts.projects = proj;
    }
    const empty = Number(proc?.openOrdersCount ?? 0) === 0 && Number(proj?.totalProjects ?? 0) === 0 && Number(proj?.totalTasks ?? 0) === 0;
    toolTrace.push({
      tool: 'operations.inspect_delivery',
      module: proj ? 'projects' : 'procurement',
      status: empty ? 'empty' : 'ok',
      summary: empty
        ? 'No active purchase orders, projects, or tasks recorded.'
        : `Reviewed ${Number(proj?.activeProjects ?? 0)} active projects, ${Number(proj?.overdueTasks ?? 0)} overdue tasks, ${Number(proc?.openOrdersCount ?? 0)} open POs.`,
      durationMs: Date.now() - t0,
    });
  };

  const runHrTool = () => {
    const t0 = Date.now();
    if (!hr) {
      toolTrace.push({ tool: 'hr.summarize_workforce', module: 'employees', status: 'restricted', summary: 'Caller role does not have HR read access.', durationMs: Date.now() - t0 });
      return;
    }
    const total = Number(hr.totalEmployees ?? 0);
    verifiedFigures.push(
      { label: 'Active Employees', value: String(Number(hr.activeCount ?? 0)), source: 'employees' },
      { label: 'Pending Leave Requests', value: String(Number(hr.pendingLeaveCount ?? 0)), source: 'leaveRequests' },
    );
    if (typeof hr.totalPayrollPaid === 'number') {
      verifiedFigures.push({ label: 'Payroll Paid (Admin)', value: fmtNum(hr.totalPayrollPaid, currency), source: 'payrollRuns' });
    }
    deterministicFacts.humanResources = hr;
    toolTrace.push({
      tool: 'hr.summarize_workforce',
      module: 'employees',
      status: total === 0 ? 'empty' : 'ok',
      summary: total === 0
        ? '0 employee records found.'
        : `Reviewed ${total} employees, ${Number(hr.pendingLeaveCount ?? 0)} pending leave requests.`,
      durationMs: Date.now() - t0,
    });
  };

  // Run specialist-relevant tools (executive & reporting inspect all authorized modules)
  if (specialist === 'executive' || specialist === 'reporting') {
    runFinanceTool();
    runSalesTool();
    runInventoryTool();
    runOperationsTool();
    runHrTool();
  } else if (specialist === 'finance') {
    runFinanceTool();
    runSalesTool();
  } else if (specialist === 'sales') {
    runSalesTool();
    runFinanceTool();
  } else if (specialist === 'inventory') {
    runInventoryTool();
    runOperationsTool();
  } else if (specialist === 'hr') {
    runHrTool();
  } else if (specialist === 'operations') {
    runOperationsTool();
    runInventoryTool();
  }

  return {
    specialist,
    actionTier: SPECIALISTS[specialist].actionTier,
    toolTrace,
    verifiedFigures: verifiedFigures.slice(0, 10),
    references: references.slice(0, 8),
    deterministicFacts,
  };
}
