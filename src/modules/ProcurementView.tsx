import React, { useMemo, useState } from 'react';
import { PackageCheck, Plus } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  createOrgRecord,
  deleteOrgRecord,
  receivePurchaseOrderAtomic,
  updateOrgRecord,
} from '../lib/db';
import { getFriendlyError } from '../lib/firebase';
import { computeProcurementSummary, formatCurrencyExact, round2 } from '../lib/calculations';
import { isOrgAdmin } from '../lib/permissions';
import type { LineItem, PurchaseOrder, Supplier } from '../lib/types';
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

export function ProcurementView() {
  const { organization, member, data, canWrite, refreshWorkspace } = useWorkspace();
  const { notify } = useToast();
  const orgId = organization!.id;
  const currency = organization!.currency || 'USD';
  const writable = canWrite('procurement');
  const admin = isOrgAdmin(member);

  const [tab, setTab] = useState<'orders' | 'suppliers'>('orders');
  const [busy, setBusy] = useState(false);

  const [supModal, setSupModal] = useState(false);
  const [supForm, setSupForm] = useState({
    name: '',
    contactName: '',
    email: '',
    phone: '',
    address: '',
    category: '',
    rating: '4',
    paymentTerms: 'Net 30',
    status: 'active' as Supplier['status'],
  });

  const [poModal, setPoModal] = useState(false);
  const [poForm, setPoForm] = useState({
    poNumber: `PO-${Date.now().toString().slice(-6)}`,
    supplierId: '',
    supplierName: '',
    orderDate: new Date().toISOString().slice(0, 10),
    expectedDate: '',
    notes: '',
    items: [{ productId: '', name: '', quantity: 1, unitPrice: 0, total: 0 }] as LineItem[],
  });

  const summary = useMemo(
    () => computeProcurementSummary(data.suppliers, data.purchaseOrders),
    [data.suppliers, data.purchaseOrders],
  );

  const poTotal = round2(poForm.items.reduce((s, i) => s + i.quantity * i.unitPrice, 0));

  const saveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await createOrgRecord(
        orgId,
        'suppliers',
        {
          ...supForm,
          rating: Math.max(0, Math.min(5, Number(supForm.rating) || 0)),
        },
        { idPrefix: 'sup', module: 'procurement', auditSummary: `Added supplier "${supForm.name}"` },
      );
      setSupModal(false);
      setSupForm({ name: '', contactName: '', email: '', phone: '', address: '', category: '', rating: '4', paymentTerms: 'Net 30', status: 'active' });
      notify('Supplier registered.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const savePo = async (e: React.FormEvent) => {
    e.preventDefault();
    const items = poForm.items
      .filter((i) => i.name.trim() && i.quantity > 0)
      .map((i) => ({
        productId: i.productId || undefined,
        name: i.name.trim(),
        quantity: Number(i.quantity),
        unitPrice: round2(Number(i.unitPrice)),
        total: round2(Number(i.quantity) * Number(i.unitPrice)),
      }));
    if (items.length === 0) {
      notify('Add at least one line item.', 'error');
      return;
    }
    setBusy(true);
    try {
      await createOrgRecord(
        orgId,
        'purchaseOrders',
        {
          poNumber: poForm.poNumber.trim(),
          supplierId: poForm.supplierId || undefined,
          supplierName: poForm.supplierName.trim(),
          orderDate: poForm.orderDate,
          expectedDate: poForm.expectedDate || undefined,
          items,
          total: round2(items.reduce((s, i) => s + i.total, 0)),
          status: 'ordered',
          paymentStatus: 'unpaid',
          amountPaid: 0,
          notes: poForm.notes.trim(),
        },
        { idPrefix: 'po', module: 'procurement', auditSummary: `Created purchase order ${poForm.poNumber}` },
      );
      setPoModal(false);
      notify('Purchase order issued.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const receivePo = async (po: PurchaseOrder) => {
    setBusy(true);
    try {
      await receivePurchaseOrderAtomic({ orgId, po, products: data.products, logExpense: true });
      notify(`Received ${po.poNumber}. Stock updated and expense posted.`);
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const markPoPaid = async (po: PurchaseOrder) => {
    try {
      await updateOrgRecord(
        orgId,
        'purchaseOrders',
        po.id,
        { paymentStatus: 'paid', amountPaid: po.total },
        { module: 'procurement', auditSummary: `Marked PO ${po.poNumber} paid` },
      );
      notify('Supplier payment recorded.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    }
  };

  return (
    <div>
      <PageHeader
        title="Procurement & Suppliers"
        subtitle="Supplier registry, purchase orders, stock receiving, and vendor payments"
        actions={
          writable ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (tab === 'suppliers') setSupModal(true);
                else {
                  setPoForm((f) => ({ ...f, poNumber: `PO-${Date.now().toString().slice(-6)}` }));
                  setPoModal(true);
                }
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              {tab === 'suppliers' ? 'Add supplier' : 'New purchase order'}
            </Button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatMetric label="Active Suppliers" value={String(summary.activeSuppliers)} meta={`Avg rating: ${summary.avgSupplierRating}/5`} />
        <StatMetric label="Total Procurement Spend" value={formatCurrencyExact(summary.totalSpend, currency)} />
        <StatMetric label="Unpaid Supplier Balance" value={formatCurrencyExact(summary.unpaidBalance, currency)} tone={summary.unpaidBalance > 0 ? 'warning' : 'neutral'} />
        <StatMetric label="Open Purchase Orders" value={String(summary.openOrdersCount)} meta={`${summary.receivedCount} received`} />
      </div>

      <div className="mb-5">
        <TabBar
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'orders', label: 'Purchase Orders', count: data.purchaseOrders.length },
            { id: 'suppliers', label: 'Suppliers', count: data.suppliers.length },
          ]}
        />
      </div>

      {tab === 'orders' ? (
        data.purchaseOrders.length === 0 ? (
          <EmptyState
            title="No purchase orders yet"
            description="Issue purchase orders to suppliers. Receiving an order automatically increments product stock and records an expense transaction."
            actionLabel={writable ? 'Create first PO' : undefined}
            onAction={writable ? () => setPoModal(true) : undefined}
          />
        ) : (
          <TableShell>
            <table className="w-full text-sm">
              <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
                <tr>
                  <th className="text-left px-4 py-2.5">PO #</th>
                  <th className="text-left px-4 py-2.5">Supplier</th>
                  <th className="text-left px-4 py-2.5">Order Date</th>
                  <th className="text-left px-4 py-2.5">Status</th>
                  <th className="text-left px-4 py-2.5">Payment</th>
                  <th className="text-right px-4 py-2.5">Total</th>
                  {writable && <th className="text-right px-4 py-2.5">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EEE9]">
                {data.purchaseOrders.map((po) => (
                  <tr key={po.id} className="hover:bg-[#FAF9F7]">
                    <td className="px-4 py-2.5 font-mono text-xs text-[#141416] font-medium">{po.poNumber}</td>
                    <td className="px-4 py-2.5 text-zinc-800">{po.supplierName}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-zinc-600">{po.orderDate}</td>
                    <td className="px-4 py-2.5"><StatusText status={po.status} /></td>
                    <td className="px-4 py-2.5"><StatusText status={po.paymentStatus} /></td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#141416] font-medium">
                      {formatCurrencyExact(po.total, currency)}
                    </td>
                    {writable && (
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {(po.status === 'draft' || po.status === 'ordered') && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void receivePo(po)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline px-2 py-1 cursor-pointer"
                          >
                            <PackageCheck className="w-3 h-3" />
                            Receive
                          </button>
                        )}
                        {po.paymentStatus !== 'paid' && (
                          <button
                            type="button"
                            onClick={() => void markPoPaid(po)}
                            className="text-xs font-medium text-amber-700 hover:underline px-2 py-1 cursor-pointer"
                          >
                            Mark paid
                          </button>
                        )}
                        {admin && (
                          <ConfirmButton
                            label="Delete"
                            onConfirm={async () => {
                              await deleteOrgRecord(orgId, 'purchaseOrders', po.id, { module: 'procurement', auditSummary: `Deleted PO ${po.poNumber}` });
                              notify('PO deleted.');
                              await refreshWorkspace();
                            }}
                          />
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableShell>
        )
      ) : data.suppliers.length === 0 ? (
        <EmptyState
          title="No suppliers registered"
          description="Register vendors with contact details, payment terms, and performance ratings."
          actionLabel={writable ? 'Add first supplier' : undefined}
          onAction={writable ? () => setSupModal(true) : undefined}
        />
      ) : (
        <TableShell>
          <table className="w-full text-sm">
            <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
              <tr>
                <th className="text-left px-4 py-2.5">Supplier</th>
                <th className="text-left px-4 py-2.5">Category</th>
                <th className="text-left px-4 py-2.5">Contact</th>
                <th className="text-left px-4 py-2.5">Terms</th>
                <th className="text-right px-4 py-2.5">Rating</th>
                <th className="text-left px-4 py-2.5">Status</th>
                {admin && <th className="text-right px-4 py-2.5">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EEE9]">
              {data.suppliers.map((s) => (
                <tr key={s.id} className="hover:bg-[#FAF9F7]">
                  <td className="px-4 py-2.5 font-medium text-[#141416]">{s.name}</td>
                  <td className="px-4 py-2.5 text-zinc-600">{s.category || '—'}</td>
                  <td className="px-4 py-2.5 text-xs text-zinc-600">
                    <div>{s.contactName || '—'}</div>
                    {s.email && <div>{s.email}</div>}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-zinc-600">{s.paymentTerms || '—'}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#141416]">{s.rating}/5</td>
                  <td className="px-4 py-2.5"><StatusText status={s.status} /></td>
                  {admin && (
                    <td className="px-4 py-2.5 text-right">
                      <ConfirmButton
                        label="Delete"
                        onConfirm={async () => {
                          await deleteOrgRecord(orgId, 'suppliers', s.id, { module: 'procurement', auditSummary: `Deleted supplier ${s.name}` });
                          notify('Supplier deleted.');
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

      {/* Supplier Modal */}
      <Modal open={supModal} onClose={() => setSupModal(false)} title="Register supplier">
        <form onSubmit={saveSupplier} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Supplier name" htmlFor="sup-name" required><input id="sup-name" required maxLength={140} value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} className={inputClass} /></Field>
            <Field label="Category" htmlFor="sup-cat"><input id="sup-cat" maxLength={80} value={supForm.category} onChange={(e) => setSupForm({ ...supForm, category: e.target.value })} className={inputClass} /></Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Contact name" htmlFor="sup-cn"><input id="sup-cn" maxLength={120} value={supForm.contactName} onChange={(e) => setSupForm({ ...supForm, contactName: e.target.value })} className={inputClass} /></Field>
            <Field label="Email" htmlFor="sup-em"><input id="sup-em" type="email" maxLength={200} value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} className={inputClass} /></Field>
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Phone" htmlFor="sup-ph"><input id="sup-ph" maxLength={40} value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} className={inputClass} /></Field>
            <Field label="Payment terms" htmlFor="sup-tm"><input id="sup-tm" maxLength={60} value={supForm.paymentTerms} onChange={(e) => setSupForm({ ...supForm, paymentTerms: e.target.value })} className={inputClass} /></Field>
            <Field label="Rating (0–5)" htmlFor="sup-rt"><input id="sup-rt" type="number" min="0" max="5" step="0.1" value={supForm.rating} onChange={(e) => setSupForm({ ...supForm, rating: e.target.value })} className={`${inputClass} font-mono`} /></Field>
          </div>
          <div className="pt-2 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setSupModal(false)}>Cancel</Button><Button type="submit" disabled={busy}>Save supplier</Button></div>
        </form>
      </Modal>

      {/* PO Modal */}
      <Modal open={poModal} onClose={() => setPoModal(false)} title="Create purchase order" maxWidth="max-w-2xl">
        <form onSubmit={savePo} className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="PO #" htmlFor="po-num" required><input id="po-num" required maxLength={40} value={poForm.poNumber} onChange={(e) => setPoForm({ ...poForm, poNumber: e.target.value })} className={`${inputClass} font-mono`} /></Field>
            <Field label="Order date" htmlFor="po-dt" required><input id="po-dt" type="date" required value={poForm.orderDate} onChange={(e) => setPoForm({ ...poForm, orderDate: e.target.value })} className={inputClass} /></Field>
            <Field label="Expected delivery" htmlFor="po-exp"><input id="po-exp" type="date" value={poForm.expectedDate} onChange={(e) => setPoForm({ ...poForm, expectedDate: e.target.value })} className={inputClass} /></Field>
          </div>
          <Field label="Supplier" htmlFor="po-sup" required>
            <input
              id="po-sup"
              required
              maxLength={140}
              list="po-sup-list"
              value={poForm.supplierName}
              onChange={(e) => {
                const match = data.suppliers.find((s) => s.name === e.target.value);
                setPoForm({ ...poForm, supplierName: e.target.value, supplierId: match?.id || '' });
              }}
              className={inputClass}
            />
            <datalist id="po-sup-list">{data.suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist>
          </Field>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-700">Order items</span>
              <button
                type="button"
                onClick={() => setPoForm({ ...poForm, items: [...poForm.items, { productId: '', name: '', quantity: 1, unitPrice: 0, total: 0 }] })}
                className="text-xs font-medium text-amber-700 hover:text-amber-800 cursor-pointer"
              >
                + Add item
              </button>
            </div>
            {poForm.items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  aria-label="Link inventory product"
                  value={item.productId || ''}
                  onChange={(e) => {
                    const p = data.products.find((x) => x.id === e.target.value);
                    const next = [...poForm.items];
                    next[idx] = p
                      ? { productId: p.id, name: p.name, quantity: item.quantity || 1, unitPrice: p.costPrice, total: round2((item.quantity || 1) * p.costPrice) }
                      : { ...item, productId: '' };
                    setPoForm({ ...poForm, items: next });
                  }}
                  className={`${inputClass} col-span-4`}
                >
                  <option value="">Custom item</option>
                  {data.products.filter((p) => p.type === 'product').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <input required placeholder="Description" value={item.name} onChange={(e) => { const next = [...poForm.items]; next[idx] = { ...item, name: e.target.value }; setPoForm({ ...poForm, items: next }); }} className={`${inputClass} col-span-3`} />
                <input type="number" min="1" aria-label="Quantity" value={item.quantity} onChange={(e) => { const q = Number(e.target.value) || 0; const next = [...poForm.items]; next[idx] = { ...item, quantity: q, total: round2(q * item.unitPrice) }; setPoForm({ ...poForm, items: next }); }} className={`${inputClass} col-span-2 font-mono`} />
                <input type="number" min="0" step="0.01" aria-label="Unit cost" value={item.unitPrice} onChange={(e) => { const up = Number(e.target.value) || 0; const next = [...poForm.items]; next[idx] = { ...item, unitPrice: up, total: round2(item.quantity * up) }; setPoForm({ ...poForm, items: next }); }} className={`${inputClass} col-span-2 font-mono`} />
                <button type="button" onClick={() => setPoForm({ ...poForm, items: poForm.items.filter((_, i) => i !== idx) })} className="col-span-1 text-zinc-400 hover:text-red-700 cursor-pointer" aria-label="Remove item">×</button>
              </div>
            ))}
            <div className="pt-2 border-t border-[#E6E3DC] flex justify-end text-xs font-mono font-semibold text-[#141416]">
              Total: {formatCurrencyExact(poTotal, currency)}
            </div>
          </div>
          <Field label="Notes" htmlFor="po-notes"><textarea id="po-notes" rows={2} maxLength={500} value={poForm.notes} onChange={(e) => setPoForm({ ...poForm, notes: e.target.value })} className={textareaClass} /></Field>
          <div className="pt-2 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setPoModal(false)}>Cancel</Button><Button type="submit" disabled={busy}>Issue PO</Button></div>
        </form>
      </Modal>
    </div>
  );
}
