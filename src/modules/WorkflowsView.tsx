import React, { useState } from 'react';
import { Play, Plus } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { useSubscription } from '../context/SubscriptionContext';
import { evaluateWorkflowRule } from '../lib/accounting';
import { createOrgRecord, deleteOrgRecord, updateOrgRecord } from '../lib/db';
import { getFriendlyError } from '../lib/firebase';
import { isOrgAdmin } from '../lib/permissions';
import type { ModuleKey, WorkflowRule } from '../lib/types';
import { UpgradeGate } from '../components/UpgradeGate';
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
  useToast,
} from '../components/ui';

export function WorkflowsView({ onNavigate }: { onNavigate?: (mod: ModuleKey) => void }) {
  const { organization, member, data, canWrite, refreshWorkspace } = useWorkspace();
  const { hasFeature } = useSubscription();
  const { notify } = useToast();
  const orgId = organization!.id;
  const workflowsEntitled = hasFeature('custom_workflows');
  const writable = canWrite('workflows') && workflowsEntitled;
  const admin = isOrgAdmin(member);

  const [tab, setTab] = useState<'rules' | 'history'>('rules');
  const [modalOpen, setModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: '',
    triggerType: 'overdue_invoice' as WorkflowRule['triggerType'],
    thresholdValue: '0',
    actionSummary: 'Flag matching records for team follow-up',
    targetModule: 'finance',
    requiresApproval: true,
    enabled: true,
  });

  const saveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await createOrgRecord(
        orgId,
        'workflows',
        {
          name: form.name.trim(),
          triggerType: form.triggerType,
          thresholdValue: Math.max(0, Number(form.thresholdValue) || 0),
          actionSummary: form.actionSummary.trim(),
          targetModule: form.targetModule,
          requiresApproval: form.requiresApproval,
          enabled: form.enabled,
        },
        { idPrefix: 'wf', module: 'workflows', auditSummary: `Created workflow rule "${form.name}"` },
      );
      setModalOpen(false);
      setForm({
        name: '',
        triggerType: 'overdue_invoice',
        thresholdValue: '0',
        actionSummary: 'Flag matching records for team follow-up',
        targetModule: 'finance',
        requiresApproval: true,
        enabled: true,
      });
      notify('Workflow rule saved.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const runRuleNow = async (rule: WorkflowRule) => {
    setBusy(true);
    try {
      const result = evaluateWorkflowRule(rule, data);
      await createOrgRecord(
        orgId,
        'workflowExecutions',
        {
          ruleId: rule.id,
          ruleName: rule.name,
          triggerType: rule.triggerType,
          matchedCount: result.matchedCount,
          status: result.status,
          summary: result.summary,
        },
        {
          idPrefix: 'wfx',
          createdByField: 'executedBy',
          includeUpdatedAt: false,
          module: 'workflows',
          auditSummary: `Executed workflow "${rule.name}": ${result.summary}`,
        },
      );
      if (result.matchedCount > 0 && rule.requiresApproval) {
        await createOrgRecord(
          orgId,
          'aiProposals',
          {
            title: `Workflow Alert: ${rule.name}`.slice(0, 160),
            rationale: result.summary.slice(0, 600),
            actionType: 'custom',
            targetModule: rule.targetModule,
            payloadSummary: rule.actionSummary.slice(0, 400),
            status: 'pending',
          },
          {
            idPrefix: 'aip',
            createdByField: 'requestedBy',
            module: 'workflows',
            auditSummary: `Queued approval from workflow "${rule.name}"`,
          },
        );
      }
      notify(result.summary, result.matchedCount > 0 ? 'info' : 'success');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleRule = async (rule: WorkflowRule) => {
    try {
      await updateOrgRecord(orgId, 'workflows', rule.id, { enabled: !rule.enabled }, {
        module: 'workflows',
        auditSummary: `${rule.enabled ? 'Disabled' : 'Enabled'} workflow "${rule.name}"`,
      });
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    }
  };

  return (
    <div>
      <PageHeader
        title="Workflow Automation"
        subtitle="Configurable trigger-to-review checks executed strictly against live organization records"
        actions={
          writable ? (
            <Button variant="primary" size="sm" onClick={() => setModalOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              New workflow rule
            </Button>
          ) : undefined
        }
      />

      {!workflowsEntitled && (
        <div className="mb-5">
          <UpgradeGate
            compact
            featureKey="custom_workflows"
            onUpgrade={() => onNavigate?.('billing')}
          />
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <StatMetric label="Total Rules" value={String(data.workflows.length)} />
        <StatMetric label="Active Rules" value={String(data.workflows.filter((w) => w.enabled).length)} tone="positive" />
        <StatMetric label="Executions Logged" value={String(data.workflowExecutions.length)} />
      </div>

      <div className="mb-5">
        <TabBar
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'rules', label: 'Rules', count: data.workflows.length },
            { id: 'history', label: 'Execution History', count: data.workflowExecutions.length },
          ]}
        />
      </div>

      {tab === 'rules' ? (
        data.workflows.length === 0 ? (
          <EmptyState
            title="No automation rules configured"
            description="Define rules to check for overdue invoices, low inventory stock, overdue tasks, pending leave, or budget overruns and route matches for review."
            actionLabel={writable ? 'Create first rule' : undefined}
            onAction={writable ? () => setModalOpen(true) : undefined}
          />
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {data.workflows.map((rule) => (
              <div key={rule.id} className="bg-white border border-[#E6E3DC] rounded-lg p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#141416]">{rule.name}</h3>
                    <p className="text-xs text-zinc-500 mt-0.5 capitalize">
                      Trigger: {rule.triggerType.replace(/_/g, ' ')}
                      {rule.thresholdValue ? ` · Threshold ${rule.thresholdValue}` : ''}
                    </p>
                  </div>
                  <StatusText status={rule.enabled ? 'active' : 'inactive'} />
                </div>
                <p className="text-xs text-zinc-600 leading-relaxed">{rule.actionSummary}</p>
                <p className="text-[11px] font-mono text-zinc-400">
                  Target: {rule.targetModule} · {rule.requiresApproval ? 'Routes to approval queue' : 'Logs result only'}
                </p>
                <div className="pt-2 border-t border-[#F0EEE9] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Button variant="dark" size="sm" disabled={busy || !rule.enabled} onClick={() => void runRuleNow(rule)}>
                      <Play className="w-3 h-3" />
                      Run check
                    </Button>
                    {writable && (
                      <Button variant="secondary" size="sm" onClick={() => void toggleRule(rule)}>
                        {rule.enabled ? 'Pause' : 'Enable'}
                      </Button>
                    )}
                  </div>
                  {admin && (
                    <ConfirmButton
                      label="Delete"
                      onConfirm={async () => {
                        await deleteOrgRecord(orgId, 'workflows', rule.id, { module: 'workflows', auditSummary: `Deleted workflow ${rule.name}` });
                        notify('Workflow rule deleted.');
                        await refreshWorkspace();
                      }}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : data.workflowExecutions.length === 0 ? (
        <EmptyState
          title="No workflow runs yet"
          description="Execute any active rule to evaluate live organization records and record the outcome here."
        />
      ) : (
        <TableShell>
          <table className="w-full text-[13px]">
            <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-xs text-zinc-500 font-medium">
              <tr>
                <th className="text-left px-4 py-2.5">Rule</th>
                <th className="text-left px-4 py-2.5">Trigger</th>
                <th className="text-right px-4 py-2.5">Matches</th>
                <th className="text-left px-4 py-2.5">Summary</th>
                <th className="text-left px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EEE9]">
              {data.workflowExecutions.map((ex) => (
                <tr key={ex.id} className="hover:bg-[#FAF9F7]">
                  <td className="px-4 py-2.5 font-medium text-[#141416]">{ex.ruleName}</td>
                  <td className="px-4 py-2.5 capitalize text-zinc-600">{ex.triggerType.replace(/_/g, ' ')}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#141416]">{ex.matchedCount}</td>
                  <td className="px-4 py-2.5 text-zinc-600">{ex.summary}</td>
                  <td className="px-4 py-2.5"><StatusText status={ex.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableShell>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Create workflow rule">
        <form onSubmit={saveRule} className="space-y-4">
          <Field label="Rule name" htmlFor="wf-name" required>
            <input id="wf-name" required maxLength={120} placeholder="e.g., Overdue Invoice Escalation" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Trigger condition" htmlFor="wf-trig">
              <select id="wf-trig" value={form.triggerType} onChange={(e) => setForm({ ...form, triggerType: e.target.value as WorkflowRule['triggerType'] })} className={inputClass}>
                <option value="overdue_invoice">Overdue invoice</option>
                <option value="low_stock">Low inventory stock</option>
                <option value="overdue_task">Overdue project task</option>
                <option value="pending_leave">Pending leave request</option>
                <option value="budget_exceeded">Budget threshold reached (%)</option>
              </select>
            </Field>
            <Field label="Threshold (optional)" htmlFor="wf-thresh" hint="Min amount for invoices, % for budgets">
              <input id="wf-thresh" type="number" min="0" value={form.thresholdValue} onChange={(e) => setForm({ ...form, thresholdValue: e.target.value })} className={`${inputClass} font-mono`} />
            </Field>
          </div>
          <Field label="Target module" htmlFor="wf-mod">
            <select id="wf-mod" value={form.targetModule} onChange={(e) => setForm({ ...form, targetModule: e.target.value })} className={inputClass}>
              <option value="finance">Finance</option>
              <option value="inventory">Inventory</option>
              <option value="projects">Projects</option>
              <option value="employees">Human Resources</option>
            </select>
          </Field>
          <Field label="Recommended follow-up action" htmlFor="wf-act" required>
            <input id="wf-act" required maxLength={240} value={form.actionSummary} onChange={(e) => setForm({ ...form, actionSummary: e.target.value })} className={inputClass} />
          </Field>
          <label className="flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
            <input type="checkbox" checked={form.requiresApproval} onChange={(e) => setForm({ ...form, requiresApproval: e.target.checked })} />
            Route matched alerts into the Human Approval Queue
          </label>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save rule'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
