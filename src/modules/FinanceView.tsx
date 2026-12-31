import React, { useMemo, useState } from 'react';
import { Download, Plus, Printer, RotateCcw } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  buildReversalLines,
  computeArApAgeing,
  computeTrialBalance,
  DEFAULT_CHART_OF_ACCOUNTS,
  validateJournalBalance,
} from '../lib/accounting';
import {
  createOrgRecord,
  deleteOrgRecord,
  recordInvoicePaymentAtomic,
  reverseJournalEntryAtomic,
  seedDefaultChartOfAccounts,
  triggerFileDownload,
  updateOrgRecord,
} from '../lib/db';
import { getFriendlyError } from '../lib/firebase';
import {
  buildCsv,
  computeBudgetUtilization,
  computeFinancialSummary,
  computeLineTotals,
  formatCurrencyExact,
  isInvoiceOverdue,
  round2,
} from '../lib/calculations';
import { isOrgAdmin } from '../lib/permissions';
import type {
  FinancialTransaction,
  Invoice,
  JournalEntry,
  JournalLine,
  LedgerAccount,
  LineItem,
} from '../lib/types';
import {
  Button,
  ConfirmButton,
  EmptyState,
  Field,
  inputClass,
  Modal,
  PageHeader,
  StatMetric,
  StatusText,
  TabBar,
  TableShell,
  textareaClass,
  useToast,
} from '../components/ui';

type FinanceTab = 'transactions' | 'budgets' | 'invoices' | 'accounts' | 'journals' | 'ageing' | 'pnl';

interface DraftJournalLine {
  accountId: string;
  debit: string;
  credit: string;
  memo: string;
}

export function FinanceView() {
  const { organization, member, data, canWrite, refreshWorkspace } = useWorkspace();
  const { notify } = useToast();
  const orgId = organization!.id;
  const currency = organization!.currency || 'USD';
  const writable = canWrite('finance');
  const admin = isOrgAdmin(member);

  const [tab, setTab] = useState<FinanceTab>('transactions');
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'income' | 'expense'>('all');
  const [search, setSearch] = useState('');

  // Transaction modal
  const [txModal, setTxModal] = useState(false);
  const [editingTx, setEditingTx] = useState<FinancialTransaction | null>(null);
  const [txForm, setTxForm] = useState({
    type: 'income' as 'income' | 'expense',
    category: '',
    amount: '',
    date: new Date().toISOString().slice(0, 10),
    description: '',
    reference: '',
    status: 'cleared' as FinancialTransaction['status'],
  });

  // Budget modal
  const [budgetModal, setBudgetModal] = useState(false);
  const [budgetForm, setBudgetForm] = useState({
    name: '',
    category: '',
    limitAmount: '',
    period: 'monthly' as 'monthly' | 'quarterly' | 'annual',
    startDate: new Date().toISOString().slice(0, 8) + '01',
    endDate: new Date().toISOString().slice(0, 10),
  });

  // Invoice modal
  const [invModal, setInvModal] = useState(false);
  const [invForm, setInvForm] = useState({
    invoiceNumber: `INV-${Date.now().toString().slice(-6)}`,
    docType: 'invoice' as 'invoice' | 'quotation',
    customerId: '',
    customerName: '',
    issueDate: new Date().toISOString().slice(0, 10),
    dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    taxRate: String(organization?.taxRate ?? 0),
    notes: '',
    items: [{ name: '', quantity: 1, unitPrice: 0, total: 0 }] as LineItem[],
  });

  // Payment modal
  const [payModalInv, setPayModalInv] = useState<Invoice | null>(null);
  const [payAmount, setPayAmount] = useState('');

  // Chart of Accounts modal
  const [accountModal, setAccountModal] = useState(false);
  const [accountForm, setAccountForm] = useState({
    code: '',
    name: '',
    type: 'expense' as LedgerAccount['type'],
    description: '',
  });

  // Journal Entry modal
  const [journalModal, setJournalModal] = useState(false);
  const [journalForm, setJournalForm] = useState({
    entryNumber: `JE-${Date.now().toString().slice(-6)}`,
    date: new Date().toISOString().slice(0, 10),
    description: '',
    reference: '',
    postImmediately: true,
    lines: [
      { accountId: '', debit: '', credit: '', memo: '' },
      { accountId: '', debit: '', credit: '', memo: '' },
    ] as DraftJournalLine[],
  });

  const [busy, setBusy] = useState(false);

  const summary = useMemo(
    () =>
      computeFinancialSummary(
        data.transactions,
        data.invoices,
        new Date().toISOString().slice(0, 10),
        periodStart || undefined,
        periodEnd || undefined,
      ),
    [data.transactions, data.invoices, periodStart, periodEnd],
  );

  const budgetRows = useMemo(
    () => computeBudgetUtilization(data.budgets, data.transactions),
    [data.budgets, data.transactions],
  );

  const sortedAccounts = useMemo(
    () => [...data.accounts].sort((a, b) => a.code.localeCompare(b.code)),
    [data.accounts],
  );

  const trialBalance = useMemo(
    () => computeTrialBalance(data.accounts, data.journalEntries),
    [data.accounts, data.journalEntries],
  );

  const ageing = useMemo(
    () => computeArApAgeing(data.invoices, data.purchaseOrders),
    [data.invoices, data.purchaseOrders],
  );

  const filteredTx = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.transactions.filter((t) => {
      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      if (periodStart && t.date < periodStart) return false;
      if (periodEnd && t.date > periodEnd) return false;
      if (q && !`${t.description} ${t.category} ${t.reference || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data.transactions, typeFilter, periodStart, periodEnd, search]);

  const draftBalanceCheck = useMemo(
    () =>
      validateJournalBalance(
        journalForm.lines.map((l) => ({
          debit: Number(l.debit) || 0,
          credit: Number(l.credit) || 0,
        })),
      ),
    [journalForm.lines],
  );

  const openNewTx = () => {
    setEditingTx(null);
    setTxForm({
      type: 'income',
      category: '',
      amount: '',
      date: new Date().toISOString().slice(0, 10),
      description: '',
      reference: '',
      status: 'cleared',
    });
    setTxModal(true);
  };

  const openEditTx = (tx: FinancialTransaction) => {
    setEditingTx(tx);
    setTxForm({
      type: tx.type,
      category: tx.category,
      amount: String(tx.amount),
      date: tx.date,
      description: tx.description,
      reference: tx.reference || '',
      status: tx.status,
    });
    setTxModal(true);
  };

  const saveTx = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = round2(Number(txForm.amount));
    if (!Number.isFinite(amount) || amount < 0) {
      notify('Enter a valid non-negative amount.', 'error');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        type: txForm.type,
        category: txForm.category.trim(),
        amount,
        date: txForm.date,
        description: txForm.description.trim(),
        reference: txForm.reference.trim(),
        status: txForm.status,
      };
      if (editingTx) {
        await updateOrgRecord(orgId, 'transactions', editingTx.id, payload, {
          module: 'finance',
          auditSummary: `Updated ${payload.type} transaction (${payload.amount})`,
        });
        notify('Transaction updated.');
      } else {
        await createOrgRecord(orgId, 'transactions', payload, {
          idPrefix: 'tx',
          module: 'finance',
          auditSummary: `Recorded ${payload.type}: ${payload.description} (${payload.amount})`,
        });
        notify('Transaction recorded.');
      }
      setTxModal(false);
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteTx = async (tx: FinancialTransaction) => {
    try {
      await deleteOrgRecord(orgId, 'transactions', tx.id, {
        module: 'finance',
        auditSummary: `Deleted transaction "${tx.description}"`,
      });
      notify('Transaction deleted.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    }
  };

  const saveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const limitAmount = round2(Number(budgetForm.limitAmount));
    if (limitAmount < 0 || !Number.isFinite(limitAmount)) {
      notify('Enter a valid budget limit.', 'error');
      return;
    }
    setBusy(true);
    try {
      await createOrgRecord(
        orgId,
        'budgets',
        {
          name: budgetForm.name.trim(),
          category: budgetForm.category.trim(),
          limitAmount,
          period: budgetForm.period,
          startDate: budgetForm.startDate,
          endDate: budgetForm.endDate,
        },
        { idPrefix: 'bgt', module: 'finance', auditSummary: `Created budget "${budgetForm.name}"` },
      );
      setBudgetModal(false);
      notify('Budget created.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const validItems = invForm.items
      .filter((i) => i.name.trim() && i.quantity > 0)
      .map((i) => ({
        name: i.name.trim(),
        quantity: Number(i.quantity),
        unitPrice: round2(Number(i.unitPrice)),
        total: round2(Number(i.quantity) * Number(i.unitPrice)),
      }));
    if (validItems.length === 0) {
      notify('Add at least one line item.', 'error');
      return;
    }
    const totals = computeLineTotals(validItems, Number(invForm.taxRate) || 0);
    setBusy(true);
    try {
      await createOrgRecord(
        orgId,
        'invoices',
        {
          invoiceNumber: invForm.invoiceNumber.trim(),
          docType: invForm.docType,
          customerId: invForm.customerId || undefined,
          customerName: invForm.customerName.trim(),
          issueDate: invForm.issueDate,
          dueDate: invForm.dueDate,
          subtotal: totals.subtotal,
          taxAmount: totals.taxAmount,
          total: totals.total,
          amountPaid: 0,
          status: 'sent',
          items: validItems,
          notes: invForm.notes.trim(),
        },
        { idPrefix: 'inv', module: 'finance', auditSummary: `Issued ${invForm.docType} ${invForm.invoiceNumber}` },
      );
      setInvModal(false);
      notify(`${invForm.docType === 'invoice' ? 'Invoice' : 'Quotation'} created.`);
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const recordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModalInv) return;
    const amt = round2(Number(payAmount));
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Payment amount must be greater than zero.', 'error');
      return;
    }
    const remainingBalance = round2(Math.max(0, payModalInv.total - payModalInv.amountPaid));
    if (amt > remainingBalance + 0.005) {
      notify(`Payment cannot exceed open balance (${formatCurrencyExact(remainingBalance, currency)}).`, 'error');
      return;
    }
    const newPaid = round2(Math.min(payModalInv.total, payModalInv.amountPaid + amt));
    const newStatus: 'partial' | 'paid' = newPaid >= payModalInv.total - 0.005 ? 'paid' : 'partial';
    setBusy(true);
    try {
      await recordInvoicePaymentAtomic({
        orgId,
        invoiceId: payModalInv.id,
        invoiceNumber: payModalInv.invoiceNumber,
        customerName: payModalInv.customerName,
        newAmountPaid: newPaid,
        newStatus,
        paymentAmount: amt,
      });
      setPayModalInv(null);
      setPayAmount('');
      notify('Payment atomically recorded and posted to ledger.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const initializeAccounts = async () => {
    setBusy(true);
    try {
      await seedDefaultChartOfAccounts(orgId, DEFAULT_CHART_OF_ACCOUNTS);
      notify('Standard Chart of Accounts initialized.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = accountForm.code.trim();
    if (data.accounts.some((a) => a.code === code)) {
      notify(`Account code ${code} already exists.`, 'error');
      return;
    }
    setBusy(true);
    try {
      await createOrgRecord(
        orgId,
        'accounts',
        {
          code,
          name: accountForm.name.trim(),
          type: accountForm.type,
          description: accountForm.description.trim(),
          isSystem: false,
        },
        { idPrefix: 'acc', module: 'finance', auditSummary: `Added GL account ${code} ${accountForm.name.trim()}` },
      );
      setAccountModal(false);
      setAccountForm({ code: '', name: '', type: 'expense', description: '' });
      notify('Account created.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const openNewJournal = () => {
    const first = sortedAccounts[0]?.id || '';
    const second = sortedAccounts[1]?.id || first;
    setJournalForm({
      entryNumber: `JE-${Date.now().toString().slice(-6)}`,
      date: new Date().toISOString().slice(0, 10),
      description: '',
      reference: '',
      postImmediately: true,
      lines: [
        { accountId: first, debit: '', credit: '', memo: '' },
        { accountId: second, debit: '', credit: '', memo: '' },
      ],
    });
    setJournalModal(true);
  };

  const saveJournalEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedLines: JournalLine[] = [];
    for (const l of journalForm.lines) {
      const debit = round2(Math.max(0, Number(l.debit) || 0));
      const credit = round2(Math.max(0, Number(l.credit) || 0));
      if (debit === 0 && credit === 0) continue;
      if (debit > 0 && credit > 0) {
        notify('Each journal line must contain either a debit or a credit, not both.', 'error');
        return;
      }
      const acc = sortedAccounts.find((a) => a.id === l.accountId);
      if (!acc) {
        notify('Select an account for every non-zero line.', 'error');
        return;
      }
      parsedLines.push({
        accountId: acc.id,
        accountCode: acc.code,
        accountName: acc.name,
        debit,
        credit,
        ...(l.memo.trim() ? { memo: l.memo.trim().slice(0, 120) } : {}),
      });
    }

    const check = validateJournalBalance(parsedLines);
    if (!check.valid) {
      notify(check.error || 'Journal entry is not balanced.', 'error');
      return;
    }

    setBusy(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      await createOrgRecord(
        orgId,
        'journalEntries',
        {
          entryNumber: journalForm.entryNumber.trim(),
          date: journalForm.date,
          description: journalForm.description.trim(),
          reference: journalForm.reference.trim(),
          status: journalForm.postImmediately ? 'posted' : 'draft',
          lines: parsedLines,
          totalDebit: check.totalDebit,
          totalCredit: check.totalCredit,
          ...(journalForm.postImmediately ? { postedAt: today } : {}),
        },
        {
          idPrefix: 'je',
          module: 'finance',
          auditSummary: `${journalForm.postImmediately ? 'Posted' : 'Saved draft'} journal entry ${journalForm.entryNumber} (${check.totalDebit})`,
        },
      );
      setJournalModal(false);
      notify(journalForm.postImmediately ? 'Journal entry posted.' : 'Draft journal entry saved.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const postDraftJournal = async (entry: JournalEntry) => {
    const check = validateJournalBalance(entry.lines);
    if (!check.valid) {
      notify(check.error || 'Cannot post unbalanced entry.', 'error');
      return;
    }
    setBusy(true);
    try {
      await updateOrgRecord(
        orgId,
        'journalEntries',
        entry.id,
        { status: 'posted', postedAt: new Date().toISOString().slice(0, 10) },
        { module: 'finance', auditSummary: `Posted journal entry ${entry.entryNumber}` },
      );
      notify(`Journal entry ${entry.entryNumber} posted.`);
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const reverseJournal = async (entry: JournalEntry) => {
    setBusy(true);
    try {
      const reversalLines = buildReversalLines(entry);
      await reverseJournalEntryAtomic({
        orgId,
        entryId: entry.id,
        entryNumber: entry.entryNumber,
        description: entry.description,
        lines: reversalLines,
        totalDebit: entry.totalDebit,
        totalCredit: entry.totalCredit,
      });
      notify(`Reversed ${entry.entryNumber} with offsetting entry REV-${entry.entryNumber}.`);
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const exportTransactionsCsv = () => {
    const csv = buildCsv(
      ['Date', 'Type', 'Category', 'Description', 'Reference', 'Status', `Amount (${currency})`],
      filteredTx.map((t) => [t.date, t.type, t.category, t.description, t.reference || '', t.status, t.amount]),
    );
    triggerFileDownload(`transactions-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    notify('Transactions exported to CSV.');
  };

  const primaryActionLabel =
    tab === 'budgets'
      ? 'New budget'
      : tab === 'invoices'
        ? 'New invoice'
        : tab === 'accounts'
          ? 'Add account'
          : tab === 'journals'
            ? 'New journal entry'
            : 'Record transaction';

  const handlePrimaryAction = () => {
    if (tab === 'budgets') setBudgetModal(true);
    else if (tab === 'invoices') {
      setInvForm((f) => ({ ...f, invoiceNumber: `INV-${Date.now().toString().slice(-6)}` }));
      setInvModal(true);
    } else if (tab === 'accounts') {
      setAccountModal(true);
    } else if (tab === 'journals') {
      if (sortedAccounts.length < 2) {
        notify('Initialize or add at least two accounts in Chart of Accounts first.', 'info');
        setTab('accounts');
        return;
      }
      openNewJournal();
    } else {
      openNewTx();
    }
  };

  const invTotals = computeLineTotals(invForm.items, Number(invForm.taxRate) || 0);

  return (
    <div>
      <PageHeader
        title="Financial Management"
        subtitle={`Ledger, double-entry accounting, budgets, invoices, ageing, and profit & loss in ${currency}`}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={exportTransactionsCsv}>
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </Button>
            <Button variant="secondary" size="sm" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5" />
              Print / PDF
            </Button>
            {writable && (
              <Button variant="primary" size="sm" onClick={handlePrimaryAction}>
                <Plus className="w-3.5 h-3.5" />
                {primaryActionLabel}
              </Button>
            )}
          </>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatMetric label="Total Revenue" value={formatCurrencyExact(summary.totalRevenue, currency)} />
        <StatMetric label="Total Expenses" value={formatCurrencyExact(summary.totalExpenses, currency)} />
        <StatMetric
          label="Net Profit"
          value={formatCurrencyExact(summary.netProfit, currency)}
          meta={`${summary.profitMarginPct}% margin`}
          tone={summary.netProfit >= 0 ? 'positive' : 'danger'}
        />
        <StatMetric
          label="Receivables Open"
          value={formatCurrencyExact(summary.outstandingInvoicesAmount, currency)}
          meta={`${summary.overdueInvoicesCount} overdue`}
          tone={summary.overdueInvoicesCount > 0 ? 'danger' : 'neutral'}
        />
      </div>

      {/* Tabs & Period Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 mb-5">
        <TabBar
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'transactions', label: 'Transactions', count: data.transactions.length },
            { id: 'budgets', label: 'Budgets', count: data.budgets.length },
            { id: 'invoices', label: 'Invoices', count: data.invoices.length },
            { id: 'accounts', label: 'Chart of Accounts', count: data.accounts.length },
            { id: 'journals', label: 'Journals & Trial Balance', count: data.journalEntries.length },
            { id: 'ageing', label: 'AR / AP Ageing' },
            { id: 'pnl', label: 'Profit & Loss' },
          ]}
        />
        {(tab === 'transactions' || tab === 'pnl') && (
          <div className="flex flex-wrap items-center gap-2 no-print shrink-0">
            <input
              type="date"
              aria-label="Period start date"
              value={periodStart}
              onChange={(e) => setPeriodStart(e.target.value)}
              className="h-8 px-2 text-xs bg-white border border-[#D8D4CC] rounded-md"
            />
            <span className="text-xs text-zinc-400">to</span>
            <input
              type="date"
              aria-label="Period end date"
              value={periodEnd}
              onChange={(e) => setPeriodEnd(e.target.value)}
              className="h-8 px-2 text-xs bg-white border border-[#D8D4CC] rounded-md"
            />
            {(periodStart || periodEnd) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPeriodStart('');
                  setPeriodEnd('');
                }}
              >
                Clear
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Transactions Tab */}
      {tab === 'transactions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 no-print">
            <input
              type="search"
              placeholder="Search description, category, or reference..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 px-3 text-[13px] bg-white border border-[#D8D4CC] rounded-md w-full sm:w-72"
            />
            <select
              aria-label="Filter by transaction type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | 'income' | 'expense')}
              className="h-9 px-3 text-[13px] bg-white border border-[#D8D4CC] rounded-md"
            >
              <option value="all">All types</option>
              <option value="income">Income only</option>
              <option value="expense">Expenses only</option>
            </select>
          </div>

          {filteredTx.length === 0 ? (
            <EmptyState
              title="No transactions found"
              description="Record your organization's income and expense entries to build live cash flow and profitability tracking."
              actionLabel={writable ? 'Record first transaction' : undefined}
              onAction={writable ? openNewTx : undefined}
            />
          ) : (
            <TableShell>
              <table className="w-full text-[13px]">
                <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
                  <tr>
                    <th className="text-left px-4 py-2.5">Date</th>
                    <th className="text-left px-4 py-2.5">Description</th>
                    <th className="text-left px-4 py-2.5">Category</th>
                    <th className="text-left px-4 py-2.5">Type</th>
                    <th className="text-left px-4 py-2.5">Status</th>
                    <th className="text-right px-4 py-2.5">Amount</th>
                    {writable && <th className="text-right px-4 py-2.5 no-print">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EEE9]">
                  {filteredTx.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[#FAF9F7]">
                      <td className="px-4 py-2.5 font-mono text-xs text-zinc-600 whitespace-nowrap">{tx.date}</td>
                      <td className="px-4 py-2.5 text-[#141416]">
                        <div>{tx.description}</div>
                        {tx.reference && <div className="text-xs text-zinc-400 font-mono">{tx.reference}</div>}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-600">{tx.category}</td>
                      <td className="px-4 py-2.5 capitalize text-zinc-700">{tx.type}</td>
                      <td className="px-4 py-2.5">
                        <StatusText status={tx.status} />
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono tabular-nums font-medium whitespace-nowrap ${tx.type === 'income' ? 'text-emerald-700' : 'text-[#141416]'}`}
                      >
                        {tx.type === 'income' ? '+' : '-'}
                        {formatCurrencyExact(tx.amount, currency)}
                      </td>
                      {writable && (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap no-print">
                          <button
                            type="button"
                            onClick={() => openEditTx(tx)}
                            className="text-xs text-zinc-600 hover:text-[#141416] px-2 py-1 cursor-pointer"
                          >
                            Edit
                          </button>
                          {admin && (
                            <ConfirmButton
                              label="Delete"
                              onConfirm={() => void deleteTx(tx)}
                              ariaLabel={`Delete ${tx.description}`}
                            />
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableShell>
          )}
        </div>
      )}

      {/* Budgets Tab */}
      {tab === 'budgets' &&
        (budgetRows.length === 0 ? (
          <EmptyState
            title="No budgets configured"
            description="Create category budgets to monitor spending limits against actual recorded expense transactions."
            actionLabel={writable ? 'Create first budget' : undefined}
            onAction={writable ? () => setBudgetModal(true) : undefined}
          />
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {budgetRows.map(({ budget, spent, remaining, utilizationPct, isExceeded }) => (
              <div key={budget.id} className="bg-white border border-[#E6E3DC] rounded-lg p-5">
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#141416]">{budget.name}</h3>
                    <p className="text-xs text-zinc-500">
                      {budget.category} · {budget.period} · {budget.startDate} to {budget.endDate}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-mono tabular-nums font-medium ${isExceeded ? 'text-red-700' : 'text-zinc-700'}`}
                  >
                    {utilizationPct}%
                  </span>
                </div>
                <div className="h-2 bg-[#F0EEE9] rounded-full overflow-hidden mb-3">
                  <div
                    className={`h-full rounded-full ${isExceeded ? 'bg-red-600' : utilizationPct >= 80 ? 'bg-amber-600' : 'bg-[#141416]'}`}
                    style={{ width: `${Math.min(100, utilizationPct)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-zinc-600 font-mono tabular-nums">
                  <span>Spent: {formatCurrencyExact(spent, currency)}</span>
                  <span>Limit: {formatCurrencyExact(budget.limitAmount, currency)}</span>
                </div>
                <div className="mt-2 flex items-center justify-between text-xs">
                  <span className={remaining < 0 ? 'text-red-700 font-medium' : 'text-emerald-700'}>
                    {remaining < 0
                      ? `Exceeded by ${formatCurrencyExact(Math.abs(remaining), currency)}`
                      : `Remaining: ${formatCurrencyExact(remaining, currency)}`}
                  </span>
                  {admin && (
                    <ConfirmButton
                      label="Delete"
                      onConfirm={async () => {
                        await deleteOrgRecord(orgId, 'budgets', budget.id, {
                          module: 'finance',
                          auditSummary: `Deleted budget ${budget.name}`,
                        });
                        notify('Budget deleted.');
                        await refreshWorkspace();
                      }}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}

      {/* Invoices Tab */}
      {tab === 'invoices' &&
        (data.invoices.length === 0 ? (
          <EmptyState
            title="No invoices or quotations yet"
            description="Generate customer invoices or quotations with automatic tax totals and atomic partial payment tracking."
            actionLabel={writable ? 'Create invoice' : undefined}
            onAction={writable ? () => setInvModal(true) : undefined}
          />
        ) : (
          <TableShell>
            <table className="w-full text-[13px]">
              <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
                <tr>
                  <th className="text-left px-4 py-2.5">Number</th>
                  <th className="text-left px-4 py-2.5">Customer</th>
                  <th className="text-left px-4 py-2.5">Type</th>
                  <th className="text-left px-4 py-2.5">Due Date</th>
                  <th className="text-left px-4 py-2.5">Status</th>
                  <th className="text-right px-4 py-2.5">Total</th>
                  <th className="text-right px-4 py-2.5">Balance</th>
                  {writable && <th className="text-right px-4 py-2.5 no-print">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EEE9]">
                {data.invoices.map((inv) => {
                  const balance = Math.max(0, round2(inv.total - inv.amountPaid));
                  const displayStatus = isInvoiceOverdue(inv, new Date().toISOString().slice(0, 10))
                    ? 'overdue'
                    : inv.status;
                  return (
                    <tr key={inv.id} className="hover:bg-[#FAF9F7]">
                      <td className="px-4 py-2.5 font-mono text-xs text-[#141416] font-medium whitespace-nowrap">
                        {inv.invoiceNumber}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-800">{inv.customerName}</td>
                      <td className="px-4 py-2.5 capitalize text-zinc-600">{inv.docType}</td>
                      <td className="px-4 py-2.5 font-mono text-xs text-zinc-600 whitespace-nowrap">{inv.dueDate}</td>
                      <td className="px-4 py-2.5">
                        <StatusText status={displayStatus} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#141416] whitespace-nowrap">
                        {formatCurrencyExact(inv.total, currency)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-700 whitespace-nowrap">
                        {formatCurrencyExact(balance, currency)}
                      </td>
                      {writable && (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap no-print">
                          {inv.docType === 'invoice' && balance > 0 && inv.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayModalInv(inv);
                                setPayAmount(String(balance));
                              }}
                              className="text-xs font-medium text-amber-700 hover:text-amber-800 px-2 py-1 cursor-pointer"
                            >
                              Record payment
                            </button>
                          )}
                          {admin && (
                            <ConfirmButton
                              label="Delete"
                              onConfirm={async () => {
                                await deleteOrgRecord(orgId, 'invoices', inv.id, {
                                  module: 'finance',
                                  auditSummary: `Deleted invoice ${inv.invoiceNumber}`,
                                });
                                notify('Invoice deleted.');
                                await refreshWorkspace();
                              }}
                            />
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableShell>
        ))}

      {/* Chart of Accounts Tab */}
      {tab === 'accounts' &&
        (sortedAccounts.length === 0 ? (
          <EmptyState
            title="No Chart of Accounts configured"
            description="Initialize the standard double-entry accounts (Cash, AR, AP, Inventory, Equity, Revenue, COGS, Operating & Payroll Expenses) or add custom codes."
            actionLabel={writable ? 'Initialize Standard Chart of Accounts' : undefined}
            onAction={writable ? () => void initializeAccounts() : undefined}
          />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-zinc-500">
                {sortedAccounts.length} active ledger accounts across assets, liabilities, equity, revenue, and expenses.
              </p>
              {writable && (
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setAccountModal(true)}>
                    <Plus className="w-3.5 h-3.5" />
                    Add account
                  </Button>
                </div>
              )}
            </div>
            <TableShell>
              <table className="w-full text-[13px]">
                <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
                  <tr>
                    <th className="text-left px-4 py-2.5">Code</th>
                    <th className="text-left px-4 py-2.5">Account Name</th>
                    <th className="text-left px-4 py-2.5">Type</th>
                    <th className="text-left px-4 py-2.5">Description</th>
                    <th className="text-right px-4 py-2.5">Net Balance</th>
                    {admin && <th className="text-right px-4 py-2.5 no-print">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EEE9]">
                  {sortedAccounts.map((acc) => {
                    const tbRow = trialBalance.rows.find((r) => r.accountCode === acc.code);
                    return (
                      <tr key={acc.id} className="hover:bg-[#FAF9F7]">
                        <td className="px-4 py-2.5 font-mono text-xs font-medium text-[#141416]">{acc.code}</td>
                        <td className="px-4 py-2.5 font-medium text-[#141416]">{acc.name}</td>
                        <td className="px-4 py-2.5 capitalize text-zinc-600">{acc.type}</td>
                        <td className="px-4 py-2.5 text-zinc-500 text-xs">{acc.description || '—'}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#141416]">
                          {formatCurrencyExact(tbRow?.netBalance ?? 0, currency)}
                        </td>
                        {admin && (
                          <td className="px-4 py-2.5 text-right whitespace-nowrap no-print">
                            {!acc.isSystem ? (
                              <ConfirmButton
                                label="Delete"
                                onConfirm={async () => {
                                  await deleteOrgRecord(orgId, 'accounts', acc.id, {
                                    module: 'finance',
                                    auditSummary: `Deleted GL account ${acc.code} ${acc.name}`,
                                  });
                                  notify('Account deleted.');
                                  await refreshWorkspace();
                                }}
                              />
                            ) : (
                              <span className="text-[11px] font-mono text-zinc-400">System</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableShell>
          </div>
        ))}

      {/* Journals & Trial Balance Tab */}
      {tab === 'journals' && (
        <div className="space-y-6">
          {/* Trial Balance Summary */}
          <div className="bg-white border border-[#E6E3DC] rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-[#FAF9F7] border-b border-[#ECEAE4] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[13.5px] font-semibold text-[#141416]">Trial Balance</h2>
                <p className="text-xs text-zinc-500">Computed from all posted and reversal journal entries</p>
              </div>
              <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                <span className="text-zinc-600">Debits: {formatCurrencyExact(trialBalance.totalDebit, currency)}</span>
                <span className="text-zinc-600">Credits: {formatCurrencyExact(trialBalance.totalCredit, currency)}</span>
                <span className={trialBalance.balanced ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                  {trialBalance.balanced ? 'Balanced' : 'Out of Balance'}
                </span>
              </div>
            </div>
            {trialBalance.rows.length === 0 ? (
              <p className="px-5 py-6 text-xs text-zinc-500">
                No posted journal lines yet. Post a balanced journal entry to populate your trial balance.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
                    <tr>
                      <th className="text-left px-4 py-2">Code</th>
                      <th className="text-left px-4 py-2">Account</th>
                      <th className="text-left px-4 py-2">Type</th>
                      <th className="text-right px-4 py-2">Total Debit</th>
                      <th className="text-right px-4 py-2">Total Credit</th>
                      <th className="text-right px-4 py-2">Net Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0EEE9]">
                    {trialBalance.rows.map((r) => (
                      <tr key={r.accountCode} className="hover:bg-[#FAF9F7]">
                        <td className="px-4 py-2 font-mono text-xs text-zinc-600">{r.accountCode}</td>
                        <td className="px-4 py-2 font-medium text-[#141416]">{r.accountName}</td>
                        <td className="px-4 py-2 capitalize text-zinc-500 text-xs">{r.type}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">{formatCurrencyExact(r.totalDebit, currency)}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">{formatCurrencyExact(r.totalCredit, currency)}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums font-medium text-[#141416]">
                          {formatCurrencyExact(r.netBalance, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Journal Entries List */}
          {data.journalEntries.length === 0 ? (
            <EmptyState
              title="No journal entries yet"
              description="Record double-entry adjustments, accruals, equity contributions, and opening balances. Posted entries remain immutable and are corrected via controlled reversals."
              actionLabel={writable ? 'Create journal entry' : undefined}
              onAction={writable ? handlePrimaryAction : undefined}
            />
          ) : (
            <div className="space-y-3">
              {data.journalEntries.map((entry) => (
                <div key={entry.id} className="bg-white border border-[#E6E3DC] rounded-lg overflow-hidden">
                  <div className="px-5 py-3 bg-[#FAF9F7] border-b border-[#ECEAE4] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <span className="font-mono font-semibold text-[#141416]">{entry.entryNumber}</span>
                      <span className="font-mono text-zinc-500">{entry.date}</span>
                      <span className="text-zinc-800 font-medium">{entry.description}</span>
                      <StatusText status={entry.status} />
                    </div>
                    <div className="flex items-center gap-2 no-print">
                      {writable && entry.status === 'draft' && (
                        <Button variant="dark" size="sm" disabled={busy} onClick={() => void postDraftJournal(entry)}>
                          Post entry
                        </Button>
                      )}
                      {writable && entry.status === 'posted' && !entry.reversalOfId && (
                        <ConfirmButton
                          label="Reverse"
                          onConfirm={() => void reverseJournal(entry)}
                          ariaLabel={`Reverse journal entry ${entry.entryNumber}`}
                        />
                      )}
                      {admin && entry.status === 'draft' && (
                        <ConfirmButton
                          label="Delete"
                          onConfirm={async () => {
                            await deleteOrgRecord(orgId, 'journalEntries', entry.id, {
                              module: 'finance',
                              auditSummary: `Deleted draft journal ${entry.entryNumber}`,
                            });
                            notify('Draft deleted.');
                            await refreshWorkspace();
                          }}
                        />
                      )}
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <tbody className="divide-y divide-[#F0EEE9]">
                        {entry.lines.map((ln, idx) => (
                          <tr key={idx}>
                            <td className="px-5 py-2 font-mono text-zinc-500 w-24">{ln.accountCode}</td>
                            <td className="px-3 py-2 text-[#141416]">
                              {ln.accountName}
                              {ln.memo && <span className="text-zinc-400 ml-2">— {ln.memo}</span>}
                            </td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums w-36 text-[#141416]">
                              {ln.debit > 0 ? `Dr ${formatCurrencyExact(ln.debit, currency)}` : ''}
                            </td>
                            <td className="px-5 py-2 text-right font-mono tabular-nums w-36 text-zinc-600">
                              {ln.credit > 0 ? `Cr ${formatCurrencyExact(ln.credit, currency)}` : ''}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {(entry.reversalOfId || entry.reversedById) && (
                    <div className="px-5 py-2 bg-[#FAF9F7] border-t border-[#ECEAE4] flex items-center gap-1.5 text-[11px] font-mono text-zinc-500">
                      <RotateCcw className="w-3 h-3" />
                      {entry.reversalOfId ? 'Offsetting reversal entry' : `Reversed via entry ID ${entry.reversedById}`}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* AR / AP Ageing Tab */}
      {tab === 'ageing' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-white border border-[#E6E3DC] rounded-lg overflow-hidden">
            <div className="px-5 py-4 bg-[#FAF9F7] border-b border-[#ECEAE4]">
              <h2 className="text-sm font-semibold text-[#141416]">Accounts Receivable (AR) Ageing</h2>
              <p className="text-xs text-zinc-500 mt-0.5">{ageing.ar.count} open customer invoice(s)</p>
            </div>
            <div className="p-5 divide-y divide-[#F0EEE9] text-[13px]">
              {[
                { label: 'Current (not yet due)', val: ageing.ar.current },
                { label: '1 – 30 days overdue', val: ageing.ar.days1to30 },
                { label: '31 – 60 days overdue', val: ageing.ar.days31to60 },
                { label: '61 – 90 days overdue', val: ageing.ar.days61to90 },
                { label: '90+ days overdue', val: ageing.ar.days90plus },
              ].map((b) => (
                <div key={b.label} className="py-2.5 flex items-center justify-between">
                  <span className="text-zinc-600">{b.label}</span>
                  <span className="font-mono tabular-nums font-medium text-[#141416]">
                    {formatCurrencyExact(b.val, currency)}
                  </span>
                </div>
              ))}
              <div className="pt-3 flex items-center justify-between border-t-2 border-[#141416] font-semibold">
                <span className="text-[#141416]">Total Receivables</span>
                <span className="font-mono tabular-nums text-[#141416]">{formatCurrencyExact(ageing.ar.total, currency)}</span>
              </div>
            </div>
          </div>

          <div className="bg-white border border-[#E6E3DC] rounded-lg overflow-hidden">
            <div className="px-5 py-4 bg-[#FAF9F7] border-b border-[#ECEAE4]">
              <h2 className="text-sm font-semibold text-[#141416]">Accounts Payable (AP) Ageing</h2>
              <p className="text-xs text-zinc-500 mt-0.5">{ageing.ap.count} open supplier purchase order(s)</p>
            </div>
            <div className="p-5 divide-y divide-[#F0EEE9] text-[13px]">
              {[
                { label: 'Current (not yet due)', val: ageing.ap.current },
                { label: '1 – 30 days overdue', val: ageing.ap.days1to30 },
                { label: '31 – 60 days overdue', val: ageing.ap.days31to60 },
                { label: '61 – 90 days overdue', val: ageing.ap.days61to90 },
                { label: '90+ days overdue', val: ageing.ap.days90plus },
              ].map((b) => (
                <div key={b.label} className="py-2.5 flex items-center justify-between">
                  <span className="text-zinc-600">{b.label}</span>
                  <span className="font-mono tabular-nums font-medium text-[#141416]">
                    {formatCurrencyExact(b.val, currency)}
                  </span>
                </div>
              ))}
              <div className="pt-3 flex items-center justify-between border-t-2 border-[#141416] font-semibold">
                <span className="text-[#141416]">Total Payables</span>
                <span className="font-mono tabular-nums text-[#141416]">{formatCurrencyExact(ageing.ap.total, currency)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* P&L Summary Tab */}
      {tab === 'pnl' && (
        <div className="bg-white border border-[#E6E3DC] rounded-lg p-6 max-w-3xl">
          <h2 className="text-base font-semibold text-[#141416] mb-1">Profit & Loss Statement</h2>
          <p className="text-xs text-zinc-500 mb-6">
            {periodStart || 'All time'} — {periodEnd || 'Present'} · Currency: {currency}
          </p>
          <div className="space-y-4 text-sm">
            <div className="flex items-center justify-between py-2 border-b border-[#E6E3DC]">
              <span className="font-medium text-[#141416]">Gross Revenue</span>
              <span className="font-mono tabular-nums font-semibold text-emerald-700">
                {formatCurrencyExact(summary.totalRevenue, currency)}
              </span>
            </div>
            <div>
              <p className="text-xs font-medium text-zinc-500 mb-2">Operating Expenses by Category</p>
              {summary.expensesByCategory.length === 0 ? (
                <p className="text-xs text-zinc-400 py-2">No expenses recorded in this period.</p>
              ) : (
                <div className="divide-y divide-[#F0EEE9]">
                  {summary.expensesByCategory.map((c) => (
                    <div key={c.name} className="flex items-center justify-between py-1.5 text-zinc-700">
                      <span>{c.name}</span>
                      <span className="font-mono tabular-nums">{formatCurrencyExact(c.value, currency)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between py-2 border-t border-[#E6E3DC]">
              <span className="font-medium text-[#141416]">Total Expenses</span>
              <span className="font-mono tabular-nums font-semibold text-[#141416]">
                {formatCurrencyExact(summary.totalExpenses, currency)}
              </span>
            </div>
            <div className="flex items-center justify-between py-3 border-t-2 border-[#141416] text-base">
              <span className="font-semibold text-[#141416]">Net Profit / (Loss)</span>
              <span
                className={`font-mono tabular-nums font-semibold ${summary.netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'}`}
              >
                {formatCurrencyExact(summary.netProfit, currency)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Transaction Modal */}
      <Modal
        open={txModal}
        onClose={() => setTxModal(false)}
        title={editingTx ? 'Edit transaction' : 'Record transaction'}
      >
        <form onSubmit={saveTx} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Type" htmlFor="tx-type" required>
              <select
                id="tx-type"
                value={txForm.type}
                onChange={(e) => setTxForm({ ...txForm, type: e.target.value as 'income' | 'expense' })}
                className={inputClass}
              >
                <option value="income">Income</option>
                <option value="expense">Expense</option>
              </select>
            </Field>
            <Field label="Date" htmlFor="tx-date" required>
              <input
                id="tx-date"
                type="date"
                required
                value={txForm.date}
                onChange={(e) => setTxForm({ ...txForm, date: e.target.value })}
                className={inputClass}
              />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Category" htmlFor="tx-cat" required>
              <input
                id="tx-cat"
                required
                maxLength={80}
                placeholder="e.g., Sales Revenue, Payroll, Rent"
                value={txForm.category}
                onChange={(e) => setTxForm({ ...txForm, category: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label={`Amount (${currency})`} htmlFor="tx-amt" required>
              <input
                id="tx-amt"
                type="number"
                required
                min="0"
                step="0.01"
                value={txForm.amount}
                onChange={(e) => setTxForm({ ...txForm, amount: e.target.value })}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
          </div>
          <Field label="Description" htmlFor="tx-desc" required>
            <input
              id="tx-desc"
              required
              maxLength={300}
              value={txForm.description}
              onChange={(e) => setTxForm({ ...txForm, description: e.target.value })}
              className={inputClass}
            />
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Reference" htmlFor="tx-ref">
              <input
                id="tx-ref"
                maxLength={80}
                placeholder="Invoice or receipt #"
                value={txForm.reference}
                onChange={(e) => setTxForm({ ...txForm, reference: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label="Status" htmlFor="tx-status">
              <select
                id="tx-status"
                value={txForm.status}
                onChange={(e) => setTxForm({ ...txForm, status: e.target.value as FinancialTransaction['status'] })}
                className={inputClass}
              >
                <option value="cleared">Cleared</option>
                <option value="pending">Pending</option>
                <option value="void">Void</option>
              </select>
            </Field>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setTxModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving...' : 'Save transaction'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Budget Modal */}
      <Modal open={budgetModal} onClose={() => setBudgetModal(false)} title="Create budget">
        <form onSubmit={saveBudget} className="space-y-4">
          <Field label="Budget name" htmlFor="b-name" required>
            <input
              id="b-name"
              required
              maxLength={100}
              value={budgetForm.name}
              onChange={(e) => setBudgetForm({ ...budgetForm, name: e.target.value })}
              className={inputClass}
            />
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Expense category" htmlFor="b-cat" required>
              <input
                id="b-cat"
                required
                maxLength={80}
                placeholder="Matches transaction category"
                value={budgetForm.category}
                onChange={(e) => setBudgetForm({ ...budgetForm, category: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label={`Limit (${currency})`} htmlFor="b-limit" required>
              <input
                id="b-limit"
                type="number"
                required
                min="0"
                step="0.01"
                value={budgetForm.limitAmount}
                onChange={(e) => setBudgetForm({ ...budgetForm, limitAmount: e.target.value })}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </Field>
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Period" htmlFor="b-period">
              <select
                id="b-period"
                value={budgetForm.period}
                onChange={(e) =>
                  setBudgetForm({ ...budgetForm, period: e.target.value as 'monthly' | 'quarterly' | 'annual' })
                }
                className={inputClass}
              >
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="annual">Annual</option>
              </select>
            </Field>
            <Field label="Start date" htmlFor="b-start" required>
              <input
                id="b-start"
                type="date"
                required
                value={budgetForm.startDate}
                onChange={(e) => setBudgetForm({ ...budgetForm, startDate: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label="End date" htmlFor="b-end" required>
              <input
                id="b-end"
                type="date"
                required
                value={budgetForm.endDate}
                onChange={(e) => setBudgetForm({ ...budgetForm, endDate: e.target.value })}
                className={inputClass}
              />
            </Field>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setBudgetModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving...' : 'Create budget'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Invoice Modal */}
      <Modal open={invModal} onClose={() => setInvModal(false)} title="Create invoice or quotation" maxWidth="max-w-2xl">
        <form onSubmit={saveInvoice} className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Document type" htmlFor="inv-type">
              <select
                id="inv-type"
                value={invForm.docType}
                onChange={(e) => setInvForm({ ...invForm, docType: e.target.value as 'invoice' | 'quotation' })}
                className={inputClass}
              >
                <option value="invoice">Invoice</option>
                <option value="quotation">Quotation</option>
              </select>
            </Field>
            <Field label="Number" htmlFor="inv-num" required>
              <input
                id="inv-num"
                required
                maxLength={40}
                value={invForm.invoiceNumber}
                onChange={(e) => setInvForm({ ...invForm, invoiceNumber: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </Field>
            <Field label="Tax rate (%)" htmlFor="inv-tax">
              <input
                id="inv-tax"
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={invForm.taxRate}
                onChange={(e) => setInvForm({ ...invForm, taxRate: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </Field>
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Customer" htmlFor="inv-cust" required>
              <input
                id="inv-cust"
                required
                maxLength={140}
                list="customer-datalist"
                value={invForm.customerName}
                onChange={(e) => {
                  const match = data.customers.find((c) => c.name === e.target.value);
                  setInvForm({ ...invForm, customerName: e.target.value, customerId: match?.id || '' });
                }}
                className={inputClass}
              />
              <datalist id="customer-datalist">
                {data.customers.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
            </Field>
            <Field label="Issue date" htmlFor="inv-issue" required>
              <input
                id="inv-issue"
                type="date"
                required
                value={invForm.issueDate}
                onChange={(e) => setInvForm({ ...invForm, issueDate: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label="Due date" htmlFor="inv-due" required>
              <input
                id="inv-due"
                type="date"
                required
                value={invForm.dueDate}
                onChange={(e) => setInvForm({ ...invForm, dueDate: e.target.value })}
                className={inputClass}
              />
            </Field>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-700">Line items</span>
              <button
                type="button"
                onClick={() =>
                  setInvForm({ ...invForm, items: [...invForm.items, { name: '', quantity: 1, unitPrice: 0, total: 0 }] })
                }
                className="text-xs font-medium text-amber-700 hover:text-amber-800 cursor-pointer"
              >
                + Add item
              </button>
            </div>
            {invForm.items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  placeholder="Description"
                  required
                  value={item.name}
                  onChange={(e) => {
                    const next = [...invForm.items];
                    next[idx] = { ...item, name: e.target.value };
                    setInvForm({ ...invForm, items: next });
                  }}
                  className={`${inputClass} col-span-6`}
                />
                <input
                  type="number"
                  min="1"
                  aria-label="Quantity"
                  value={item.quantity}
                  onChange={(e) => {
                    const next = [...invForm.items];
                    const quantity = Number(e.target.value) || 0;
                    next[idx] = { ...item, quantity, total: round2(quantity * item.unitPrice) };
                    setInvForm({ ...invForm, items: next });
                  }}
                  className={`${inputClass} col-span-2 font-mono`}
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  aria-label="Unit price"
                  value={item.unitPrice}
                  onChange={(e) => {
                    const next = [...invForm.items];
                    const unitPrice = Number(e.target.value) || 0;
                    next[idx] = { ...item, unitPrice, total: round2(item.quantity * unitPrice) };
                    setInvForm({ ...invForm, items: next });
                  }}
                  className={`${inputClass} col-span-3 font-mono`}
                />
                <button
                  type="button"
                  aria-label="Remove item"
                  onClick={() => setInvForm({ ...invForm, items: invForm.items.filter((_, i) => i !== idx) })}
                  className="col-span-1 text-xs text-zinc-400 hover:text-red-700 cursor-pointer"
                >
                  ×
                </button>
              </div>
            ))}
            <div className="pt-2 border-t border-[#E6E3DC] flex justify-end gap-6 text-xs font-mono tabular-nums">
              <span>Subtotal: {formatCurrencyExact(invTotals.subtotal, currency)}</span>
              <span>Tax: {formatCurrencyExact(invTotals.taxAmount, currency)}</span>
              <span className="font-semibold text-[#141416]">Total: {formatCurrencyExact(invTotals.total, currency)}</span>
            </div>
          </div>
          <Field label="Notes" htmlFor="inv-notes">
            <textarea
              id="inv-notes"
              rows={2}
              maxLength={500}
              value={invForm.notes}
              onChange={(e) => setInvForm({ ...invForm, notes: e.target.value })}
              className={textareaClass}
            />
          </Field>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setInvModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving...' : 'Create document'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Record Payment Modal */}
      <Modal
        open={Boolean(payModalInv)}
        onClose={() => setPayModalInv(null)}
        title={`Record payment — ${payModalInv?.invoiceNumber || ''}`}
      >
        <form onSubmit={recordPayment} className="space-y-4">
          <p className="text-xs text-zinc-600 leading-relaxed">
            Recording a payment atomically updates the invoice balance and posts a corresponding cleared income transaction to your financial ledger in a single batch commit.
          </p>
          <Field label={`Amount received (${currency})`} htmlFor="pay-amt" required>
            <input
              id="pay-amt"
              type="number"
              required
              min="0.01"
              step="0.01"
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </Field>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPayModalInv(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Posting...' : 'Post payment'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Account Modal */}
      <Modal open={accountModal} onClose={() => setAccountModal(false)} title="Add ledger account">
        <form onSubmit={saveAccount} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Account code" htmlFor="acc-code" required>
              <input
                id="acc-code"
                required
                maxLength={16}
                placeholder="e.g., 5300"
                value={accountForm.code}
                onChange={(e) => setAccountForm({ ...accountForm, code: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </Field>
            <Field label="Type" htmlFor="acc-type" required>
              <select
                id="acc-type"
                value={accountForm.type}
                onChange={(e) => setAccountForm({ ...accountForm, type: e.target.value as LedgerAccount['type'] })}
                className={inputClass}
              >
                <option value="asset">Asset</option>
                <option value="liability">Liability</option>
                <option value="equity">Equity</option>
                <option value="revenue">Revenue</option>
                <option value="expense">Expense</option>
              </select>
            </Field>
          </div>
          <Field label="Account name" htmlFor="acc-name" required>
            <input
              id="acc-name"
              required
              maxLength={100}
              placeholder="e.g., Software Subscriptions"
              value={accountForm.name}
              onChange={(e) => setAccountForm({ ...accountForm, name: e.target.value })}
              className={inputClass}
            />
          </Field>
          <Field label="Description" htmlFor="acc-desc">
            <input
              id="acc-desc"
              maxLength={200}
              value={accountForm.description}
              onChange={(e) => setAccountForm({ ...accountForm, description: e.target.value })}
              className={inputClass}
            />
          </Field>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAccountModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving...' : 'Save account'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* New Journal Entry Modal */}
      <Modal
        open={journalModal}
        onClose={() => setJournalModal(false)}
        title="New double-entry journal entry"
        maxWidth="max-w-3xl"
      >
        <form onSubmit={saveJournalEntry} className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Entry number" htmlFor="je-num" required>
              <input
                id="je-num"
                required
                maxLength={40}
                value={journalForm.entryNumber}
                onChange={(e) => setJournalForm({ ...journalForm, entryNumber: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </Field>
            <Field label="Date" htmlFor="je-date" required>
              <input
                id="je-date"
                type="date"
                required
                value={journalForm.date}
                onChange={(e) => setJournalForm({ ...journalForm, date: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field label="Reference" htmlFor="je-ref">
              <input
                id="je-ref"
                maxLength={80}
                placeholder="Doc or invoice #"
                value={journalForm.reference}
                onChange={(e) => setJournalForm({ ...journalForm, reference: e.target.value })}
                className={inputClass}
              />
            </Field>
          </div>
          <Field label="Description" htmlFor="je-desc" required>
            <input
              id="je-desc"
              required
              maxLength={300}
              placeholder="e.g., Record monthly depreciation or owner contribution"
              value={journalForm.description}
              onChange={(e) => setJournalForm({ ...journalForm, description: e.target.value })}
              className={inputClass}
            />
          </Field>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-700">Journal lines (debits must equal credits)</span>
              <button
                type="button"
                onClick={() =>
                  setJournalForm({
                    ...journalForm,
                    lines: [...journalForm.lines, { accountId: sortedAccounts[0]?.id || '', debit: '', credit: '', memo: '' }],
                  })
                }
                className="text-xs font-medium text-amber-700 hover:text-amber-800 cursor-pointer"
              >
                + Add line
              </button>
            </div>
            {journalForm.lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  aria-label={`Line ${idx + 1} account`}
                  value={line.accountId}
                  onChange={(e) => {
                    const next = [...journalForm.lines];
                    next[idx] = { ...line, accountId: e.target.value };
                    setJournalForm({ ...journalForm, lines: next });
                  }}
                  className={`${inputClass} col-span-4`}
                >
                  <option value="">Select account...</option>
                  {sortedAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Debit"
                  aria-label={`Line ${idx + 1} debit`}
                  value={line.debit}
                  onChange={(e) => {
                    const next = [...journalForm.lines];
                    next[idx] = { ...line, debit: e.target.value, credit: e.target.value ? '' : line.credit };
                    setJournalForm({ ...journalForm, lines: next });
                  }}
                  className={`${inputClass} col-span-2 font-mono`}
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Credit"
                  aria-label={`Line ${idx + 1} credit`}
                  value={line.credit}
                  onChange={(e) => {
                    const next = [...journalForm.lines];
                    next[idx] = { ...line, credit: e.target.value, debit: e.target.value ? '' : line.debit };
                    setJournalForm({ ...journalForm, lines: next });
                  }}
                  className={`${inputClass} col-span-2 font-mono`}
                />
                <input
                  placeholder="Memo (optional)"
                  aria-label={`Line ${idx + 1} memo`}
                  maxLength={120}
                  value={line.memo}
                  onChange={(e) => {
                    const next = [...journalForm.lines];
                    next[idx] = { ...line, memo: e.target.value };
                    setJournalForm({ ...journalForm, lines: next });
                  }}
                  className={`${inputClass} col-span-3`}
                />
                <button
                  type="button"
                  aria-label="Remove line"
                  disabled={journalForm.lines.length <= 2}
                  onClick={() =>
                    setJournalForm({
                      ...journalForm,
                      lines: journalForm.lines.filter((_, i) => i !== idx),
                    })
                  }
                  className="col-span-1 text-xs text-zinc-400 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                >
                  ×
                </button>
              </div>
            ))}
            <div className="pt-2 border-t border-[#E6E3DC] flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
              <span className={draftBalanceCheck.valid ? 'text-emerald-700' : 'text-amber-700'}>
                {draftBalanceCheck.valid ? 'Entry balanced' : draftBalanceCheck.error}
              </span>
              <div className="flex gap-5">
                <span>Dr: {formatCurrencyExact(draftBalanceCheck.totalDebit, currency)}</span>
                <span>Cr: {formatCurrencyExact(draftBalanceCheck.totalCredit, currency)}</span>
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
            <input
              type="checkbox"
              checked={journalForm.postImmediately}
              onChange={(e) => setJournalForm({ ...journalForm, postImmediately: e.target.checked })}
            />
            Post immediately (posted entries are immutable and corrected only via reversal)
          </label>

          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setJournalModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !draftBalanceCheck.valid}>
              {busy ? 'Saving...' : journalForm.postImmediately ? 'Post journal entry' : 'Save draft'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
