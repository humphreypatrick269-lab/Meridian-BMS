export type ConfidenceLevel = 'high' | 'moderate' | 'insufficient_data';

export interface AnomalyFinding {
  id: string;
  severity: 'high' | 'medium' | 'low';
  module: string;
  title: string;
  evidence: string;
  recommendedAction: string;
}

export interface ReorderRecommendation {
  sku: string;
  name: string;
  onHand: number;
  reorderLevel: number;
  recommendedOrderQty: number;
  estimatedRestockCost: number;
}

export interface TrendEstimate {
  metric: string;
  basis: string;
  estimatedValue: string;
  confidence: ConfidenceLevel;
  caveat: string;
}

export interface DeterministicAnalyticsReport {
  confidence: ConfidenceLevel;
  confidenceReason: string;
  recordCountAnalyzed: number;
  anomalies: AnomalyFinding[];
  reorderPlan: ReorderRecommendation[];
  estimates: TrendEstimate[];
}

function asObj(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

function asArr(val: unknown): Record<string, unknown>[] {
  return Array.isArray(val) ? (val.filter((x) => x && typeof x === 'object') as Record<string, unknown>[]) : [];
}

function fmtCurrency(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

/**
 * Computes strictly deterministic anomalies, inventory reorder quantities, data-confidence
 * ratings, and conservative run-rate estimates directly from authorized company records.
 * Never fabricates historical trends when sample size is insufficient.
 */
export function computeDeterministicAnalytics(
  companyContext: Record<string, unknown>,
): DeterministicAnalyticsReport {
  const org = asObj(companyContext.organization);
  const currency = typeof org?.currency === 'string' ? org.currency : 'USD';
  const fin = asObj(companyContext.finance);
  const inv = asObj(companyContext.inventory);
  const sales = asObj(companyContext.salesAndCrm);
  const proj = asObj(companyContext.projects);
  const accounting = asObj(companyContext.accounting);

  const txCount = Number(fin?.recordCount ?? 0);
  const invCount = Number(fin?.invoiceCount ?? 0);
  const skuCount = Number(inv?.totalItems ?? 0);
  const salesCount = Number(sales?.completedOrders ?? 0) + Number(sales?.openLeadsCount ?? 0);
  const taskCount = Number(proj?.totalTasks ?? 0);
  const totalRecords = txCount + invCount + skuCount + salesCount + taskCount;

  const confidence: ConfidenceLevel =
    totalRecords >= 20 ? 'high' : totalRecords >= 5 ? 'moderate' : 'insufficient_data';
  const confidenceReason =
    confidence === 'high'
      ? `Grounded in ${totalRecords} authorized operational records across connected modules.`
      : confidence === 'moderate'
        ? `Grounded in ${totalRecords} records. Add more historical periods for stronger trend confidence.`
        : `Only ${totalRecords} authorized records exist; conclusions are limited to direct facts without trend claims.`;

  const anomalies: AnomalyFinding[] = [];
  const reorderPlan: ReorderRecommendation[] = [];
  const estimates: TrendEstimate[] = [];

  // Financial anomaly checks
  if (fin) {
    const revenue = Number(fin.totalRevenue ?? 0);
    const expenses = Number(fin.totalExpenses ?? 0);
    const netProfit = Number(fin.netProfit ?? 0);
    const outstanding = Number(fin.outstandingInvoicesAmount ?? 0);
    const overdueCount = Number(fin.overdueInvoicesCount ?? 0);

    if (txCount > 0 && netProfit < 0) {
      anomalies.push({
        id: 'fin_negative_margin',
        severity: 'high',
        module: 'finance',
        title: 'Negative net cash operating result',
        evidence: `Expenses (${fmtCurrency(expenses, currency)}) exceed revenue (${fmtCurrency(revenue, currency)}) by ${fmtCurrency(Math.abs(netProfit), currency)}.`,
        recommendedAction: 'Audit largest expense categories and accelerate overdue receivable collections.',
      });
    }

    if (overdueCount > 0) {
      anomalies.push({
        id: 'fin_overdue_invoices',
        severity: overdueCount >= 3 ? 'high' : 'medium',
        module: 'finance',
        title: `${overdueCount} overdue customer invoice(s)`,
        evidence: `Total open receivable balance stands at ${fmtCurrency(outstanding, currency)}.`,
        recommendedAction: 'Prioritize collection reminders starting with oldest ageing buckets.',
      });
    }

    const budgets = asArr(fin.budgets);
    for (const b of budgets) {
      const limit = Number(b.limit ?? 0);
      const spent = Number(b.spent ?? 0);
      if (limit > 0 && spent > limit) {
        const pct = Math.round(((spent - limit) / limit) * 100);
        anomalies.push({
          id: `fin_budget_${String(b.category || b.name || 'cat')}`,
          severity: pct >= 20 ? 'high' : 'medium',
          module: 'finance',
          title: `Budget exceeded: ${String(b.category || b.name || 'Category')}`,
          evidence: `Spent ${fmtCurrency(spent, currency)} vs limit ${fmtCurrency(limit, currency)} (+${pct}%).`,
          recommendedAction: 'Review discretionary spending or approve a formal budget adjustment.',
        });
      }
    }

    const topCats = asArr(fin.topExpenseCategories);
    if (topCats.length >= 3) {
      const amounts = topCats.map((c) => Number(c.amount ?? 0)).filter((n) => n > 0).sort((a, b) => a - b);
      const median = amounts[Math.floor(amounts.length / 2)] || 0;
      const top = topCats[0];
      const topAmt = Number(top?.amount ?? 0);
      if (median > 0 && topAmt > median * 2.5) {
        anomalies.push({
          id: 'fin_expense_concentration',
          severity: 'medium',
          module: 'finance',
          title: `Expense concentration in ${String(top?.category || 'top category')}`,
          evidence: `${fmtCurrency(topAmt, currency)} is ${(topAmt / median).toFixed(1)}× the median category spend (${fmtCurrency(median, currency)}).`,
          recommendedAction: 'Verify recurring contracts and confirm line-item accuracy.',
        });
      }
    }
  }

  // Double-entry integrity check
  if (accounting && accounting.trialBalanceBalanced === false) {
    anomalies.push({
      id: 'acc_unbalanced_tb',
      severity: 'high',
      module: 'finance',
      title: 'Trial balance out of balance',
      evidence: 'Posted journal debits and credits do not match.',
      recommendedAction: 'Inspect recent journal entries and apply correcting reversing entries immediately.',
    });
  }

  // Inventory stockout & reorder math
  if (inv) {
    const lowItems = asArr(inv.lowStockItems);
    for (const item of lowItems.slice(0, 8)) {
      const onHand = Math.max(0, Number(item.stockQty ?? 0));
      const reorderLevel = Math.max(1, Number(item.reorderLevel ?? 0));
      const unitCost = Math.max(0, Number(item.costPrice ?? 0));
      // Conservative target buffer = 2x reorder level minus current stock
      const recommendedOrderQty = Math.max(1, Math.ceil(reorderLevel * 2 - onHand));
      reorderPlan.push({
        sku: String(item.sku || 'SKU'),
        name: String(item.name || 'Item'),
        onHand,
        reorderLevel,
        recommendedOrderQty,
        estimatedRestockCost: Number((recommendedOrderQty * unitCost).toFixed(2)),
      });
    }
    if (lowItems.length > 0) {
      anomalies.push({
        id: 'inv_low_stock',
        severity: lowItems.some((i) => Number(i.stockQty ?? 0) === 0) ? 'high' : 'medium',
        module: 'inventory',
        title: `${lowItems.length} product(s) at or below reorder threshold`,
        evidence: lowItems.slice(0, 3).map((i) => `${String(i.name || i.sku)} (${String(i.stockQty ?? 0)})`).join(', '),
        recommendedAction: 'Issue purchase orders for zero-stock and high-velocity items.',
      });
    }
  }

  // Operations overdue task check
  if (proj && Number(proj.overdueTasks ?? 0) > 0) {
    anomalies.push({
      id: 'ops_overdue_tasks',
      severity: Number(proj.overdueTasks) >= 4 ? 'high' : 'medium',
      module: 'projects',
      title: `${Number(proj.overdueTasks)} overdue project task(s)`,
      evidence: `Task completion rate is ${Number(proj.completionPct ?? 0)}%.`,
      recommendedAction: 'Reassign blocked tasks or revise milestone deadlines with project owners.',
    });
  }

  // Conservative run-rate estimates (explicitly labeled as estimates with caveats)
  if (sales && Number(sales.weightedPipeline ?? 0) > 0) {
    estimates.push({
      metric: 'Probability-Weighted Open Pipeline',
      basis: `${Number(sales.openLeadsCount ?? 0)} open CRM opportunities`,
      estimatedValue: fmtCurrency(Number(sales.weightedPipeline), currency),
      confidence: Number(sales.openLeadsCount ?? 0) >= 5 ? 'moderate' : 'insufficient_data',
      caveat: 'Estimate based on deal probabilities entered by sales staff; not guaranteed revenue.',
    });
  }
  if (reorderPlan.length > 0) {
    const restockTotal = reorderPlan.reduce((sum, r) => sum + r.estimatedRestockCost, 0);
    estimates.push({
      metric: 'Estimated Restock Capital Needed',
      basis: `2× reorder buffer across ${reorderPlan.length} low-stock SKU(s)`,
      estimatedValue: fmtCurrency(restockTotal, currency),
      confidence: 'moderate',
      caveat: 'Derived from recorded unit cost prices; excludes freight, tax, and supplier discounts.',
    });
  }

  return {
    confidence,
    confidenceReason,
    recordCountAnalyzed: totalRecords,
    anomalies: anomalies.slice(0, 10),
    reorderPlan,
    estimates,
  };
}
