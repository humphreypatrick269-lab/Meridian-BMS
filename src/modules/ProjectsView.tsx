import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { createOrgRecord, deleteOrgRecord, updateOrgRecord } from '../lib/db';
import { getFriendlyError } from '../lib/firebase';
import { computeProjectSummary, formatCurrencyExact, round2 } from '../lib/calculations';
import { isOrgAdmin, isOrgManagerOrAdmin } from '../lib/permissions';
import type { Project, TaskItem } from '../lib/types';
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

const KANBAN_COLS: { id: TaskItem['status']; label: string }[] = [
  { id: 'todo', label: 'To Do' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'review', label: 'Review' },
  { id: 'done', label: 'Done' },
];

export function ProjectsView() {
  const { organization, member, data, canWrite, refreshWorkspace } = useWorkspace();
  const { notify } = useToast();
  const orgId = organization!.id;
  const currency = organization!.currency || 'USD';
  const writable = canWrite('projects');
  const admin = isOrgAdmin(member);
  const managerOrAdmin = isOrgManagerOrAdmin(member);

  const [tab, setTab] = useState<'projects' | 'kanban' | 'tasks'>('projects');
  const [busy, setBusy] = useState(false);

  const [projModal, setProjModal] = useState(false);
  const [projForm, setProjForm] = useState({
    name: '',
    description: '',
    status: 'active' as Project['status'],
    budget: '0',
    spent: '0',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: '',
    ownerName: member?.displayName || '',
  });

  const [taskModal, setTaskModal] = useState(false);
  const [taskForm, setTaskForm] = useState({
    projectId: '',
    title: '',
    description: '',
    assigneeName: '',
    priority: 'medium' as TaskItem['priority'],
    status: 'todo' as TaskItem['status'],
    dueDate: '',
  });

  const summary = useMemo(
    () => computeProjectSummary(data.projects, data.tasks),
    [data.projects, data.tasks],
  );

  const saveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await createOrgRecord(
        orgId,
        'projects',
        {
          name: projForm.name.trim(),
          description: projForm.description.trim(),
          status: projForm.status,
          budget: round2(Number(projForm.budget) || 0),
          spent: round2(Number(projForm.spent) || 0),
          startDate: projForm.startDate,
          endDate: projForm.endDate || undefined,
          ownerName: projForm.ownerName.trim(),
        },
        { idPrefix: 'prj', module: 'projects', auditSummary: `Created project "${projForm.name}"` },
      );
      setProjModal(false);
      setProjForm({ name: '', description: '', status: 'active', budget: '0', spent: '0', startDate: new Date().toISOString().slice(0, 10), endDate: '', ownerName: member?.displayName || '' });
      notify('Project created.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const project = data.projects.find((p) => p.id === taskForm.projectId);
    setBusy(true);
    try {
      await createOrgRecord(
        orgId,
        'tasks',
        {
          projectId: project?.id || undefined,
          projectName: project?.name || undefined,
          title: taskForm.title.trim(),
          description: taskForm.description.trim(),
          assigneeName: taskForm.assigneeName.trim(),
          priority: taskForm.priority,
          status: taskForm.status,
          dueDate: taskForm.dueDate || undefined,
        },
        { idPrefix: 'tsk', module: 'projects', auditSummary: `Created task "${taskForm.title}"` },
      );
      setTaskModal(false);
      setTaskForm({ projectId: '', title: '', description: '', assigneeName: '', priority: 'medium', status: 'todo', dueDate: '' });
      notify('Task created.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateTaskStatus = async (task: TaskItem, status: TaskItem['status']) => {
    try {
      await updateOrgRecord(orgId, 'tasks', task.id, { status }, { module: 'projects', auditSummary: `Updated task "${task.title}" to ${status}` });
      notify('Task status updated.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    }
  };

  return (
    <div>
      <PageHeader
        title="Projects & Tasks"
        subtitle="Project budgets, Kanban board, employee assignments, deadlines, and completion tracking"
        actions={
          writable ? (
            <Button variant="primary" size="sm" onClick={() => (tab === 'projects' ? setProjModal(true) : setTaskModal(true))}>
              <Plus className="w-3.5 h-3.5" />
              {tab === 'projects' ? 'New project' : 'New task'}
            </Button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatMetric label="Active Projects" value={String(summary.activeProjects)} meta={`${summary.totalProjects} total`} />
        <StatMetric label="Budget Utilization" value={`${summary.budgetUtilizationPct}%`} meta={`${formatCurrencyExact(summary.totalSpent, currency)} / ${formatCurrencyExact(summary.totalBudget, currency)}`} />
        <StatMetric label="Task Completion" value={`${summary.completionPct}%`} meta={`${summary.doneTasks} of ${summary.totalTasks} done`} />
        <StatMetric label="Overdue Tasks" value={String(summary.overdueTasks)} tone={summary.overdueTasks > 0 ? 'danger' : 'neutral'} />
      </div>

      <div className="mb-5">
        <TabBar
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'projects', label: 'Projects', count: data.projects.length },
            { id: 'kanban', label: 'Kanban Board', count: data.tasks.length },
            { id: 'tasks', label: 'Task List', count: data.tasks.length },
          ]}
        />
      </div>

      {tab === 'projects' ? (
        data.projects.length === 0 ? (
          <EmptyState title="No projects created yet" description="Create projects with budgets, timelines, and assigned leads to coordinate work across departments." actionLabel={writable ? 'Create first project' : undefined} onAction={writable ? () => setProjModal(true) : undefined} />
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {data.projects.map((p) => {
              const projTasks = data.tasks.filter((t) => t.projectId === p.id);
              const doneCount = projTasks.filter((t) => t.status === 'done').length;
              const pct = projTasks.length > 0 ? Math.round((doneCount / projTasks.length) * 100) : 0;
              const budgetPct = p.budget > 0 ? Math.min(100, Math.round((p.spent / p.budget) * 100)) : 0;
              return (
                <div key={p.id} className="bg-white border border-[#E6E3DC] rounded-lg p-5 space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-[15px] font-semibold text-[#141416]">{p.name}</h3>
                      <p className="text-xs text-zinc-500 mt-0.5">{p.ownerName || 'Unassigned'} · {p.startDate}{p.endDate ? ` → ${p.endDate}` : ''}</p>
                    </div>
                    <StatusText status={p.status} />
                  </div>
                  {p.description && <p className="text-xs text-zinc-600 leading-relaxed">{p.description}</p>}
                  <div className="space-y-2.5">
                    <div>
                      <div className="flex justify-between text-xs text-zinc-600 mb-1">
                        <span>Task progress</span>
                        <span className="font-mono tabular-nums">{doneCount}/{projTasks.length} ({pct}%)</span>
                      </div>
                      <div className="h-1.5 bg-[#ECEAE4] rounded-full overflow-hidden">
                        <div className="h-full bg-[#141416] rounded-full transition-all" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-xs text-zinc-600 mb-1">
                        <span>Budget spent</span>
                        <span className="font-mono tabular-nums">{formatCurrencyExact(p.spent, currency)} / {formatCurrencyExact(p.budget, currency)}</span>
                      </div>
                      <div className="h-1.5 bg-[#ECEAE4] rounded-full overflow-hidden">
                        <div className={`h-full rounded-full transition-all ${p.spent > p.budget ? 'bg-red-600' : 'bg-amber-600'}`} style={{ width: `${budgetPct}%` }} />
                      </div>
                    </div>
                  </div>
                  {admin && (
                    <div className="pt-2 border-t border-[#F0EEE9] flex justify-end">
                      <ConfirmButton
                        label="Delete project"
                        onConfirm={async () => {
                          await deleteOrgRecord(orgId, 'projects', p.id, { module: 'projects', auditSummary: `Deleted project ${p.name}` });
                          notify('Project deleted.');
                          await refreshWorkspace();
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : tab === 'kanban' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {KANBAN_COLS.map((col) => {
            const items = data.tasks.filter((t) => t.status === col.id);
            return (
              <div key={col.id} className="bg-[#EFECE6]/70 border border-[#E6E3DC] rounded-lg p-3 space-y-2.5 min-h-[240px]">
                <div className="flex items-center justify-between px-1 pb-1 border-b border-[#E6E3DC]">
                  <span className="text-xs font-semibold text-[#141416]">{col.label}</span>
                  <span className="text-[11px] font-mono tabular-nums text-zinc-500">{items.length}</span>
                </div>
                {items.length === 0 ? (
                  <p className="text-[11px] text-zinc-400 text-center py-8">Empty column</p>
                ) : (
                  items.map((t) => (
                    <div key={t.id} className="bg-white border border-[#E6E3DC] rounded-md p-3 space-y-2 shadow-xs">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-[13px] font-medium text-[#141416] leading-snug">{t.title}</p>
                        <StatusText status={t.priority} />
                      </div>
                      <p className="text-[11px] text-zinc-500">{t.projectName || 'General'}{t.assigneeName ? ` · ${t.assigneeName}` : ''}</p>
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#F0EEE9]">
                        <span className="text-[10px] font-mono text-zinc-400">{t.dueDate || 'No deadline'}</span>
                        <select
                          aria-label={`Move ${t.title}`}
                          value={t.status}
                          onChange={(e) => void updateTaskStatus(t, e.target.value as TaskItem['status'])}
                          className="h-6 px-1.5 text-[11px] bg-[#FAF9F7] border border-[#D8D4CC] rounded cursor-pointer"
                        >
                          {KANBAN_COLS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                        </select>
                      </div>
                    </div>
                  ))
                )}
              </div>
            );
          })}
        </div>
      ) : data.tasks.length === 0 ? (
        <EmptyState title="No tasks assigned" description="Create tasks linked to projects or general operations with priorities and deadlines." actionLabel={writable ? 'Create first task' : undefined} onAction={writable ? () => setTaskModal(true) : undefined} />
      ) : (
        <TableShell>
          <table className="w-full text-[13px]">
            <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
              <tr>
                <th className="text-left px-4 py-2.5">Task</th>
                <th className="text-left px-4 py-2.5">Project</th>
                <th className="text-left px-4 py-2.5">Assignee</th>
                <th className="text-left px-4 py-2.5">Priority</th>
                <th className="text-left px-4 py-2.5">Due Date</th>
                <th className="text-left px-4 py-2.5">Status</th>
                {managerOrAdmin && <th className="text-right px-4 py-2.5">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EEE9]">
              {data.tasks.map((t) => (
                <tr key={t.id} className="hover:bg-[#FAF9F7]">
                  <td className="px-4 py-2.5 font-medium text-[#141416]">{t.title}</td>
                  <td className="px-4 py-2.5 text-zinc-600">{t.projectName || 'General'}</td>
                  <td className="px-4 py-2.5 text-zinc-700">{t.assigneeName || '—'}</td>
                  <td className="px-4 py-2.5"><StatusText status={t.priority} /></td>
                  <td className="px-4 py-2.5 font-mono text-xs text-zinc-600">{t.dueDate || '—'}</td>
                  <td className="px-4 py-2.5">
                    <select
                      aria-label={`Status for ${t.title}`}
                      value={t.status}
                      onChange={(e) => void updateTaskStatus(t, e.target.value as TaskItem['status'])}
                      className="h-7 px-2 text-xs bg-white border border-[#D8D4CC] rounded"
                    >
                      <option value="todo">To Do</option>
                      <option value="in_progress">In Progress</option>
                      <option value="review">Review</option>
                      <option value="done">Done</option>
                    </select>
                  </td>
                  {managerOrAdmin && (
                    <td className="px-4 py-2.5 text-right">
                      <ConfirmButton
                        label="Delete"
                        onConfirm={async () => {
                          await deleteOrgRecord(orgId, 'tasks', t.id, { module: 'projects', auditSummary: `Deleted task ${t.title}` });
                          notify('Task deleted.');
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

      {/* Project Modal */}
      <Modal open={projModal} onClose={() => setProjModal(false)} title="Create project">
        <form onSubmit={saveProject} className="space-y-4">
          <Field label="Project name" htmlFor="pj-name" required><input id="pj-name" required maxLength={140} value={projForm.name} onChange={(e) => setProjForm({ ...projForm, name: e.target.value })} className={inputClass} /></Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Project owner" htmlFor="pj-own"><input id="pj-own" maxLength={120} value={projForm.ownerName} onChange={(e) => setProjForm({ ...projForm, ownerName: e.target.value })} className={inputClass} /></Field>
            <Field label="Status" htmlFor="pj-stat"><select id="pj-stat" value={projForm.status} onChange={(e) => setProjForm({ ...projForm, status: e.target.value as Project['status'] })} className={inputClass}><option value="planned">Planned</option><option value="active">Active</option><option value="on_hold">On hold</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label={`Budget (${currency})`} htmlFor="pj-bgt"><input id="pj-bgt" type="number" min="0" step="0.01" value={projForm.budget} onChange={(e) => setProjForm({ ...projForm, budget: e.target.value })} className={`${inputClass} font-mono`} /></Field>
            <Field label={`Spent to date (${currency})`} htmlFor="pj-spt"><input id="pj-spt" type="number" min="0" step="0.01" value={projForm.spent} onChange={(e) => setProjForm({ ...projForm, spent: e.target.value })} className={`${inputClass} font-mono`} /></Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Start date" htmlFor="pj-st" required><input id="pj-st" type="date" required value={projForm.startDate} onChange={(e) => setProjForm({ ...projForm, startDate: e.target.value })} className={inputClass} /></Field>
            <Field label="Target end date" htmlFor="pj-en"><input id="pj-en" type="date" value={projForm.endDate} onChange={(e) => setProjForm({ ...projForm, endDate: e.target.value })} className={inputClass} /></Field>
          </div>
          <Field label="Description" htmlFor="pj-desc"><textarea id="pj-desc" rows={2} maxLength={600} value={projForm.description} onChange={(e) => setProjForm({ ...projForm, description: e.target.value })} className={textareaClass} /></Field>
          <div className="pt-2 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setProjModal(false)}>Cancel</Button><Button type="submit" disabled={busy}>Create project</Button></div>
        </form>
      </Modal>

      {/* Task Modal */}
      <Modal open={taskModal} onClose={() => setTaskModal(false)} title="Create task">
        <form onSubmit={saveTask} className="space-y-4">
          <Field label="Task title" htmlFor="tk-title" required><input id="tk-title" required maxLength={160} value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} className={inputClass} /></Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Project" htmlFor="tk-prj">
              <select id="tk-prj" value={taskForm.projectId} onChange={(e) => setTaskForm({ ...taskForm, projectId: e.target.value })} className={inputClass}>
                <option value="">General operations</option>
                {data.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <Field label="Assignee" htmlFor="tk-ass">
              <input id="tk-ass" maxLength={120} list="emp-ass-list" value={taskForm.assigneeName} onChange={(e) => setTaskForm({ ...taskForm, assigneeName: e.target.value })} className={inputClass} />
              <datalist id="emp-ass-list">{data.employees.map((e) => <option key={e.id} value={e.fullName} />)}</datalist>
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Priority" htmlFor="tk-pri"><select id="tk-pri" value={taskForm.priority} onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value as TaskItem['priority'] })} className={inputClass}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option></select></Field>
            <Field label="Due date" htmlFor="tk-due"><input id="tk-due" type="date" value={taskForm.dueDate} onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })} className={inputClass} /></Field>
          </div>
          <Field label="Description" htmlFor="tk-desc"><textarea id="tk-desc" rows={2} maxLength={500} value={taskForm.description} onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })} className={textareaClass} /></Field>
          <div className="pt-2 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setTaskModal(false)}>Cancel</Button><Button type="submit" disabled={busy}>Create task</Button></div>
        </form>
      </Modal>
    </div>
  );
}
