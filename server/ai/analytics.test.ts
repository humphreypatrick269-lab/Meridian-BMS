import assert from 'node:assert/strict';
import test from 'node:test';
import { computeDeterministicAnalytics } from './analytics.ts';

test('reports insufficient_data honestly when record count is low', () => {
  const report = computeDeterministicAnalytics({
    organization: { currency: 'USD' },
    finance: { recordCount: 1, invoiceCount: 0, totalRevenue: 100, totalExpenses: 50, netProfit: 50 },
    inventory: { totalItems: 1, lowStockItems: [] },
  });
  assert.equal(report.confidence, 'insufficient_data');
  assert.equal(report.recordCountAnalyzed, 2);
  assert.match(report.confidenceReason, /Only 2 authorized records/i);
  assert.equal(report.anomalies.length, 0);
});

test('detects financial, ledger, inventory, and project anomalies accurately', () => {
  const report = computeDeterministicAnalytics({
    organization: { currency: 'UGX' },
    finance: {
      recordCount: 15,
      invoiceCount: 6,
      totalRevenue: 1000000,
      totalExpenses: 1450000,
      netProfit: -450000,
      outstandingInvoicesAmount: 300000,
      overdueInvoicesCount: 3,
      budgets: [{ category: 'Travel', limit: 200000, spent: 280000 }],
      topExpenseCategories: [
        { category: 'Logistics', amount: 800000 },
        { category: 'Software', amount: 150000 },
        { category: 'Utilities', amount: 100000 },
      ],
    },
    accounting: { trialBalanceBalanced: false },
    inventory: {
      totalItems: 4,
      lowStockItems: [{ sku: 'SKU-01', name: 'Paper Box', stockQty: 2, reorderLevel: 10, costPrice: 5000 }],
    },
    salesAndCrm: { completedOrders: 2, openLeadsCount: 5, weightedPipeline: 500000 },
    projects: { totalTasks: 10, overdueTasks: 4, completionPct: 40 },
  });

  assert.equal(report.confidence, 'high');
  const ids = report.anomalies.map((a) => a.id);
  assert.ok(ids.includes('fin_negative_margin'));
  assert.ok(ids.includes('fin_overdue_invoices'));
  assert.ok(ids.includes('fin_budget_Travel'));
  assert.ok(ids.includes('fin_expense_concentration'));
  assert.ok(ids.includes('acc_unbalanced_tb'));
  assert.ok(ids.includes('inv_low_stock'));
  assert.ok(ids.includes('ops_overdue_tasks'));

  // Reorder plan: 2 * 10 - 2 = 18 units * 5000 = 90000
  assert.equal(report.reorderPlan.length, 1);
  assert.equal(report.reorderPlan[0].recommendedOrderQty, 18);
  assert.equal(report.reorderPlan[0].estimatedRestockCost, 90000);
  assert.equal(report.estimates.length, 2);
});
