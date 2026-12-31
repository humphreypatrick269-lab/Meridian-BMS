import { round2 } from './calculations.ts';
import type {
  Invoice,
  JournalEntry,
  JournalLine,
  LedgerAccount,
  PurchaseOrder,
  WorkflowRule,
  WorkspaceData,
} from './types.ts';

export const DEFAULT_CHART_OF_ACCOUNTS: Array<Pick<LedgerAccount, 'code' | 'name' | 'type' | 'description'>> = [
  { code: '1000', name: 'Cash & Bank', type: 'asset', description: 'Operating bank and petty cash balances' },
  { code: '1200', name: 'Accounts Receivable', type: 'asset', description: 'Amounts owed by customers' },
  { code: '1300', name: 'Inventory Asset', type: 'asset', description: 'Stock held for resale or production' },
  { code: '2000', name: 'Accounts Payable', type: 'liability', description: 'Amounts owed to suppliers' },
  { code: '2100', name: 'Tax Payable', type: 'liability', description: 'Sales tax or VAT collected' },
  { code: '3000', name: "Owner's Equity", type: 'equity', description: 'Capital contributed and retained earnings' },
  { code: '4000', name: 'Sales Revenue', type: 'revenue', description: 'Primary product and service revenue' },
  { code: '5000', name: 'Cost of Goods Sold', type: 'expense', description: 'Direct inventory and fulfillment costs' },
  { code: '5100', name: 'Operating Expenses', type: 'expense', description: 'Rent, software, utilities, and admin' },
  { code: '5200', name: 'Payroll Expense', type: 'expense', description: 'Employee wages, salaries, and benefits' },
];

export interface JournalValidationResult {
  valid: boolean;
  totalDebit: number;
  totalCredit: number;
  difference: number;
  error?: string;
}

export function validateJournalBalance(lines: Pick<JournalLine, 'debit' | 'credit'>[]): JournalValidationResult {
  if (!Array.isArray(lines) || lines.length < 2) {
    return { valid: false, totalDebit: 0, totalCredit: 0, difference: 0, error: 'A journal entry requires at least two lines.' };
  }
  const totalDebit = round2(lines.reduce((s, l) => s + Math.max(0, Number(l.debit) || 0), 0));
  const totalCredit = round2(lines.reduce((s, l) => s + Math.max(0, Number(l.credit) || 0), 0));
  const difference = round2(totalDebit - totalCredit);
  if (totalDebit <= 0 || totalCredit <= 0) {
    return { valid: false, totalDebit, totalCredit, difference, error: 'Both debit and credit totals must be greater than zero.' };
  }
  if (Math.abs(difference) > 0.005) {
    return { valid: false, totalDebit, totalCredit, difference, error: `Entry is out of balance by ${Math.abs(difference).toFixed(2)}.` };
  }
  return { valid: true, totalDebit, totalCredit, difference: 0 };
}

export function buildReversalLines(entry: JournalEntry): JournalLine[] {
  return entry.lines.map((line) => ({
    accountId: line.accountId,
    accountCode: line.accountCode,
    accountName: line.accountName,
    debit: round2(line.credit),
    credit: round2(line.debit),
    memo: line.memo ? `Reversal: ${line.memo}`.slice(0, 120) : `Reversal of ${entry.entryNumber}`,
  }));
}

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  type: LedgerAccount['type'];
  totalDebit: number;
  totalCredit: number;
  netBalance: number;
}

export interface TrialBalanceReport {
  rows: TrialBalanceRow[];
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
  assets: number;
  liabilities: number;
  equity: number;
  revenue: number;
  expenses: number;
  netIncome: number;
}

export function computeTrialBalance(
  accounts: LedgerAccount[],
  entries: JournalEntry[],
): TrialBalanceReport {
  const accountTypeMap = new Map<string, LedgerAccount['type']>();
  const agg = new Map<string, { code: string; name: string; type: LedgerAccount['type']; debit: number; credit: number }>();

  for (const acc of accounts) {
    accountTypeMap.set(acc.code, acc.type);
    agg.set(acc.code, { code: acc.code, name: acc.name, type: acc.type, debit: 0, credit: 0 });
  }

  for (const entry of entries) {
    if (entry.status === 'draft') continue;
    for (const line of entry.lines) {
      const existing = agg.get(line.accountCode) ?? {
        code: line.accountCode,
        name: line.accountName,
        type: accountTypeMap.get(line.accountCode) ?? 'expense',
        debit: 0,
        credit: 0,
      };
      existing.debit = round2(existing.debit + Math.max(0, Number(line.debit) || 0));
      existing.credit = round2(existing.credit + Math.max(0, Number(line.credit) || 0));
      agg.set(line.accountCode, existing);
    }
  }

  let totalDebit = 0;
  let totalCredit = 0;
  let assets = 0;
  let liabilities = 0;
  let equity = 0;
  let revenue = 0;
  let expenses = 0;

  const rows: TrialBalanceRow[] = Array.from(agg.values())
    .filter((r) => r.debit > 0 || r.credit > 0)
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((r) => {
      totalDebit = round2(totalDebit + r.debit);
      totalCredit = round2(totalCredit + r.credit);
      const isDebitNormal = r.type === 'asset' || r.type === 'expense';
      const netBalance = round2(isDebitNormal ? r.debit - r.credit : r.credit - r.debit);
      if (r.type === 'asset') assets = round2(assets + netBalance);
      else if (r.type === 'liability') liabilities = round2(liabilities + netBalance);
      else if (r.type === 'equity') equity = round2(equity + netBalance);
      else if (r.type === 'revenue') revenue = round2(revenue + netBalance);
      else expenses = round2(expenses + netBalance);

      return {
        accountCode: r.code,
        accountName: r.name,
        type: r.type,
        totalDebit: r.debit,
        totalCredit: r.credit,
        netBalance,
      };
    });

  return {
    rows,
    totalDebit,
    totalCredit,
    balanced: Math.abs(totalDebit - totalCredit) <= 0.005,
    assets,
    liabilities,
    equity,
    revenue,
    expenses,
    netIncome: round2(revenue - expenses),
  };
}

export interface AgeingBuckets {
  current: number;
  days1to30: number;
  days31to60: number;
  days61to90: number;
  days90plus: number;
  total: number;
  count: number;
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.floor((b - a) / 86400000);
}

function emptyBuckets(): AgeingBuckets {
  return { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, days90plus: 0, total: 0, count: 0 };
}

function addAgeing(target: AgeingBuckets, balance: number, overdueDays: number) {
  if (balance <= 0) return;
  target.total = round2(target.total + balance);
  target.count += 1;
  if (overdueDays <= 0) target.current = round2(target.current + balance);
  else if (overdueDays <= 30) target.days1to30 = round2(target.days1to30 + balance);
  else if (overdueDays <= 60) target.days31to60 = round2(target.days31to60 + balance);
  else if (overdueDays <= 90) target.days61to90 = round2(target.days61to90 + balance);
  else target.days90plus = round2(target.days90plus + balance);
}

export function computeArApAgeing(
  invoices: Invoice[],
  purchaseOrders: PurchaseOrder[],
  todayIso = new Date().toISOString().slice(0, 10),
): { ar: AgeingBuckets; ap: AgeingBuckets } {
  const ar = emptyBuckets();
  for (const inv of invoices) {
    if (inv.docType !== 'invoice' || inv.status === 'cancelled' || inv.status === 'draft' || inv.status === 'paid') continue;
    const balance = round2(Math.max(0, inv.total - inv.amountPaid));
    addAgeing(ar, balance, daysBetween(inv.dueDate, todayIso));
  }

  const ap = emptyBuckets();
  for (const po of purchaseOrders) {
    if (po.status === 'cancelled' || po.paymentStatus === 'paid') continue;
    const balance = round2(Math.max(0, po.total - po.amountPaid));
    const dueRef = po.expectedDate || po.orderDate;
    addAgeing(ap, balance, daysBetween(dueRef, todayIso));
  }

  return { ar, ap };
}

export interface WorkflowEvaluation {
  matchedCount: number;
  status: 'completed' | 'needs_review' | 'no_match';
  summary: string;
}

export function evaluateWorkflowRule(
  rule: WorkflowRule,
  data: WorkspaceData,
  todayIso = new Date().toISOString().slice(0, 10),
): WorkflowEvaluation {
  if (rule.triggerType === 'overdue_invoice') {
    const minAmount = Number(rule.thresholdValue ?? 0);
    const matches = data.invoices.filter(
      (i) =>
        i.docType === 'invoice' &&
        i.status !== 'paid' &&
        i.status !== 'cancelled' &&
        i.status !== 'draft' &&
        i.dueDate < todayIso &&
        round2(i.total - i.amountPaid) >= minAmount,
    );
    return {
      matchedCount: matches.length,
      status: matches.length === 0 ? 'no_match' : rule.requiresApproval ? 'needs_review' : 'completed',
      summary:
        matches.length === 0
          ? 'No overdue invoices matched this rule.'
          : `${matches.length} overdue invoice(s) flagged (${matches.slice(0, 3).map((m) => m.invoiceNumber).join(', ')}).`,
    };
  }

  if (rule.triggerType === 'low_stock') {
    const matches = data.products.filter((p) => p.type === 'product' && p.stockQty <= p.reorderLevel);
    return {
      matchedCount: matches.length,
      status: matches.length === 0 ? 'no_match' : rule.requiresApproval ? 'needs_review' : 'completed',
      summary:
        matches.length === 0
          ? 'All physical products are stocked above reorder level.'
          : `${matches.length} product(s) at or below reorder level (${matches.slice(0, 3).map((m) => m.sku).join(', ')}).`,
    };
  }

  if (rule.triggerType === 'overdue_task') {
    const matches = data.tasks.filter((t) => t.status !== 'done' && Boolean(t.dueDate && t.dueDate < todayIso));
    return {
      matchedCount: matches.length,
      status: matches.length === 0 ? 'no_match' : rule.requiresApproval ? 'needs_review' : 'completed',
      summary:
        matches.length === 0
          ? 'No overdue tasks found.'
          : `${matches.length} overdue task(s) require attention.`,
    };
  }

  if (rule.triggerType === 'pending_leave') {
    const matches = data.leaveRequests.filter((l) => l.status === 'pending');
    return {
      matchedCount: matches.length,
      status: matches.length === 0 ? 'no_match' : rule.requiresApproval ? 'needs_review' : 'completed',
      summary:
        matches.length === 0
          ? 'No pending leave requests in queue.'
          : `${matches.length} leave request(s) awaiting manager decision.`,
    };
  }

  // budget_exceeded
  const thresholdPct = Number(rule.thresholdValue ?? 100);
  const matches = data.budgets.filter((b) => {
    const spent = data.transactions
      .filter((t) => t.type === 'expense' && t.status !== 'void' && t.category.toLowerCase() === b.category.toLowerCase() && t.date >= b.startDate && t.date <= b.endDate)
      .reduce((s, t) => s + t.amount, 0);
    return b.limitAmount > 0 && (spent / b.limitAmount) * 100 >= thresholdPct;
  });
  return {
    matchedCount: matches.length,
    status: matches.length === 0 ? 'no_match' : rule.requiresApproval ? 'needs_review' : 'completed',
    summary:
      matches.length === 0
        ? `No budgets reached ${thresholdPct}% utilization.`
        : `${matches.length} budget(s) crossed ${thresholdPct}% utilization (${matches.slice(0, 3).map((b) => b.name).join(', ')}).`,
  };
}
