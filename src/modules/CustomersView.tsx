import React, { useMemo, useState } from 'react';
import { MessageSquarePlus, Plus } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { createOrgRecord, deleteOrgRecord, updateOrgRecord } from '../lib/db';
import { getFriendlyError } from '../lib/firebase';
import { formatCurrencyExact } from '../lib/calculations';
import { isOrgAdmin } from '../lib/permissions';
import type { Communication, Customer } from '../lib/types';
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
  TableShell,
  textareaClass,
  useToast,
} from '../components/ui';

export function CustomersView() {
  const { organization, member, data, canWrite, refreshWorkspace } = useWorkspace();
  const { notify } = useToast();
  const orgId = organization!.id;
  const currency = organization!.currency || 'USD';
  const writable = canWrite('customers');
  const admin = isOrgAdmin(member);

  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState({
    name: '',
    company: '',
    email: '',
    phone: '',
    address: '',
    segment: '',
    status: 'active' as Customer['status'],
    notes: '',
  });

  const [activeCustomer, setActiveCustomer] = useState<Customer | null>(null);
  const [commForm, setCommForm] = useState({
    channel: 'email' as Communication['channel'],
    subject: '',
    summary: '',
    followUpDate: '',
  });
  const [busy, setBusy] = useState(false);

  const customerStats = useMemo(() => {
    const spendMap = new Map<string, { orders: number; total: number }>();
    for (const s of data.sales) {
      if (s.status !== 'completed') continue;
      const key = s.customerId || s.customerName;
      const cur = spendMap.get(key) ?? { orders: 0, total: 0 };
      spendMap.set(key, { orders: cur.orders + 1, total: cur.total + s.total });
    }
    return spendMap;
  }, [data.sales]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.customers.filter(
      (c) => !q || `${c.name} ${c.company || ''} ${c.email || ''} ${c.segment || ''}`.toLowerCase().includes(q),
    );
  }, [data.customers, search]);

  const openNew = () => {
    setEditing(null);
    setForm({ name: '', company: '', email: '', phone: '', address: '', segment: '', status: 'active', notes: '' });
    setModalOpen(true);
  };

  const openEdit = (c: Customer) => {
    setEditing(c);
    setForm({
      name: c.name,
      company: c.company || '',
      email: c.email || '',
      phone: c.phone || '',
      address: c.address || '',
      segment: c.segment || '',
      status: c.status,
      notes: c.notes || '',
    });
    setModalOpen(true);
  };

  const saveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        company: form.company.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        address: form.address.trim(),
        segment: form.segment.trim(),
        status: form.status,
        notes: form.notes.trim(),
      };
      if (editing) {
        await updateOrgRecord(orgId, 'customers', editing.id, payload, {
          module: 'customers',
          auditSummary: `Updated customer "${payload.name}"`,
        });
        notify('Customer updated.');
      } else {
        await createOrgRecord(orgId, 'customers', payload, {
          idPrefix: 'cust',
          module: 'customers',
          auditSummary: `Registered customer "${payload.name}"`,
        });
        notify('Customer added.');
      }
      setModalOpen(false);
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const logCommunication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCustomer) return;
    setBusy(true);
    try {
      await createOrgRecord(
        orgId,
        'communications',
        {
          customerId: activeCustomer.id,
          customerName: activeCustomer.name,
          channel: commForm.channel,
          subject: commForm.subject.trim(),
          summary: commForm.summary.trim(),
          followUpDate: commForm.followUpDate || undefined,
        },
        {
          idPrefix: 'comm',
          module: 'customers',
          auditSummary: `Logged ${commForm.channel} with ${activeCustomer.name}`,
          includeUpdatedAt: false,
        },
      );
      setCommForm({ channel: 'email', subject: '', summary: '', followUpDate: '' });
      notify('Communication logged.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const activeComms = useMemo(
    () => (activeCustomer ? data.communications.filter((m) => m.customerId === activeCustomer.id) : []),
    [data.communications, activeCustomer],
  );

  const repeatCount = Array.from(customerStats.values()).filter((v) => v.orders >= 2).length;
  const activeCount = data.customers.filter((c) => c.status === 'active').length;

  return (
    <div>
      <PageHeader
        title="Customers & CRM"
        subtitle="Customer profiles, purchase history, retention analytics, and communication logs"
        actions={
          writable ? (
            <Button variant="primary" size="sm" onClick={openNew}>
              <Plus className="w-3.5 h-3.5" />
              Add customer
            </Button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <StatMetric label="Total Customers" value={String(data.customers.length)} meta={`${activeCount} active`} />
        <StatMetric label="Repeat Customers" value={String(repeatCount)} meta="2+ completed orders" />
        <StatMetric label="Communication Logs" value={String(data.communications.length)} />
      </div>

      <div className="mb-4">
        <input
          type="search"
          placeholder="Search customer, company, email, or segment..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 px-3 text-sm bg-white border border-[#D8D4CC] rounded-md w-full sm:w-80"
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No customers registered yet"
          description="Register customers to link sales orders, invoices, quotations, and communication follow-ups."
          actionLabel={writable ? 'Register first customer' : undefined}
          onAction={writable ? openNew : undefined}
        />
      ) : (
        <TableShell>
          <table className="w-full text-sm">
            <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
              <tr>
                <th className="text-left px-4 py-2.5">Customer</th>
                <th className="text-left px-4 py-2.5">Contact</th>
                <th className="text-left px-4 py-2.5">Segment</th>
                <th className="text-left px-4 py-2.5">Status</th>
                <th className="text-right px-4 py-2.5">Orders</th>
                <th className="text-right px-4 py-2.5">Lifetime Spend</th>
                <th className="text-right px-4 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EEE9]">
              {filtered.map((c) => {
                const st = customerStats.get(c.id) || customerStats.get(c.name) || { orders: 0, total: 0 };
                return (
                  <tr key={c.id} className="hover:bg-[#FAF9F7]">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#141416]">{c.name}</div>
                      {c.company && <div className="text-xs text-zinc-500">{c.company}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-zinc-600">
                      <div>{c.email || '—'}</div>
                      {c.phone && <div className="font-mono">{c.phone}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-zinc-600">{c.segment || '—'}</td>
                    <td className="px-4 py-2.5"><StatusText status={c.status} /></td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-700">{st.orders}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#141416] font-medium">
                      {formatCurrencyExact(st.total, currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setActiveCustomer(c)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-800 px-2 py-1 cursor-pointer"
                      >
                        <MessageSquarePlus className="w-3 h-3" />
                        Log
                      </button>
                      {writable && (
                        <button type="button" onClick={() => openEdit(c)} className="text-xs text-zinc-600 hover:text-[#141416] px-2 py-1 cursor-pointer">
                          Edit
                        </button>
                      )}
                      {admin && (
                        <ConfirmButton
                          label="Delete"
                          onConfirm={async () => {
                            await deleteOrgRecord(orgId, 'customers', c.id, { module: 'customers', auditSummary: `Deleted customer ${c.name}` });
                            notify('Customer deleted.');
                            await refreshWorkspace();
                          }}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableShell>
      )}

      {/* Customer Form Modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit customer' : 'Add customer'}>
        <form onSubmit={saveCustomer} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Full name" htmlFor="c-name" required>
              <input id="c-name" required maxLength={140} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Company" htmlFor="c-comp">
              <input id="c-comp" maxLength={140} value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Email" htmlFor="c-email">
              <input id="c-email" type="email" maxLength={200} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Phone" htmlFor="c-phone">
              <input id="c-phone" maxLength={40} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Segment" htmlFor="c-seg">
              <input id="c-seg" maxLength={60} placeholder="Enterprise, SMB, Retail" value={form.segment} onChange={(e) => setForm({ ...form, segment: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Status" htmlFor="c-status">
              <select id="c-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Customer['status'] })} className={inputClass}>
                <option value="active">Active</option>
                <option value="lead">Lead</option>
                <option value="inactive">Inactive</option>
              </select>
            </Field>
          </div>
          <Field label="Address" htmlFor="c-addr">
            <input id="c-addr" maxLength={240} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Notes" htmlFor="c-notes">
            <textarea id="c-notes" rows={2} maxLength={600} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={textareaClass} />
          </Field>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save customer'}</Button>
          </div>
        </form>
      </Modal>

      {/* Communication Log Modal */}
      <Modal
        open={Boolean(activeCustomer)}
        onClose={() => setActiveCustomer(null)}
        title={`Communications — ${activeCustomer?.name || ''}`}
        maxWidth="max-w-xl"
      >
        <div className="space-y-5">
          {writable && (
            <form onSubmit={logCommunication} className="space-y-3 pb-5 border-b border-[#E6E3DC]">
              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Channel" htmlFor="cm-chan">
                  <select id="cm-chan" value={commForm.channel} onChange={(e) => setCommForm({ ...commForm, channel: e.target.value as Communication['channel'] })} className={inputClass}>
                    <option value="email">Email</option>
                    <option value="phone">Phone call</option>
                    <option value="meeting">Meeting</option>
                    <option value="note">Internal note</option>
                  </select>
                </Field>
                <Field label="Follow-up date" htmlFor="cm-follow">
                  <input id="cm-follow" type="date" value={commForm.followUpDate} onChange={(e) => setCommForm({ ...commForm, followUpDate: e.target.value })} className={inputClass} />
                </Field>
              </div>
              <Field label="Subject" htmlFor="cm-sub" required>
                <input id="cm-sub" required maxLength={160} value={commForm.subject} onChange={(e) => setCommForm({ ...commForm, subject: e.target.value })} className={inputClass} />
              </Field>
              <Field label="Summary" htmlFor="cm-sum" required>
                <textarea id="cm-sum" required rows={2} maxLength={1000} value={commForm.summary} onChange={(e) => setCommForm({ ...commForm, summary: e.target.value })} className={textareaClass} />
              </Field>
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={busy}>{busy ? 'Logging...' : 'Log communication'}</Button>
              </div>
            </form>
          )}
          <div>
            <h3 className="text-xs font-medium text-zinc-500 mb-3">History ({activeComms.length})</h3>
            {activeComms.length === 0 ? (
              <p className="text-xs text-zinc-500">No communications recorded for this customer yet.</p>
            ) : (
              <div className="divide-y divide-[#F0EEE9]">
                {activeComms.map((m) => (
                  <div key={m.id} className="py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#141416]">{m.subject}</span>
                      <span className="capitalize text-zinc-500">{m.channel}</span>
                    </div>
                    <p className="text-zinc-600">{m.summary}</p>
                    {m.followUpDate && <p className="text-amber-700 font-mono">Follow-up: {m.followUpDate}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
