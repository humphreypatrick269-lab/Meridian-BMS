import React, { useMemo, useState } from 'react';
import { Download, ExternalLink, FileText, Plus } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { createOrgRecord, deleteOrgRecord, triggerFileDownload, updateOrgRecord } from '../lib/db';
import { getFriendlyError } from '../lib/firebase';
import { buildCsv } from '../lib/calculations';
import { isOrgAdmin } from '../lib/permissions';
import type { DocumentRecord } from '../lib/types';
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

function safeHttpUrl(url?: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

export function DocumentsView() {
  const { organization, member, data, canWrite, refreshWorkspace } = useWorkspace();
  const { notify } = useToast();
  const orgId = organization!.id;
  const writable = canWrite('documents');
  const admin = isOrgAdmin(member);

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<DocumentRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    title: '',
    category: 'contract' as DocumentRecord['category'],
    version: '1.0',
    status: 'active' as DocumentRecord['status'],
    linkedModule: 'general',
    linkedEntityName: '',
    externalUrl: '',
    contentNotes: '',
    ownerName: member?.displayName || '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.documents.filter((d) => {
      if (catFilter !== 'all' && d.category !== catFilter) return false;
      if (q && !`${d.title} ${d.category} ${d.linkedEntityName || ''} ${d.ownerName || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data.documents, search, catFilter]);

  const openNew = () => {
    setEditing(null);
    setForm({
      title: '',
      category: 'contract',
      version: '1.0',
      status: 'active',
      linkedModule: 'general',
      linkedEntityName: '',
      externalUrl: '',
      contentNotes: '',
      ownerName: member?.displayName || '',
    });
    setModalOpen(true);
  };

  const openEdit = (docItem: DocumentRecord) => {
    setEditing(docItem);
    setForm({
      title: docItem.title,
      category: docItem.category,
      version: docItem.version,
      status: docItem.status,
      linkedModule: docItem.linkedModule || 'general',
      linkedEntityName: docItem.linkedEntityName || '',
      externalUrl: docItem.externalUrl || '',
      contentNotes: docItem.contentNotes || '',
      ownerName: docItem.ownerName || '',
    });
    setModalOpen(true);
  };

  const saveDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.externalUrl.trim() && !safeHttpUrl(form.externalUrl)) {
      notify('External document link must start with https:// or http://', 'error');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        title: form.title.trim(),
        category: form.category,
        version: form.version.trim() || '1.0',
        status: form.status,
        linkedModule: form.linkedModule,
        linkedEntityName: form.linkedEntityName.trim(),
        externalUrl: form.externalUrl.trim(),
        contentNotes: form.contentNotes.trim(),
        ownerName: form.ownerName.trim(),
      };
      if (editing) {
        await updateOrgRecord(orgId, 'documents', editing.id, payload, {
          module: 'documents',
          auditSummary: `Updated document "${payload.title}" (v${payload.version})`,
        });
        notify('Document metadata updated.');
      } else {
        await createOrgRecord(orgId, 'documents', payload, {
          idPrefix: 'doc',
          module: 'documents',
          auditSummary: `Registered document "${payload.title}" (v${payload.version})`,
        });
        notify('Document registered.');
      }
      setModalOpen(false);
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => {
    const csv = buildCsv(
      ['Title', 'Category', 'Version', 'Status', 'Linked Module', 'Entity', 'Owner', 'URL'],
      filtered.map((d) => [d.title, d.category, d.version, d.status, d.linkedModule || '', d.linkedEntityName || '', d.ownerName || '', d.externalUrl || '']),
    );
    triggerFileDownload(`documents-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    notify('Document register exported to CSV.');
  };

  const activeCount = data.documents.filter((d) => d.status === 'active').length;
  const draftCount = data.documents.filter((d) => d.status === 'draft').length;

  return (
    <div>
      <PageHeader
        title="Documents"
        subtitle="Controlled document register, version tracking, external storage links, and cross-module entity references"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={exportCsv}>
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </Button>
            {writable && (
              <Button variant="primary" size="sm" onClick={openNew}>
                <Plus className="w-3.5 h-3.5" />
                Register document
              </Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <StatMetric label="Total Documents" value={String(data.documents.length)} />
        <StatMetric label="Active Records" value={String(activeCount)} tone="positive" />
        <StatMetric label="Drafts" value={String(draftCount)} />
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-5">
        <input
          type="search"
          placeholder="Search title, entity, or owner..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 px-3 text-[13px] bg-white border border-[#D8D4CC] rounded-md w-full sm:w-72"
        />
        <select
          aria-label="Filter by category"
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="h-9 px-3 text-[13px] bg-white border border-[#D8D4CC] rounded-md"
        >
          <option value="all">All categories</option>
          <option value="contract">Contracts</option>
          <option value="invoice">Invoices</option>
          <option value="policy">Policies</option>
          <option value="hr">HR Records</option>
          <option value="procurement">Procurement</option>
          <option value="report">Reports</option>
          <option value="other">Other</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No documents registered yet"
          description="Register contracts, policies, procurement packets, and reports with version history and links to cloud object storage."
          actionLabel={writable ? 'Register first document' : undefined}
          onAction={writable ? openNew : undefined}
        />
      ) : (
        <TableShell>
          <table className="w-full text-[13px]">
            <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
              <tr>
                <th className="text-left px-4 py-2.5">Title</th>
                <th className="text-left px-4 py-2.5">Category</th>
                <th className="text-left px-4 py-2.5">Version</th>
                <th className="text-left px-4 py-2.5">Linked Entity</th>
                <th className="text-left px-4 py-2.5">Owner</th>
                <th className="text-left px-4 py-2.5">Status</th>
                <th className="text-right px-4 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EEE9]">
              {filtered.map((docItem) => {
                const link = safeHttpUrl(docItem.externalUrl);
                return (
                  <tr key={docItem.id} className="hover:bg-[#FAF9F7]">
                    <td className="px-4 py-2.5 font-medium text-[#141416]">
                      <div className="flex items-center gap-2">
                        <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                        <span>{docItem.title}</span>
                      </div>
                      {docItem.contentNotes && <p className="text-xs font-normal text-zinc-500 mt-0.5 line-clamp-1">{docItem.contentNotes}</p>}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-zinc-600">{docItem.category}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-zinc-600">v{docItem.version}</td>
                    <td className="px-4 py-2.5 text-zinc-600">
                      {docItem.linkedEntityName ? `${docItem.linkedEntityName} (${docItem.linkedModule || 'general'})` : docItem.linkedModule || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-zinc-600">{docItem.ownerName || '—'}</td>
                    <td className="px-4 py-2.5"><StatusText status={docItem.status} /></td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {link && (
                        <a
                          href={link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-800 px-2 py-1"
                        >
                          Open <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {writable && (
                        <button type="button" onClick={() => openEdit(docItem)} className="text-xs text-zinc-600 hover:text-[#141416] px-2 py-1 cursor-pointer">
                          Edit
                        </button>
                      )}
                      {admin && (
                        <ConfirmButton
                          label="Delete"
                          onConfirm={async () => {
                            await deleteOrgRecord(orgId, 'documents', docItem.id, { module: 'documents', auditSummary: `Deleted document ${docItem.title}` });
                            notify('Document deleted.');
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

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit document metadata' : 'Register document'}>
        <form onSubmit={saveDocument} className="space-y-4">
          <Field label="Document title" htmlFor="doc-title" required>
            <input id="doc-title" required maxLength={160} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputClass} />
          </Field>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Category" htmlFor="doc-cat">
              <select id="doc-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as DocumentRecord['category'] })} className={inputClass}>
                <option value="contract">Contract</option>
                <option value="invoice">Invoice</option>
                <option value="policy">Policy</option>
                <option value="hr">HR Record</option>
                <option value="procurement">Procurement</option>
                <option value="report">Report</option>
                <option value="other">Other</option>
              </select>
            </Field>
            <Field label="Version" htmlFor="doc-ver" required>
              <input id="doc-ver" required maxLength={20} value={form.version} onChange={(e) => setForm({ ...form, version: e.target.value })} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Status" htmlFor="doc-status">
              <select id="doc-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as DocumentRecord['status'] })} className={inputClass}>
                <option value="active">Active</option>
                <option value="draft">Draft</option>
                <option value="archived">Archived</option>
              </select>
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Linked module" htmlFor="doc-mod">
              <select id="doc-mod" value={form.linkedModule} onChange={(e) => setForm({ ...form, linkedModule: e.target.value })} className={inputClass}>
                <option value="general">General</option>
                <option value="finance">Finance</option>
                <option value="sales">Sales & CRM</option>
                <option value="customers">Customers</option>
                <option value="procurement">Procurement</option>
                <option value="employees">Human Resources</option>
                <option value="projects">Projects</option>
              </select>
            </Field>
            <Field label="Linked entity name" htmlFor="doc-ent">
              <input id="doc-ent" maxLength={120} placeholder="e.g., Acme Corp or INV-1002" value={form.linkedEntityName} onChange={(e) => setForm({ ...form, linkedEntityName: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Owner" htmlFor="doc-own">
              <input id="doc-own" maxLength={120} value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Document URL (optional)" htmlFor="doc-url" hint="Link to Drive, SharePoint, or S3 object">
              <input id="doc-url" maxLength={500} placeholder="https://..." value={form.externalUrl} onChange={(e) => setForm({ ...form, externalUrl: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <Field label="Summary / version notes" htmlFor="doc-notes">
            <textarea id="doc-notes" rows={3} maxLength={1000} value={form.contentNotes} onChange={(e) => setForm({ ...form, contentNotes: e.target.value })} className={textareaClass} />
          </Field>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save document'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
