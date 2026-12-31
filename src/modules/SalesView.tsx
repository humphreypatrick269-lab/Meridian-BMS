import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { createOrgRecord, deleteOrgRecord, recordSaleOrderAtomic, updateOrgRecord } from '../lib/db';
import { getFriendlyError } from '../lib/firebase';
import { computeLineTotals, computeSalesSummary, formatCurrencyExact, round2 } from '../lib/calculations';
import { isOrgAdmin, isOrgManagerOrAdmin } from '../lib/permissions';
import type { Lead, LineItem, SaleOrder } from '../lib/types';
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

const STAGES: Lead['stage'][] = ['new', 'qualified', 'proposal', 'negotiation', 'won', 'lost'];

export function SalesView() {
  const { organization, member, data, canWrite, refreshWorkspace } = useWorkspace();
  const { notify } = useToast();
  const orgId = organization!.id;
  const currency = organization!.currency || 'USD';
  const writable = canWrite('sales');
  const admin = isOrgAdmin(member);
  const managerOrAdmin = isOrgManagerOrAdmin(member);

  const [tab, setTab] = useState<'orders' | 'pipeline'>('orders');
  const [saleModal, setSaleModal] = useState(false);
  const [saleForm, setSaleForm] = useState({
    orderNumber: `SO-${Date.now().toString().slice(-6)}`,
    customerId: '',
    customerName: '',
    date: new Date().toISOString().slice(0, 10),
    taxRate: String(organization?.taxRate ?? 0),
    status: 'completed' as SaleOrder['status'],
    createInvoice: true,
    createTransaction: true,
    items: [{ productId: '', name: '', quantity: 1, unitPrice: 0, total: 0 }] as LineItem[],
  });

  const [leadModal, setLeadModal] = useState(false);
  const [leadForm, setLeadForm] = useState({
    title: '',
    customerName: '',
    company: '',
    email: '',
    estimatedValue: '',
    stage: 'new' as Lead['stage'],
    probability: '25',
    expectedCloseDate: '',
    assignedTo: '',
    notes: '',
  });
  const [busy, setBusy] = useState(false);

  const summary = useMemo(
    () => computeSalesSummary(data.sales, data.leads, data.customers),
    [data.sales, data.leads, data.customers],
  );

  const saleTotals = computeLineTotals(saleForm.items, Number(saleForm.taxRate) || 0);

  const saveSale = async (e: React.FormEvent) => {
    e.preventDefault();
    const validItems = saleForm.items
      .filter((i) => i.name.trim() && i.quantity > 0)
      .map((i) => ({
        productId: i.productId || undefined,
        name: i.name.trim(),
        quantity: Number(i.quantity),
        unitPrice: round2(Number(i.unitPrice)),
        total: round2(Number(i.quantity) * Number(i.unitPrice)),
      }));
    if (validItems.length === 0) {
      notify('Add at least one item to the sales order.', 'error');
      return;
    }
    setBusy(true);
    try {
      await recordSaleOrderAtomic({
        orgId,
        orderNumber: saleForm.orderNumber.trim(),
        customerId: saleForm.customerId || undefined,
        customerName: saleForm.customerName.trim(),
        date: saleForm.date,
        items: validItems,
        subtotal: saleTotals.subtotal,
        taxAmount: saleTotals.taxAmount,
        total: saleTotals.total,
        status: saleForm.status,
        products: data.products,
        createInvoice: saleForm.createInvoice,
        createTransaction: saleForm.createTransaction,
      });
      setSaleModal(false);
      notify('Sales order recorded and linked stock updated.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await createOrgRecord(
        orgId,
        'leads',
        {
          title: leadForm.title.trim(),
          customerName: leadForm.customerName.trim(),
          company: leadForm.company.trim(),
          email: leadForm.email.trim(),
          estimatedValue: round2(Number(leadForm.estimatedValue) || 0),
          stage: leadForm.stage,
          probability: Math.max(0, Math.min(100, Number(leadForm.probability) || 0)),
          expectedCloseDate: leadForm.expectedCloseDate || undefined,
          assignedTo: leadForm.assignedTo.trim(),
          notes: leadForm.notes.trim(),
        },
        { idPrefix: 'ld', module: 'sales', auditSummary: `Added lead "${leadForm.title}"` },
      );
      setLeadModal(false);
      notify('Lead added to pipeline.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateLeadStage = async (lead: Lead, stage: Lead['stage']) => {
    const probability = stage === 'won' ? 100 : stage === 'lost' ? 0 : lead.probability;
    try {
      await updateOrgRecord(
        orgId,
        'leads',
        lead.id,
        { stage, probability },
        { module: 'sales', auditSummary: `Moved lead "${lead.title}" to ${stage}` },
      );
      notify(`Lead moved to ${stage}.`);
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    }
  };

  return (
    <div>
      <PageHeader
        title="Sales & Pipeline"
        subtitle="Sales orders with automatic inventory deduction and opportunity pipeline tracking"
        actions={
          writable ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (tab === 'pipeline') setLeadModal(true);
                else {
                  setSaleForm((f) => ({ ...f, orderNumber: `SO-${Date.now().toString().slice(-6)}` }));
                  setSaleModal(true);
                }
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              {tab === 'pipeline' ? 'New lead' : 'New sales order'}
            </Button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatMetric label="Completed Sales" value={formatCurrencyExact(summary.totalSalesRevenue, currency)} meta={`${summary.totalSalesOrders} orders`} />
        <StatMetric label="Average Order Value" value={formatCurrencyExact(summary.avgOrderValue, currency)} />
        <StatMetric label="Open Pipeline" value={formatCurrencyExact(summary.pipelineValue, currency)} meta={`Weighted: ${formatCurrencyExact(summary.weightedPipeline, currency)}`} />
        <StatMetric label="Lead Win Rate" value={`${summary.winRatePct}%`} meta={`${summary.openLeadsCount} open opportunities`} />
      </div>

      <div className="mb-5">
        <TabBar
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'orders', label: 'Sales Orders', count: data.sales.length },
            { id: 'pipeline', label: 'Lead Pipeline', count: data.leads.length },
          ]}
        />
      </div>

      {tab === 'orders' ? (
        data.sales.length === 0 ? (
          <EmptyState
            title="No sales orders yet"
            description="Recording a completed sales order automatically deducts inventory quantities, logs stock movements, and optionally creates an invoice and income ledger entry."
            actionLabel={writable ? 'Record first sale' : undefined}
            onAction={writable ? () => setSaleModal(true) : undefined}
          />
        ) : (
          <TableShell>
            <table className="w-full text-sm">
              <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
                <tr>
                  <th className="text-left px-4 py-2.5">Order #</th>
                  <th className="text-left px-4 py-2.5">Date</th>
                  <th className="text-left px-4 py-2.5">Customer</th>
                  <th className="text-right px-4 py-2.5">Items</th>
                  <th className="text-left px-4 py-2.5">Status</th>
                  <th className="text-right px-4 py-2.5">Total</th>
                  {admin && <th className="text-right px-4 py-2.5">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EEE9]">
                {data.sales.map((s) => (
                  <tr key={s.id} className="hover:bg-[#FAF9F7]">
                    <td className="px-4 py-2.5 font-mono text-xs text-[#141416] font-medium">{s.orderNumber}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-zinc-600">{s.date}</td>
                    <td className="px-4 py-2.5 text-zinc-800">{s.customerName}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-600">{s.items.length}</td>
                    <td className="px-4 py-2.5"><StatusText status={s.status} /></td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium text-[#141416]">
                      {formatCurrencyExact(s.total, currency)}
                    </td>
                    {admin && (
                      <td className="px-4 py-2.5 text-right">
                        <ConfirmButton
                          label="Delete"
                          onConfirm={async () => {
                            await deleteOrgRecord(orgId, 'sales', s.id, { module: 'sales', auditSummary: `Deleted sale ${s.orderNumber}` });
                            notify('Sales order deleted.');
                            await refreshWorkspace();
                          }}
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableShell>
        )
      ) : data.leads.length === 0 ? (
        <EmptyState
          title="Pipeline is empty"
          description="Track prospects from initial contact through qualification, proposal, negotiation, and close."
          actionLabel={writable ? 'Add first lead' : undefined}
          onAction={writable ? () => setLeadModal(true) : undefined}
        />
      ) : (
        <TableShell>
          <table className="w-full text-sm">
            <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
              <tr>
                <th className="text-left px-4 py-2.5">Opportunity</th>
                <th className="text-left px-4 py-2.5">Contact</th>
                <th className="text-right px-4 py-2.5">Est. Value</th>
                <th className="text-right px-4 py-2.5">Prob.</th>
                <th className="text-left px-4 py-2.5">Stage</th>
                <th className="text-left px-4 py-2.5">Close Date</th>
                {managerOrAdmin && <th className="text-right px-4 py-2.5">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EEE9]">
              {data.leads.map((l) => (
                <tr key={l.id} className="hover:bg-[#FAF9F7]">
                  <td className="px-4 py-2.5 font-medium text-[#141416]">
                    {l.title}
                    {l.company && <div className="text-xs font-normal text-zinc-500">{l.company}</div>}
                  </td>
                  <td className="px-4 py-2.5 text-zinc-700">{l.customerName}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#141416]">{formatCurrencyExact(l.estimatedValue, currency)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-600">{l.probability}%</td>
                  <td className="px-4 py-2.5">
                    {writable ? (
                      <select
                        aria-label={`Stage for ${l.title}`}
                        value={l.stage}
                        onChange={(e) => void updateLeadStage(l, e.target.value as Lead['stage'])}
                        className="h-7 px-2 text-xs bg-white border border-[#D8D4CC] rounded capitalize"
                      >
                        {STAGES.map((st) => <option key={st} value={st}>{st}</option>)}
                      </select>
                    ) : (
                      <StatusText status={l.stage} />
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-zinc-600">{l.expectedCloseDate || '—'}</td>
                  {managerOrAdmin && (
                    <td className="px-4 py-2.5 text-right">
                      <ConfirmButton
                        label="Delete"
                        onConfirm={async () => {
                          await deleteOrgRecord(orgId, 'leads', l.id, { module: 'sales', auditSummary: `Deleted lead ${l.title}` });
                          notify('Lead deleted.');
                          await refreshWorkspace();
                        }}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </TableShell>
      )}

      {/* Sale Order Modal */}
      <Modal open={saleModal} onClose={() => setSaleModal(false)} title="Record sales order" maxWidth="max-w-2xl">
        <form onSubmit={saveSale} className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Order #" htmlFor="so-num" required>
              <input id="so-num" required maxLength={40} value={saleForm.orderNumber} onChange={(e) => setSaleForm({ ...saleForm, orderNumber: e.target.value })} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Date" htmlFor="so-date" required>
              <input id="so-date" type="date" required value={saleForm.date} onChange={(e) => setSaleForm({ ...saleForm, date: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Status" htmlFor="so-status">
              <select id="so-status" value={saleForm.status} onChange={(e) => setSaleForm({ ...saleForm, status: e.target.value as SaleOrder['status'] })} className={inputClass}>
                <option value="completed">Completed</option>
                <option value="pending">Pending</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Customer" htmlFor="so-cust" required>
              <input
                id="so-cust"
                required
                maxLength={140}
                list="so-cust-list"
                value={saleForm.customerName}
                onChange={(e) => {
                  const match = data.customers.find((c) => c.name === e.target.value);
                  setSaleForm({ ...saleForm, customerName: e.target.value, customerId: match?.id || '' });
                }}
                className={inputClass}
              />
              <datalist id="so-cust-list">
                {data.customers.map((c) => <option key={c.id} value={c.name} />)}
              </datalist>
            </Field>
            <Field label="Tax rate (%)" htmlFor="so-tax">
              <input id="so-tax" type="number" min="0" max="100" step="0.01" value={saleForm.taxRate} onChange={(e) => setSaleForm({ ...saleForm, taxRate: e.target.value })} className={`${inputClass} font-mono`} />
            </Field>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-700">Order items</span>
              <button
                type="button"
                onClick={() => setSaleForm({ ...saleForm, items: [...saleForm.items, { productId: '', name: '', quantity: 1, unitPrice: 0, total: 0 }] })}
                className="text-xs font-medium text-amber-700 hover:text-amber-800 cursor-pointer"
              >
                + Add line
              </button>
            </div>
            {saleForm.items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  aria-label="Select product"
                  value={item.productId || ''}
                  onChange={(e) => {
                    const p = data.products.find((x) => x.id === e.target.value);
                    const next = [...saleForm.items];
                    next[idx] = p
                      ? { productId: p.id, name: p.name, quantity: item.quantity || 1, unitPrice: p.unitPrice, total: round2((item.quantity || 1) * p.unitPrice) }
                      : { ...item, productId: '' };
                    setSaleForm({ ...saleForm, items: next });
                  }}
                  className={`${inputClass} col-span-4`}
                >
                  <option value="">Custom item</option>
                  {data.products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.type === 'product' ? `${p.stockQty} left` : 'svc'})</option>
                  ))}
                </select>
                <input
                  required
                  placeholder="Item name"
                  value={item.name}
                  onChange={(e) => {
                    const next = [...saleForm.items];
                    next[idx] = { ...item, name: e.target.value };
                    setSaleForm({ ...saleForm, items: next });
                  }}
                  className={`${inputClass} col-span-3`}
                />
                <input
                  type="number"
                  min="1"
                  aria-label="Quantity"
                  value={item.quantity}
                  onChange={(e) => {
                    const q = Number(e.target.value) || 0;
                    const next = [...saleForm.items];
                    next[idx] = { ...item, quantity: q, total: round2(q * item.unitPrice) };
                    setSaleForm({ ...saleForm, items: next });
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
                    const up = Number(e.target.value) || 0;
                    const next = [...saleForm.items];
                    next[idx] = { ...item, unitPrice: up, total: round2(item.quantity * up) };
                    setSaleForm({ ...saleForm, items: next });
                  }}
                  className={`${inputClass} col-span-2 font-mono`}
                />
                <button
                  type="button"
                  onClick={() => setSaleForm({ ...saleForm, items: saleForm.items.filter((_, i) => i !== idx) })}
                  className="col-span-1 text-zinc-400 hover:text-red-700 cursor-pointer"
                  aria-label="Remove line"
                >
                  ×
                </button>
              </div>
            ))}
            <div className="pt-2 border-t border-[#E6E3DC] flex justify-end gap-6 text-xs font-mono tabular-nums">
              <span>Subtotal: {formatCurrencyExact(saleTotals.subtotal, currency)}</span>
              <span>Tax: {formatCurrencyExact(saleTotals.taxAmount, currency)}</span>
              <span className="font-semibold text-[#141416]">Total: {formatCurrencyExact(saleTotals.total, currency)}</span>
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-1 text-xs text-zinc-700">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={saleForm.createInvoice} onChange={(e) => setSaleForm({ ...saleForm, createInvoice: e.target.checked })} />
              Generate invoice automatically
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={saleForm.createTransaction} onChange={(e) => setSaleForm({ ...saleForm, createTransaction: e.target.checked })} />
              Post completed sale to Finance ledger
            </label>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setSaleModal(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Processing...' : 'Save sales order'}</Button>
          </div>
        </form>
      </Modal>

      {/* Lead Modal */}
      <Modal open={leadModal} onClose={() => setLeadModal(false)} title="Add sales lead">
        <form onSubmit={saveLead} className="space-y-4">
          <Field label="Opportunity title" htmlFor="ld-title" required>
            <input id="ld-title" required maxLength={160} value={leadForm.title} onChange={(e) => setLeadForm({ ...leadForm, title: e.target.value })} className={inputClass} />
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Contact name" htmlFor="ld-name" required>
              <input id="ld-name" required maxLength={140} value={leadForm.customerName} onChange={(e) => setLeadForm({ ...leadForm, customerName: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Company" htmlFor="ld-comp">
              <input id="ld-comp" maxLength={140} value={leadForm.company} onChange={(e) => setLeadForm({ ...leadForm, company: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label={`Est. value (${currency})`} htmlFor="ld-val" required>
              <input id="ld-val" type="number" required min="0" step="0.01" value={leadForm.estimatedValue} onChange={(e) => setLeadForm({ ...leadForm, estimatedValue: e.target.value })} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Probability (%)" htmlFor="ld-prob">
              <input id="ld-prob" type="number" min="0" max="100" value={leadForm.probability} onChange={(e) => setLeadForm({ ...leadForm, probability: e.target.value })} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Expected close" htmlFor="ld-date">
              <input id="ld-date" type="date" value={leadForm.expectedCloseDate} onChange={(e) => setLeadForm({ ...leadForm, expectedCloseDate: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <Field label="Notes" htmlFor="ld-notes">
            <textarea id="ld-notes" rows={2} maxLength={500} value={leadForm.notes} onChange={(e) => setLeadForm({ ...leadForm, notes: e.target.value })} className={textareaClass} />
          </Field>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setLeadModal(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Add lead'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
