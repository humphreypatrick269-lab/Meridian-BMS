import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, Download, Plus } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  adjustProductStockAtomic,
  createOrgRecord,
  deleteOrgRecord,
  triggerFileDownload,
  updateOrgRecord,
} from '../lib/db';
import { getFriendlyError } from '../lib/firebase';
import { buildCsv, computeInventorySummary, formatCurrencyExact, round2 } from '../lib/calculations';
import { isOrgAdmin } from '../lib/permissions';
import type { Product } from '../lib/types';
import {
  Button,
  ConfirmButton,
  EmptyState,
  Field,
  inputClass,
  Modal,
  PageHeader,
  StatMetric,
  TabBar,
  TableShell,
  textareaClass,
  useToast,
} from '../components/ui';

export function InventoryView() {
  const { organization, member, data, canWrite, refreshWorkspace } = useWorkspace();
  const { notify } = useToast();
  const orgId = organization!.id;
  const currency = organization!.currency || 'USD';
  const writable = canWrite('inventory');
  const admin = isOrgAdmin(member);

  const [tab, setTab] = useState<'catalog' | 'low' | 'movements'>('catalog');
  const [search, setSearch] = useState('');
  const [productModal, setProductModal] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState({
    sku: '',
    name: '',
    type: 'product' as 'product' | 'service',
    category: '',
    unitPrice: '',
    costPrice: '',
    stockQty: '0',
    reorderLevel: '5',
    unit: 'pcs',
    supplierId: '',
    description: '',
  });

  const [adjProduct, setAdjProduct] = useState<Product | null>(null);
  const [adjDelta, setAdjDelta] = useState('');
  const [adjReason, setAdjReason] = useState<'adjustment' | 'purchase' | 'return' | 'sale'>('adjustment');
  const [adjNote, setAdjNote] = useState('');
  const [busy, setBusy] = useState(false);

  const summary = useMemo(() => computeInventorySummary(data.products), [data.products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const source = tab === 'low' ? summary.lowStockProducts : data.products;
    return source.filter((p) => !q || `${p.sku} ${p.name} ${p.category}`.toLowerCase().includes(q));
  }, [data.products, summary.lowStockProducts, tab, search]);

  const openNew = () => {
    setEditing(null);
    setForm({
      sku: '',
      name: '',
      type: 'product',
      category: '',
      unitPrice: '',
      costPrice: '',
      stockQty: '0',
      reorderLevel: '5',
      unit: 'pcs',
      supplierId: '',
      description: '',
    });
    setProductModal(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setForm({
      sku: p.sku,
      name: p.name,
      type: p.type,
      category: p.category,
      unitPrice: String(p.unitPrice),
      costPrice: String(p.costPrice),
      stockQty: String(p.stockQty),
      reorderLevel: String(p.reorderLevel),
      unit: p.unit,
      supplierId: p.supplierId || '',
      description: p.description || '',
    });
    setProductModal(true);
  };

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        sku: form.sku.trim(),
        name: form.name.trim(),
        type: form.type,
        category: form.category.trim(),
        unitPrice: round2(Number(form.unitPrice) || 0),
        costPrice: round2(Number(form.costPrice) || 0),
        stockQty: Math.max(0, Number(form.stockQty) || 0),
        reorderLevel: Math.max(0, Number(form.reorderLevel) || 0),
        unit: form.unit.trim() || 'pcs',
        supplierId: form.supplierId || undefined,
        description: form.description.trim(),
      };
      if (editing) {
        await updateOrgRecord(orgId, 'products', editing.id, payload, {
          module: 'inventory',
          auditSummary: `Updated product "${payload.name}"`,
        });
        notify('Item updated.');
      } else {
        await createOrgRecord(orgId, 'products', payload, {
          idPrefix: 'prd',
          module: 'inventory',
          auditSummary: `Added ${payload.type} "${payload.name}" (${payload.sku})`,
        });
        notify('Item added to inventory.');
      }
      setProductModal(false);
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjProduct) return;
    const delta = Number(adjDelta);
    if (!Number.isFinite(delta) || delta === 0) {
      notify('Enter a non-zero quantity change (use negative to deduct).', 'error');
      return;
    }
    setBusy(true);
    try {
      await adjustProductStockAtomic({
        orgId,
        product: adjProduct,
        changeQty: delta,
        reason: adjReason,
        note: adjNote.trim() || undefined,
      });
      setAdjProduct(null);
      setAdjDelta('');
      setAdjNote('');
      notify('Stock adjusted and movement logged.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => {
    const csv = buildCsv(
      ['SKU', 'Name', 'Type', 'Category', 'Stock Qty', 'Reorder Level', 'Unit', 'Cost Price', 'Unit Price', 'Cost Valuation'],
      data.products.map((p) => [p.sku, p.name, p.type, p.category, p.stockQty, p.reorderLevel, p.unit, p.costPrice, p.unitPrice, round2(p.stockQty * p.costPrice)]),
    );
    triggerFileDownload(`inventory-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    notify('Inventory exported to CSV.');
  };

  return (
    <div>
      <PageHeader
        title="Inventory & Stock"
        subtitle="Products, services, reorder thresholds, valuation, and movement audit log"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={exportCsv}>
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </Button>
            {writable && (
              <Button variant="primary" size="sm" onClick={openNew}>
                <Plus className="w-3.5 h-3.5" />
                Add product or service
              </Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatMetric label="Total Catalog Items" value={String(summary.totalItems)} meta={`${summary.physicalProducts} products · ${summary.services} services`} />
        <StatMetric label="Units on Hand" value={summary.totalUnits.toLocaleString()} />
        <StatMetric label="Cost Valuation" value={formatCurrencyExact(summary.costValuation, currency)} meta={`Retail: ${formatCurrencyExact(summary.retailValuation, currency)}`} />
        <StatMetric
          label="Low-Stock Alerts"
          value={String(summary.lowStockProducts.length)}
          tone={summary.lowStockProducts.length > 0 ? 'warning' : 'neutral'}
          meta={summary.lowStockProducts.length > 0 ? 'At or below reorder level' : 'All stocked above threshold'}
        />
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
        <TabBar
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'catalog', label: 'Catalog', count: data.products.length },
            { id: 'low', label: 'Low Stock', count: summary.lowStockProducts.length },
            { id: 'movements', label: 'Stock Movements', count: data.stockMovements.length },
          ]}
        />
        {tab !== 'movements' && (
          <input
            type="search"
            placeholder="Search SKU, name, or category..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 px-3 text-sm bg-white border border-[#D8D4CC] rounded-md w-full sm:w-64"
          />
        )}
      </div>

      {tab === 'movements' ? (
        data.stockMovements.length === 0 ? (
          <EmptyState
            title="No stock movements logged"
            description="Stock adjustments, completed sales orders, and received purchase orders automatically create immutable entries here."
          />
        ) : (
          <TableShell>
            <table className="w-full text-sm">
              <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
                <tr>
                  <th className="text-left px-4 py-2.5">Product</th>
                  <th className="text-left px-4 py-2.5">Reason</th>
                  <th className="text-left px-4 py-2.5">Reference</th>
                  <th className="text-right px-4 py-2.5">Change</th>
                  <th className="text-right px-4 py-2.5">Previous</th>
                  <th className="text-right px-4 py-2.5">New Qty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EEE9]">
                {data.stockMovements.map((m) => (
                  <tr key={m.id} className="hover:bg-[#FAF9F7]">
                    <td className="px-4 py-2.5 text-[#141416] font-medium">
                      {m.productName}
                      {m.note && <div className="text-xs font-normal text-zinc-500">{m.note}</div>}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-zinc-700">{m.reason}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-zinc-500">{m.reference || '—'}</td>
                    <td className={`px-4 py-2.5 text-right font-mono tabular-nums font-medium ${m.changeQty >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {m.changeQty >= 0 ? `+${m.changeQty}` : m.changeQty}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-600">{m.previousQty}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#141416] font-medium">{m.newQty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableShell>
        )
      ) : filteredProducts.length === 0 ? (
        <EmptyState
          title={tab === 'low' ? 'No low-stock alerts' : 'No inventory items yet'}
          description={tab === 'low' ? 'All tracked physical products are above their reorder levels.' : 'Add your first product or service to track quantities, valuation, and sales.'}
          actionLabel={tab === 'catalog' && writable ? 'Add first item' : undefined}
          onAction={tab === 'catalog' && writable ? openNew : undefined}
        />
      ) : (
        <TableShell>
          <table className="w-full text-sm">
            <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
              <tr>
                <th className="text-left px-4 py-2.5">SKU</th>
                <th className="text-left px-4 py-2.5">Name</th>
                <th className="text-left px-4 py-2.5">Category</th>
                <th className="text-left px-4 py-2.5">Type</th>
                <th className="text-right px-4 py-2.5">On Hand</th>
                <th className="text-right px-4 py-2.5">Cost</th>
                <th className="text-right px-4 py-2.5">Price</th>
                {writable && <th className="text-right px-4 py-2.5">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EEE9]">
              {filteredProducts.map((p) => {
                const isLow = p.type === 'product' && p.stockQty <= p.reorderLevel;
                return (
                  <tr key={p.id} className="hover:bg-[#FAF9F7]">
                    <td className="px-4 py-2.5 font-mono text-xs text-zinc-600">{p.sku}</td>
                    <td className="px-4 py-2.5 text-[#141416] font-medium">{p.name}</td>
                    <td className="px-4 py-2.5 text-zinc-600">{p.category}</td>
                    <td className="px-4 py-2.5 capitalize text-zinc-600">{p.type}</td>
                    <td className={`px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${isLow ? 'text-red-700 font-semibold' : 'text-[#141416]'}`}>
                      {p.type === 'product' ? `${p.stockQty} ${p.unit}` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-600 whitespace-nowrap">
                      {formatCurrencyExact(p.costPrice, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#141416] whitespace-nowrap">
                      {formatCurrencyExact(p.unitPrice, currency)}
                    </td>
                    {writable && (
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {p.type === 'product' && (
                          <button
                            type="button"
                            onClick={() => {
                              setAdjProduct(p);
                              setAdjDelta('');
                              setAdjNote('');
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-800 px-2 py-1 cursor-pointer"
                          >
                            <ArrowLeftRight className="w-3 h-3" />
                            Adjust
                          </button>
                        )}
                        <button type="button" onClick={() => openEdit(p)} className="text-xs text-zinc-600 hover:text-[#141416] px-2 py-1 cursor-pointer">
                          Edit
                        </button>
                        {admin && (
                          <ConfirmButton
                            label="Delete"
                            onConfirm={async () => {
                              await deleteOrgRecord(orgId, 'products', p.id, { module: 'inventory', auditSummary: `Deleted product ${p.name}` });
                              notify('Item deleted.');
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
      )}

      {/* Product Modal */}
      <Modal open={productModal} onClose={() => setProductModal(false)} title={editing ? 'Edit item' : 'Add product or service'}>
        <form onSubmit={saveProduct} className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="SKU" htmlFor="p-sku" required>
              <input id="p-sku" required maxLength={40} value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Type" htmlFor="p-type">
              <select id="p-type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as 'product' | 'service' })} className={inputClass}>
                <option value="product">Physical product</option>
                <option value="service">Service</option>
              </select>
            </Field>
            <Field label="Unit" htmlFor="p-unit" required>
              <input id="p-unit" required maxLength={24} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="pcs, kg, hr" className={inputClass} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Name" htmlFor="p-name" required>
              <input id="p-name" required maxLength={140} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Category" htmlFor="p-cat" required>
              <input id="p-cat" required maxLength={80} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-4 gap-4">
            <Field label={`Cost (${currency})`} htmlFor="p-cost">
              <input id="p-cost" type="number" min="0" step="0.01" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: e.target.value })} className={`${inputClass} font-mono`} />
            </Field>
            <Field label={`Price (${currency})`} htmlFor="p-price" required>
              <input id="p-price" type="number" required min="0" step="0.01" value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: e.target.value })} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Opening stock" htmlFor="p-stock">
              <input id="p-stock" type="number" min="0" value={form.stockQty} onChange={(e) => setForm({ ...form, stockQty: e.target.value })} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Reorder level" htmlFor="p-reorder">
              <input id="p-reorder" type="number" min="0" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} className={`${inputClass} font-mono`} />
            </Field>
          </div>
          {data.suppliers.length > 0 && (
            <Field label="Preferred supplier" htmlFor="p-sup">
              <select id="p-sup" value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })} className={inputClass}>
                <option value="">None</option>
                {data.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Description" htmlFor="p-desc">
            <textarea id="p-desc" rows={2} maxLength={400} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={textareaClass} />
          </Field>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setProductModal(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save item'}</Button>
          </div>
        </form>
      </Modal>

      {/* Stock Adjustment Modal */}
      <Modal
        open={Boolean(adjProduct)}
        onClose={() => setAdjProduct(null)}
        title={`Adjust stock — ${adjProduct?.name || ''}`}
        subtitle={`Current stock: ${adjProduct?.stockQty ?? 0} ${adjProduct?.unit || ''}`}
      >
        <form onSubmit={submitAdjustment} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Quantity delta (+ to add, - to deduct)" htmlFor="adj-qty" required>
              <input id="adj-qty" type="number" required value={adjDelta} onChange={(e) => setAdjDelta(e.target.value)} placeholder="e.g., 25 or -3" className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Reason" htmlFor="adj-reason">
              <select id="adj-reason" value={adjReason} onChange={(e) => setAdjReason(e.target.value as 'adjustment' | 'purchase' | 'return' | 'sale')} className={inputClass}>
                <option value="adjustment">Stock correction</option>
                <option value="purchase">Purchase receipt</option>
                <option value="return">Customer return</option>
                <option value="sale">Manual sale deduction</option>
              </select>
            </Field>
          </div>
          <Field label="Note" htmlFor="adj-note">
            <input id="adj-note" maxLength={300} value={adjNote} onChange={(e) => setAdjNote(e.target.value)} placeholder="Optional explanation" className={inputClass} />
          </Field>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAdjProduct(null)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Applying...' : 'Apply adjustment'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
