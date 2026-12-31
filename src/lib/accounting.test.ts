import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReversalLines,
  computeArApAgeing,
  computeTrialBalance,
  evaluateWorkflowRule,
  validateJournalBalance,
} from './accounting.ts';
import { classifySpecialist, runAuthorizedTools } from '../../server/ai/orchestrator.ts';
import type { JournalEntry, LedgerAccount, WorkspaceData } from './types.ts';

function makeWorkspace(): WorkspaceData {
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

test('validateJournalBalance enforces at least two lines and equal debits/credits', () => {
  assert.equal(validateJournalBalance([{ debit: 100, credit: 0 }]).valid, false);
  assert.equal(validateJournalBalance([{ debit: 100, credit: 0 }, { debit: 0, credit: 95 }]).valid, false);
  const ok = validateJournalBalance([
    { debit: 250.5, credit: 0 },
    { debit: 0, credit: 200 },
    { debit: 0, credit: 50.5 },
  ]);
  assert.equal(ok.valid, true);
  assert.equal(ok.totalDebit, 250.5);
  assert.equal(ok.totalCredit, 250.5);
  assert.equal(ok.difference, 0);
});

test('buildReversalLines swaps debits and credits and computeTrialBalance nets reversal to zero', () => {
  const accounts: LedgerAccount[] = [
    { id: 'a1', code: '1000', name: 'Cash', type: 'asset', createdBy: 'u1' },
    { id: 'a2', code: '4000', name: 'Revenue', type: 'revenue', createdBy: 'u1' },
  ];
  const entry: JournalEntry = {
    id: 'je1',
    entryNumber: 'JE-100',
    date: '2026-02-01',
    description: 'Cash sale',
    status: 'posted',
    lines: [
      { accountId: 'a1', accountCode: '1000', accountName: 'Cash', debit: 500, credit: 0 },
      { accountId: 'a2', accountCode: '4000', accountName: 'Revenue', debit: 0, credit: 500 },
    ],
    totalDebit: 500,
    totalCredit: 500,
    createdBy: 'u1',
  };
  const revLines = buildReversalLines(entry);
  assert.equal(revLines[0].credit, 500);
  assert.equal(revLines[1].debit, 500);

  const tbBefore = computeTrialBalance(accounts, [entry]);
  assert.equal(tbBefore.balanced, true);
  assert.equal(tbBefore.assets, 500);
  assert.equal(tbBefore.revenue, 500);
  assert.equal(tbBefore.netIncome, 500);

  const revEntry: JournalEntry = {
    ...entry,
    id: 'je2',
    entryNumber: 'REV-JE-100',
    lines: revLines,
    reversalOfId: 'je1',
  };
  const tbAfter = computeTrialBalance(accounts, [{ ...entry, status: 'reversed' }, revEntry]);
  assert.equal(tbAfter.balanced, true);
  assert.equal(tbAfter.assets, 0);
  assert.equal(tbAfter.revenue, 0);
  assert.equal(tbAfter.netIncome, 0);
});

test('computeArApAgeing buckets open invoices and purchase orders accurately', () => {
  const res = computeArApAgeing(
    [
      {
        id: 'i1', invoiceNumber: 'INV-1', docType: 'invoice', customerName: 'A',
        issueDate: '2026-01-01', dueDate: '2026-02-15', subtotal: 100, taxAmount: 0, total: 100, amountPaid: 0,
        status: 'sent', items: [], createdBy: 'u1',
      },
      {
        id: 'i2', invoiceNumber: 'INV-2', docType: 'invoice', customerName: 'B',
        issueDate: '2025-12-01', dueDate: '2026-01-20', subtotal: 200, taxAmount: 0, total: 200, amountPaid: 50,
        status: 'partial', items: [], createdBy: 'u1',
      },
      {
        id: 'i3', invoiceNumber: 'INV-3', docType: 'invoice', customerName: 'C',
        issueDate: '2025-10-01', dueDate: '2025-10-15', subtotal: 400, taxAmount: 0, total: 400, amountPaid: 0,
        status: 'sent', items: [], createdBy: 'u1',
      },
    ],
    [
      {
        id: 'p1', poNumber: 'PO-1', supplierName: 'Sup', orderDate: '2026-01-01', expectedDate: '2026-01-10',
        items: [], total: 300, status: 'ordered', paymentStatus: 'partial', amountPaid: 100, createdBy: 'u1',
      },
    ],
    '2026-02-01',
  );
  assert.equal(res.ar.current, 100);
  assert.equal(res.ar.days1to30, 150);
  assert.equal(res.ar.days90plus, 400);
  assert.equal(res.ar.total, 650);
  assert.equal(res.ap.days1to30, 200);
  assert.equal(res.ap.total, 200);
});

test('evaluateWorkflowRule flags overdue invoices and low stock items deterministically', () => {
  const data = makeWorkspace();
  data.invoices.push({
    id: 'i1', invoiceNumber: 'INV-9', docType: 'invoice', customerName: 'Acme',
    issueDate: '2026-01-01', dueDate: '2026-01-10', subtotal: 1000, taxAmount: 0, total: 1000, amountPaid: 0,
    status: 'sent', items: [], createdBy: 'u1',
  });
  data.products.push({
    id: 'p1', sku: 'SKU-1', name: 'Sensor', type: 'product', category: 'Parts',
    unitPrice: 50, costPrice: 20, stockQty: 2, reorderLevel: 5, unit: 'pcs', createdBy: 'u1',
  });

  const invEval = evaluateWorkflowRule(
    {
      id: 'w1', name: 'Overdue Check', triggerType: 'overdue_invoice', thresholdValue: 500,
      actionSummary: 'Follow up', targetModule: 'finance', requiresApproval: true, enabled: true, createdBy: 'u1',
    },
    data,
    '2026-02-01',
  );
  assert.equal(invEval.matchedCount, 1);
  assert.equal(invEval.status, 'needs_review');

  const stockEval = evaluateWorkflowRule(
    {
      id: 'w2', name: 'Low Stock', triggerType: 'low_stock',
      actionSummary: 'Reorder', targetModule: 'inventory', requiresApproval: false, enabled: true, createdBy: 'u1',
    },
    data,
    '2026-02-01',
  );
  assert.equal(stockEval.matchedCount, 1);
  assert.equal(stockEval.status, 'completed');
});

test('orchestrator classifies specialists and respects module restrictions in tool trace', () => {
  assert.equal(classifySpecialist('Why is our net profit down and which invoices are overdue?'), 'finance');
  assert.equal(classifySpecialist('Which SKUs need reordering?'), 'inventory');
  assert.equal(classifySpecialist('Draft a board-ready monthly management report'), 'reporting');
  assert.equal(classifySpecialist('Check our sales pipeline win rate'), 'sales');

  const restrictedResult = runAuthorizedTools('finance', {
    organization: { name: 'Acme', currency: 'USD', industry: 'Tech' },
    // finance & sales intentionally omitted (unauthorized caller)
  });
  assert.equal(restrictedResult.toolTrace[0].status, 'restricted');
  assert.equal(restrictedResult.verifiedFigures.length, 0);

  const authorizedResult = runAuthorizedTools('finance', {
    organization: { name: 'Acme', currency: 'USD', industry: 'Tech' },
    finance: {
      recordCount: 3,
      invoiceCount: 1,
      totalRevenue: 12000,
      totalExpenses: 4000,
      netProfit: 8000,
      profitMarginPct: 66.7,
      outstandingInvoicesAmount: 2500,
      overdueInvoicesCount: 1,
      overdueInvoices: [{ invoiceNumber: 'INV-42', customerName: 'Beta', balance: 2500, dueDate: '2026-01-01' }],
    },
  });
  assert.equal(authorizedResult.toolTrace[0].status, 'ok');
  assert.equal(authorizedResult.references[0].label, 'INV-42');
  assert.equal(authorizedResult.references[0].module, 'finance');
});
