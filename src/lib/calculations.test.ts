import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAiContext,
  buildCsv,
  computeBudgetUtilization,
  computeFinancialSummary,
  computeHrSummary,
  computeInventorySummary,
  computeLineTotals,
  computeProcurementSummary,
  computeProjectSummary,
  computeSalesSummary,
  escapeCsvCell,
  isInvoiceOverdue,
} from './calculations';
import { ROLE_PERMISSION_TEMPLATES, hasPermission } from './permissions';
import type { OrgMember, WorkspaceData } from './types';

function emptyData(): WorkspaceData {
  return {
    transactions: [],
    budgets: [],
    invoices: [],
    accounts: [],
    journalEntries: [],
    products: [],
    stockMovements: [],
    customers: [],
    communications: [],
    leads: [],
    sales: [],
    suppliers: [],
    purchaseOrders: [],
    departments: [],
    employees: [],
    attendance: [],
    leaveRequests: [],
    payrollRuns: [],
    performanceReviews: [],
    projects: [],
    tasks: [],
    documents: [],
    workflows: [],
    workflowExecutions: [],
    members: [],
    roles: [],
    auditLogs: [],
    aiProposals: [],
    aiLogs: [],
  };
}

test('computeLineTotals calculates subtotal, tax, and total accurately', () => {
  const result = computeLineTotals(
    [
      { quantity: 3, unitPrice: 120.5 },
      { quantity: 2, unitPrice: 49.75 },
    ],
    10,
  );
  assert.equal(result.subtotal, 461);
  assert.equal(result.taxAmount, 46.1);
  assert.equal(result.total, 507.1);
});

test('computeFinancialSummary ignores void transactions and tracks overdue invoices', () => {
  const summary = computeFinancialSummary(
    [
      { id: '1', type: 'income', category: 'Sales', amount: 1000, date: '2026-01-15', description: 'Order A', status: 'cleared', createdBy: 'u1' },
      { id: '2', type: 'expense', category: 'Rent', amount: 400, date: '2026-01-20', description: 'Office', status: 'cleared', createdBy: 'u1' },
      { id: '3', type: 'expense', category: 'Rent', amount: 9999, date: '2026-01-21', description: 'Voided', status: 'void', createdBy: 'u1' },
    ],
    [
      {
        id: 'i1', invoiceNumber: 'INV-1', docType: 'invoice', customerName: 'Acme',
        issueDate: '2026-01-01', dueDate: '2026-01-10', subtotal: 500, taxAmount: 0, total: 500, amountPaid: 200,
        status: 'partial', items: [], createdBy: 'u1',
      },
      {
        id: 'i2', invoiceNumber: 'QT-1', docType: 'quotation', customerName: 'Beta',
        issueDate: '2026-01-01', dueDate: '2026-01-05', subtotal: 900, taxAmount: 0, total: 900, amountPaid: 0,
        status: 'sent', items: [], createdBy: 'u1',
      },
    ],
    '2026-02-01',
  );
  assert.equal(summary.totalRevenue, 1000);
  assert.equal(summary.totalExpenses, 400);
  assert.equal(summary.netProfit, 600);
  assert.equal(summary.profitMarginPct, 60);
  assert.equal(summary.outstandingInvoicesAmount, 300);
  assert.equal(summary.outstandingInvoicesCount, 1);
  assert.equal(summary.overdueInvoicesCount, 1);
});

test('isInvoiceOverdue handles drafts, paid, and past-due invoices', () => {
  const base = {
    id: 'i', invoiceNumber: 'INV', docType: 'invoice' as const, customerName: 'C',
    issueDate: '2026-01-01', dueDate: '2026-01-10', subtotal: 100, taxAmount: 0, total: 100, amountPaid: 0,
    items: [], createdBy: 'u1',
  };
  assert.equal(isInvoiceOverdue({ ...base, status: 'sent' }, '2026-01-11'), true);
  assert.equal(isInvoiceOverdue({ ...base, status: 'paid', amountPaid: 100 }, '2026-01-11'), false);
  assert.equal(isInvoiceOverdue({ ...base, status: 'draft' }, '2026-01-11'), false);
});

test('computeBudgetUtilization flags exceeded categories correctly', () => {
  const rows = computeBudgetUtilization(
    [{ id: 'b1', name: 'Marketing Q1', category: 'Marketing', limitAmount: 500, period: 'quarterly', startDate: '2026-01-01', endDate: '2026-03-31', createdBy: 'u1' }],
    [
      { id: 't1', type: 'expense', category: 'marketing', amount: 350, date: '2026-02-01', description: 'Ads', status: 'cleared', createdBy: 'u1' },
      { id: 't2', type: 'expense', category: 'Marketing', amount: 250, date: '2026-02-15', description: 'Print', status: 'cleared', createdBy: 'u1' },
    ],
  );
  assert.equal(rows[0].spent, 600);
  assert.equal(rows[0].remaining, -100);
  assert.equal(rows[0].isExceeded, true);
  assert.equal(rows[0].utilizationPct, 120);
});

test('computeInventorySummary separates physical products and flags low stock', () => {
  const inv = computeInventorySummary([
    { id: 'p1', sku: 'A1', name: 'Widget', type: 'product', category: 'Hardware', unitPrice: 20, costPrice: 10, stockQty: 3, reorderLevel: 5, unit: 'pcs', createdBy: 'u1' },
    { id: 'p2', sku: 'A2', name: 'Bolt', type: 'product', category: 'Hardware', unitPrice: 2, costPrice: 1, stockQty: 100, reorderLevel: 20, unit: 'pcs', createdBy: 'u1' },
    { id: 's1', sku: 'SV1', name: 'Consulting', type: 'service', category: 'Services', unitPrice: 150, costPrice: 0, stockQty: 0, reorderLevel: 0, unit: 'hr', createdBy: 'u1' },
  ]);
  assert.equal(inv.physicalProducts, 2);
  assert.equal(inv.services, 1);
  assert.equal(inv.totalUnits, 103);
  assert.equal(inv.costValuation, 130);
  assert.equal(inv.retailValuation, 260);
  assert.equal(inv.lowStockProducts.length, 1);
  assert.equal(inv.lowStockProducts[0].sku, 'A1');
});

test('computeSalesSummary calculates weighted pipeline and win rate', () => {
  const res = computeSalesSummary(
    [
      { id: 's1', orderNumber: 'SO-1', customerId: 'c1', customerName: 'Acme', date: '2026-01-01', items: [], subtotal: 100, taxAmount: 0, total: 100, status: 'completed', createdBy: 'u1' },
      { id: 's2', orderNumber: 'SO-2', customerId: 'c1', customerName: 'Acme', date: '2026-01-02', items: [], subtotal: 200, taxAmount: 0, total: 200, status: 'completed', createdBy: 'u1' },
    ],
    [
      { id: 'l1', title: 'Deal 1', customerName: 'X', estimatedValue: 1000, stage: 'proposal', probability: 50, createdBy: 'u1' },
      { id: 'l2', title: 'Deal 2', customerName: 'Y', estimatedValue: 500, stage: 'won', probability: 100, createdBy: 'u1' },
      { id: 'l3', title: 'Deal 3', customerName: 'Z', estimatedValue: 500, stage: 'lost', probability: 0, createdBy: 'u1' },
    ],
    [{ id: 'c1', name: 'Acme', status: 'active', createdBy: 'u1' }],
  );
  assert.equal(res.totalSalesRevenue, 300);
  assert.equal(res.avgOrderValue, 150);
  assert.equal(res.pipelineValue, 1000);
  assert.equal(res.weightedPipeline, 500);
  assert.equal(res.winRatePct, 50);
  assert.equal(res.repeatCustomers, 1);
});

test('computeHrSummary, computeProcurementSummary, and computeProjectSummary handle populated and empty records', () => {
  const hr = computeHrSummary(
    [{ id: 'e1', fullName: 'Ada', department: 'Ops', position: 'Lead', status: 'active', hireDate: '2025-01-01', createdBy: 'u1' }],
    [
      { id: 'a1', employeeId: 'e1', employeeName: 'Ada', date: '2026-01-01', status: 'present', hoursWorked: 8, createdBy: 'u1' },
      { id: 'a2', employeeId: 'e1', employeeName: 'Ada', date: '2026-01-02', status: 'absent', hoursWorked: 0, createdBy: 'u1' },
    ],
    [{ id: 'lv1', employeeId: 'e1', employeeName: 'Ada', leaveType: 'annual', startDate: '2026-02-01', endDate: '2026-02-02', days: 2, status: 'pending', createdBy: 'u1' }],
    [{ id: 'pr1', period: '2026-01', payDate: '2026-01-31', employeeId: 'e1', employeeName: 'Ada', grossPay: 4000, deductions: 800, netPay: 3200, status: 'paid', createdBy: 'u1' }],
    [{ id: 'rv1', employeeId: 'e1', employeeName: 'Ada', period: '2025 Q4', rating: 4.5, summary: 'Strong', createdBy: 'u1' }],
  );
  assert.equal(hr.attendanceRatePct, 50);
  assert.equal(hr.pendingLeaveCount, 1);
  assert.equal(hr.totalPayrollPaid, 3200);
  assert.equal(hr.avgRating, 4.5);

  const proc = computeProcurementSummary(
    [{ id: 'sup1', name: 'SteelCo', rating: 4, status: 'active', createdBy: 'u1' }],
    [{ id: 'po1', poNumber: 'PO-1', supplierName: 'SteelCo', orderDate: '2026-01-01', items: [], total: 1000, status: 'ordered', paymentStatus: 'partial', amountPaid: 400, createdBy: 'u1' }],
  );
  assert.equal(proc.unpaidBalance, 600);
  assert.equal(proc.openOrdersCount, 1);

  const proj = computeProjectSummary(
    [{ id: 'pj1', name: 'Launch', status: 'active', budget: 1000, spent: 250, startDate: '2026-01-01', createdBy: 'u1' }],
    [
      { id: 'tk1', title: 'Spec', priority: 'high', status: 'done', dueDate: '2026-01-05', createdBy: 'u1' },
      { id: 'tk2', title: 'Build', priority: 'urgent', status: 'todo', dueDate: '2026-01-05', createdBy: 'u1' },
    ],
    '2026-01-10',
  );
  assert.equal(proj.completionPct, 50);
  assert.equal(proj.overdueTasks, 1);
  assert.equal(proj.budgetUtilizationPct, 25);
});

test('escapeCsvCell neutralizes formulas and quotes special characters', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('Hello, "World"'), '"Hello, ""World"""');
  assert.equal(buildCsv(['A', 'B'], [['1', 'two, three']]), 'A,B\r\n1,"two, three"');
});

test('buildAiContext enforces role-based data redaction', () => {
  const data = emptyData();
  data.transactions.push({ id: 't1', type: 'income', category: 'Sales', amount: 5000, date: '2026-01-01', description: 'Rev', status: 'cleared', createdBy: 'u1' });
  data.payrollRuns.push({ id: 'p1', period: '2026-01', payDate: '2026-01-31', employeeId: 'e1', employeeName: 'Ada', grossPay: 9000, deductions: 2000, netPay: 7000, status: 'paid', createdBy: 'u1' });

  const employee: OrgMember = {
    id: 'u2', uid: 'u2', email: 'emp@co.com', displayName: 'Emp', role: 'employee',
    status: 'active', permissions: ROLE_PERMISSION_TEMPLATES.employee,
  };
  const admin: OrgMember = {
    id: 'u1', uid: 'u1', email: 'admin@co.com', displayName: 'Admin', role: 'admin',
    status: 'active', permissions: ROLE_PERMISSION_TEMPLATES.admin,
  };

  const empCtx = buildAiContext(data, employee, 'USD', 'Acme', 'Tech');
  assert.equal(empCtx.finance, undefined);
  assert.equal((empCtx.humanResources as Record<string, unknown>)?.totalPayrollPaid, undefined);
  assert.equal(hasPermission(employee, 'finance', 'read'), false);

  const adminCtx = buildAiContext(data, admin, 'USD', 'Acme', 'Tech');
  assert.equal((adminCtx.finance as Record<string, unknown>).totalRevenue, 5000);
  assert.equal((adminCtx.humanResources as Record<string, unknown>).totalPayrollPaid, 7000);
});
