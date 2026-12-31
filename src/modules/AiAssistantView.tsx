import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Clock,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { useSubscription } from '../context/SubscriptionContext';
import { buildAiContext } from '../lib/calculations';
import { createOrgRecord, updateOrgRecord } from '../lib/db';
import { auth, getFriendlyError } from '../lib/firebase';
import { isOrgManagerOrAdmin } from '../lib/permissions';
import type { FeatureKey, PlanId } from '../lib/saas';
import type { AiProposal, ModuleKey } from '../lib/types';
import { UpgradeGate } from '../components/UpgradeGate';
import { Button, PageHeader, StatusText, TabBar, useToast } from '../components/ui';

type SpecialistId =
  | 'auto'
  | 'executive'
  | 'finance'
  | 'sales'
  | 'inventory'
  | 'hr'
  | 'operations'
  | 'reporting';

interface ToolTraceEntry {
  tool: string;
  module: string;
  status: 'ok' | 'restricted' | 'empty';
  summary: string;
  durationMs: number;
}

interface RecordReference {
  label: string;
  detail: string;
  module: string;
}

interface AiResponsePayload {
  provider: string;
  model: string;
  specialist: string;
  specialistLabel: string;
  actionTier: 'READ' | 'PREPARE';
  durationMs: number;
  executiveSummary: string;
  verifiedFigures: { label: string; value: string; source: string }[];
  insightsAndRecommendations: string[];
  caveatsAndEstimates: string[];
  proposedActions: {
    title: string;
    rationale: string;
    actionType: AiProposal['actionType'];
    targetModule: string;
    payloadSummary: string;
    actionTier?: 'PREPARE' | 'EXECUTE';
  }[];
  toolTrace: ToolTraceEntry[];
  references: RecordReference[];
  analytics?: {
    confidence: 'high' | 'moderate' | 'insufficient_data';
    confidenceReason: string;
    recordCountAnalyzed: number;
    anomalies: {
      id: string;
      severity: 'high' | 'medium' | 'low';
      module: string;
      title: string;
      evidence: string;
      recommendedAction: string;
    }[];
    reorderPlan: {
      sku: string;
      name: string;
      onHand: number;
      reorderLevel: number;
      recommendedOrderQty: number;
      estimatedRestockCost: number;
    }[];
    estimates: {
      metric: string;
      basis: string;
      estimatedValue: string;
      confidence: 'high' | 'moderate' | 'insufficient_data';
      caveat: string;
    }[];
  };
}

interface ProviderOption {
  id: 'gemini' | 'openai' | 'anthropic';
  label: string;
  configured: boolean;
  envKeyHint?: string;
  notes?: string;
}

interface Turn {
  id: string;
  question: string;
  response: AiResponsePayload;
  logId?: string;
  feedback?: 'up' | 'down';
  createdAt: string;
}

const SPECIALIST_OPTIONS: { id: SpecialistId; label: string; prompts: string[] }[] = [
  {
    id: 'auto',
    label: 'Auto Orchestrator',
    prompts: [
      'Summarize our current business performance using verified figures.',
      'What are our top financial or operational risks right now?',
      'Which products are close to stockout and need reordering?',
      'Draft a concise board-ready management summary of revenue, pipeline, and projects.',
    ],
  },
  {
    id: 'executive',
    label: 'Executive',
    prompts: [
      'Give me a cross-functional executive briefing with top 3 priorities.',
      'Where should leadership focus attention this week based on live data?',
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    prompts: [
      'Analyze revenue, expenses, net margin, and overdue receivables.',
      'Check budget utilization and trial balance status.',
    ],
  },
  {
    id: 'sales',
    label: 'Sales & CRM',
    prompts: [
      'Review our pipeline value, weighted forecast, and win rate.',
      'Which open deals represent the highest potential revenue?',
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    prompts: [
      'Identify all low-stock SKUs and prioritize reorder actions.',
      'Compare our inventory cost valuation against retail valuation.',
    ],
  },
  {
    id: 'hr',
    label: 'HR',
    prompts: [
      'Summarize active headcount, department distribution, and pending leave.',
      'Review workforce attendance rate and open people operations items.',
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    prompts: [
      'Audit open purchase orders, supplier balances, and overdue project tasks.',
      'Which projects are consuming budget fastest?',
    ],
  },
  {
    id: 'reporting',
    label: 'Report Writer',
    prompts: [
      'Draft a formal monthly executive performance report.',
      'Write an operational variance memo grounded strictly in database records.',
    ],
  },
];

export function AiAssistantView({ onNavigate }: { onNavigate?: (mod: ModuleKey) => void }) {
  const { organization, member, data, refreshWorkspace } = useWorkspace();
  const { aiBalance, currentPlan, hasFeature, refreshSubscription } = useSubscription();
  const { notify } = useToast();
  const orgId = organization!.id;
  const managerOrAdmin = isOrgManagerOrAdmin(member);

  const [tab, setTab] = useState<'workspace' | 'approvals' | 'history'>('workspace');
  const [specialist, setSpecialist] = useState<SpecialistId>('auto');
  const [provider, setProvider] = useState<'gemini' | 'openai' | 'anthropic'>('gemini');
  const [availableProviders, setAvailableProviders] = useState<ProviderOption[]>([
    { id: 'gemini', label: 'Gemini Business Intelligence', configured: true },
    { id: 'openai', label: 'OpenAI (GPT-4o / Mini)', configured: false, envKeyHint: 'OPENAI_API_KEY' },
    { id: 'anthropic', label: 'Anthropic (Claude 3.5)', configured: false, envKeyHint: 'ANTHROPIC_API_KEY' },
  ]);
  const [mode, setMode] = useState<'fast' | 'deep'>('fast');
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockedInfo, setBlockedInfo] = useState<{ featureKey: FeatureKey; requiredPlan?: PlanId; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    const loadProviders = async () => {
      if (!auth.currentUser) return;
      try {
        const idToken = await auth.currentUser.getIdToken();
        const resp = await fetch('/api/ai/providers', {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (!resp.ok) return;
        const json = (await resp.json()) as { providers?: ProviderOption[] };
        if (active && Array.isArray(json.providers) && json.providers.length > 0) {
          setAvailableProviders(json.providers);
          const currentOk = json.providers.find((p) => p.id === provider && p.configured);
          if (!currentOk) {
            const fallback = json.providers.find((p) => p.configured);
            if (fallback) setProvider(fallback.id);
          }
        }
      } catch {
        // Retain honest default provider list
      }
    };
    void loadProviders();
    return () => {
      active = false;
    };
  }, []);

  const companyContext = useMemo(
    () =>
      member
        ? buildAiContext(data, member, organization?.currency || 'USD', organization?.name || '', organization?.industry || '')
        : {},
    [data, member, organization],
  );

  const activeSpec = SPECIALIST_OPTIONS.find((s) => s.id === specialist) || SPECIALIST_OPTIONS[0];
  const pendingApprovals = data.aiProposals.filter((p) => p.status === 'pending').length;
  const specialistLocked = specialist !== 'auto' && !hasFeature('specialist_agents');
  const deepLocked = mode === 'deep' && !hasFeature('advanced_ai');

  const ask = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || !auth.currentUser) return;
    setLoading(true);
    setError(null);
    setBlockedInfo(null);
    const t0 = Date.now();
    try {
      const idToken = await auth.currentUser.getIdToken();
      const resp = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          orgId,
          question: trimmed,
          companyContext,
          provider,
          specialist,
          mode,
          history: turns.slice(-4).flatMap((t) => [
            { role: 'user' as const, text: t.question },
            { role: 'assistant' as const, text: t.response.executiveSummary },
          ]),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as AiResponsePayload & {
        error?: string;
        code?: string;
        feature?: FeatureKey;
        requiredFeature?: FeatureKey;
        requiredPlan?: PlanId;
        metering?: { creditCost: number; creditsRemaining: number; planId: PlanId };
      };
      if (!resp.ok) {
        if (resp.status === 402 || resp.status === 403) {
          setBlockedInfo({
            featureKey: json.feature || json.requiredFeature || (resp.status === 402 ? 'basic_ai' : 'advanced_ai'),
            requiredPlan: json.requiredPlan,
            message: json.error || 'Upgrade your subscription plan or add AI credits to continue.',
          });
        }
        throw new Error(json.error || `AI analysis failed (HTTP ${resp.status}).`);
      }

      // Persist execution log to Firestore (non-blocking)
      let logId: string | undefined;
      try {
        logId = await createOrgRecord(
          orgId,
          'aiLogs',
          {
            question: trimmed.slice(0, 400),
            specialist: json.specialist || specialist,
            model: json.model || (mode === 'deep' ? 'gemini-helium' : 'gemini-3.5-flash-lite'),
            durationMs: json.durationMs || Date.now() - t0,
            summary: (json.executiveSummary || '').slice(0, 400),
            toolCount: Array.isArray(json.toolTrace) ? json.toolTrace.length : 0,
            status: 'ok',
          },
          { idPrefix: 'ail', includeUpdatedAt: false },
        );
      } catch {
        // Don't block user answer if log write fails
      }

      setTurns((prev) => [
        ...prev,
        {
          id: String(Date.now()),
          question: trimmed,
          response: json,
          logId,
          createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      setQuestion('');
      void refreshWorkspace();
      void refreshSubscription();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach AI assistant.';
      setError(msg);
      try {
        await createOrgRecord(
          orgId,
          'aiLogs',
          {
            question: trimmed.slice(0, 400),
            specialist,
            model: mode === 'deep' ? 'gemini-helium' : 'gemini-3.5-flash-lite',
            durationMs: Date.now() - t0,
            summary: msg.slice(0, 400),
            toolCount: 0,
            status: 'error',
          },
          { idPrefix: 'ail', includeUpdatedAt: false },
        );
      } catch {
        // Ignore secondary log write failure
      }
    } finally {
      setLoading(false);
    }
  };

  const rateTurn = async (turn: Turn, rating: 'up' | 'down') => {
    setTurns((prev) => prev.map((t) => (t.id === turn.id ? { ...t, feedback: rating } : t)));
    if (turn.logId) {
      try {
        await updateOrgRecord(orgId, 'aiLogs', turn.logId, { feedback: rating }, { includeUpdatedAt: false });
        notify('Feedback recorded.');
      } catch {
        // Non-critical
      }
    }
  };

  const queueProposalForApproval = async (p: AiResponsePayload['proposedActions'][number]) => {
    if (!auth.currentUser) return;
    try {
      await createOrgRecord(
        orgId,
        'aiProposals',
        {
          title: p.title.slice(0, 160),
          rationale: p.rationale.slice(0, 600),
          actionType: p.actionType,
          targetModule: p.targetModule.slice(0, 40),
          payloadSummary: (p.payloadSummary || '').slice(0, 400),
          status: 'pending',
        },
        {
          idPrefix: 'aip',
          createdByField: 'requestedBy',
          module: 'ai',
          auditSummary: `Submitted AI proposal "${p.title}" for approval`,
        },
      );
      notify('Proposal queued for manager/admin approval.');
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    }
  };

  const decideProposal = async (proposal: AiProposal, decision: 'approved' | 'rejected') => {
    try {
      await updateOrgRecord(
        orgId,
        'aiProposals',
        proposal.id,
        { status: decision, reviewedBy: member?.uid || '' },
        { module: 'ai', auditSummary: `${decision === 'approved' ? 'Approved' : 'Rejected'} AI proposal "${proposal.title}"` },
      );
      if (decision === 'approved' && proposal.actionType === 'create_task') {
        await createOrgRecord(
          orgId,
          'tasks',
          {
            title: proposal.title.slice(0, 160),
            description: proposal.rationale.slice(0, 500),
            priority: 'medium',
            status: 'todo',
          },
          { idPrefix: 'tsk', module: 'projects', auditSummary: `Executed approved AI task "${proposal.title}"` },
        );
      }
      notify(`Proposal ${decision}.`);
      await refreshWorkspace();
    } catch (err) {
      notify(getFriendlyError(err), 'error');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void ask(question);
  };

  const safeJump = (modName: string) => {
    if (!onNavigate) return;
    const valid: ModuleKey[] = ['dashboard', 'finance', 'inventory', 'sales', 'customers', 'employees', 'procurement', 'projects', 'documents', 'workflows', 'reports', 'ai', 'integrations', 'billing', 'platform_admin', 'settings'];
    if (valid.includes(modName as ModuleKey)) {
      onNavigate(modName as ModuleKey);
    }
  };

  return (
    <div>
      <PageHeader
        title="AI Intelligence Workspace"
        subtitle="Specialist orchestration over verified database records, deterministic tool execution, and human-approved actions"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {aiBalance && (
              <button
                type="button"
                onClick={() => safeJump('billing')}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-mono tabular-nums rounded-md border border-line bg-surface hover:border-accent/50 text-ink cursor-pointer"
                title="View AI usage and credit balance"
              >
                <Sparkles className="w-3.5 h-3.5 text-accent" />
                <span>{aiBalance.remainingTotal.toLocaleString()} credits</span>
                {currentPlan && <span className="text-ink-muted hidden sm:inline">· {currentPlan.name}</span>}
              </button>
            )}
            <select
              aria-label="AI Provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value as 'gemini' | 'openai' | 'anthropic')}
              className="h-8 px-2.5 text-xs font-medium text-ink bg-surface border border-line-strong rounded-md cursor-pointer"
            >
              {availableProviders.map((p) => (
                <option key={p.id} value={p.id} disabled={!p.configured}>
                  {p.label}{p.configured ? '' : ' (Not configured)'}
                </option>
              ))}
            </select>
            <select
              aria-label="Analysis speed mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as 'fast' | 'deep')}
              className="h-8 px-2.5 text-xs font-medium text-ink bg-surface border border-line-strong rounded-md cursor-pointer"
            >
              <option value="fast">Fast Analyst</option>
              <option value="deep">Deep Reasoning</option>
            </select>
            {turns.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setTurns([])}>
                <Trash2 className="w-3.5 h-3.5" />
                Clear session
              </Button>
            )}
          </div>
        }
      />

      <div className="mb-5">
        <TabBar
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'workspace', label: 'Copilot Workspace', count: turns.length },
            { id: 'approvals', label: 'Approval Queue', count: pendingApprovals },
            { id: 'history', label: 'Execution History', count: data.aiLogs.length },
          ]}
        />
      </div>

      {tab === 'workspace' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-5">
            {/* Specialist Selector + Prompts */}
            <div className="bg-white border border-[#E6E3DC] rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Select AI specialist">
                {SPECIALIST_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSpecialist(opt.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      specialist === opt.id
                        ? 'bg-[#141416] text-white'
                        : 'bg-[#F7F6F3] text-zinc-600 hover:text-[#141416] hover:bg-[#ECEAE4]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.05em] text-zinc-400 mb-2">
                  Suggested questions for {activeSpec.label}
                </p>
                <div className="grid sm:grid-cols-2 gap-2">
                  {activeSpec.prompts.map((p) => (
                    <button
                      key={p}
                      type="button"
                      disabled={loading}
                      onClick={() => void ask(p)}
                      className="text-left text-xs text-zinc-700 bg-[#FAF9F7] hover:bg-[#F1EFEA] border border-[#E6E3DC] rounded-md px-3 py-2.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {(specialistLocked || deepLocked || blockedInfo) && (
              <UpgradeGate
                compact
                featureKey={blockedInfo?.featureKey || (deepLocked ? 'advanced_ai' : 'specialist_agents')}
                requiredPlan={blockedInfo?.requiredPlan}
                customReason={blockedInfo?.message}
                onUpgrade={() => safeJump('billing')}
              />
            )}

            {error && !blockedInfo && (
              <div className="px-4 py-3 text-[13px] text-status-danger bg-status-danger-bg border border-status-danger/25 rounded-md">
                {error}
              </div>
            )}

            {/* Active Analysis Turns */}
            {turns.map((turn) => (
              <article key={turn.id} className="bg-white border border-[#E6E3DC] rounded-lg overflow-hidden">
                <div className="px-5 py-3 bg-[#FAF9F7] border-b border-[#E6E3DC] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#141416]">{turn.question}</span>
                  <div className="flex items-center gap-3 text-zinc-500 font-mono text-[11px] shrink-0">
                    <span>{turn.response.specialistLabel || turn.response.specialist}</span>
                    <span>{turn.response.actionTier || 'READ'}</span>
                    <span>{(turn.response.durationMs / 1000).toFixed(1)}s</span>
                  </div>
                </div>

                <div className="p-5 space-y-5">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-zinc-500">Executive Synthesis</h3>
                      {turn.response.analytics && (
                        <span
                          title={turn.response.analytics.confidenceReason}
                          className={`text-[10.5px] font-semibold px-2 py-0.5 rounded uppercase tracking-[0.04em] ${
                            turn.response.analytics.confidence === 'high'
                              ? 'bg-emerald-50 text-emerald-700'
                              : turn.response.analytics.confidence === 'moderate'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-zinc-100 text-zinc-600'
                          }`}
                        >
                          Confidence: {turn.response.analytics.confidence.replace('_', ' ')} ({turn.response.analytics.recordCountAnalyzed} recs)
                        </span>
                      )}
                    </div>
                    <p className="text-[13.5px] text-zinc-800 leading-[1.65]">{turn.response.executiveSummary}</p>
                    {turn.response.analytics?.confidenceReason && (
                      <p className="text-[11.5px] text-zinc-500 mt-1">{turn.response.analytics.confidenceReason}</p>
                    )}
                  </div>

                  {/* Deterministic Anomalies */}
                  {turn.response.analytics && turn.response.analytics.anomalies.length > 0 && (
                    <div className="pt-3 border-t border-[#F0EEE9] space-y-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-amber-700">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Automated Anomalies & Risk Signals
                      </div>
                      <div className="grid sm:grid-cols-2 gap-2">
                        {turn.response.analytics.anomalies.map((an) => (
                          <div
                            key={an.id}
                            className={`px-3 py-2.5 rounded border text-xs space-y-1 ${
                              an.severity === 'high'
                                ? 'bg-red-50/60 border-red-200'
                                : 'bg-amber-50/50 border-amber-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#141416]">{an.title}</span>
                              <span className="text-[10px] font-mono uppercase text-zinc-500">{an.severity}</span>
                            </div>
                            <p className="text-zinc-600 leading-snug">{an.evidence}</p>
                            <p className="text-[11px] text-zinc-500">{an.recommendedAction}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Deterministic Inventory Reorder Plan */}
                  {turn.response.analytics && turn.response.analytics.reorderPlan.length > 0 && (
                    <div className="pt-3 border-t border-[#F0EEE9]">
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-zinc-500 mb-2">
                        Computed Inventory Reorder Plan (2× Buffer Estimate)
                      </h3>
                      <div className="overflow-x-auto border border-[#ECEAE4] rounded">
                        <table className="w-full text-[11.5px]">
                          <thead className="bg-[#FAF9F7] text-zinc-500 border-b border-[#ECEAE4]">
                            <tr>
                              <th className="text-left px-3 py-1.5">Item</th>
                              <th className="text-right px-3 py-1.5">On Hand</th>
                              <th className="text-right px-3 py-1.5">Reorder At</th>
                              <th className="text-right px-3 py-1.5">Suggested Qty</th>
                              <th className="text-right px-3 py-1.5">Est. Cost</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F0EEE9]">
                            {turn.response.analytics.reorderPlan.map((row) => (
                              <tr key={row.sku}>
                                <td className="px-3 py-1.5 text-[#141416] font-medium">{row.name} <span className="text-zinc-400 font-mono">({row.sku})</span></td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums">{row.onHand}</td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums">{row.reorderLevel}</td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-amber-700">{row.recommendedOrderQty}</td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums">{row.estimatedRestockCost.toLocaleString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Deterministic Estimates */}
                  {turn.response.analytics && turn.response.analytics.estimates.length > 0 && (
                    <div className="pt-3 border-t border-[#F0EEE9]">
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-zinc-500 mb-2">
                        Estimates (Not Guaranteed Actuals)
                      </h3>
                      <div className="grid sm:grid-cols-2 gap-2">
                        {turn.response.analytics.estimates.map((est) => (
                          <div key={est.metric} className="px-3 py-2 bg-[#FAF9F7] border border-[#ECEAE4] rounded text-xs space-y-0.5">
                            <div className="flex justify-between gap-2">
                              <span className="font-medium text-[#141416]">{est.metric}</span>
                              <span className="font-mono tabular-nums font-semibold text-[#141416]">{est.estimatedValue}</span>
                            </div>
                            <p className="text-[11px] text-zinc-500">{est.basis} — {est.caveat}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Deterministic Tool Execution Trace */}
                  {turn.response.toolTrace && turn.response.toolTrace.length > 0 && (
                    <div className="pt-3 border-t border-[#F0EEE9]">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-zinc-500 mb-2">
                        <Wrench className="w-3 h-3" />
                        Authorized Tool Trace
                      </div>
                      <div className="grid sm:grid-cols-2 gap-2">
                        {turn.response.toolTrace.map((t, i) => (
                          <div key={i} className="px-3 py-2 bg-[#FAF9F7] border border-[#ECEAE4] rounded text-[11px] space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[#141416] font-medium truncate">{t.tool}</span>
                              <StatusText status={t.status} />
                            </div>
                            <p className="text-zinc-500 leading-snug">{t.summary}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Verified Figures */}
                  {turn.response.verifiedFigures.length > 0 && (
                    <div className="pt-3 border-t border-[#F0EEE9]">
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-emerald-700 mb-2">
                        Verified Figures (Database Computed)
                      </h3>
                      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2">
                        {turn.response.verifiedFigures.map((fig, idx) => (
                          <div key={idx} className="border-b border-[#F0EEE9] pb-1.5 flex items-baseline justify-between gap-2 text-xs">
                            <span className="text-zinc-600">{fig.label}</span>
                            <span className="font-mono tabular-nums font-semibold text-[#141416]">{fig.value}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Clickable Record References */}
                  {turn.response.references && turn.response.references.length > 0 && (
                    <div className="pt-3 border-t border-[#F0EEE9]">
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-zinc-500 mb-2">
                        Referenced Records
                      </h3>
                      <div className="space-y-1.5">
                        {turn.response.references.map((ref, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => safeJump(ref.module)}
                            className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left bg-[#FAF9F7] hover:bg-[#EFECE6] border border-[#ECEAE4] rounded text-xs transition-colors cursor-pointer"
                          >
                            <div className="min-w-0">
                              <span className="font-medium text-[#141416]">{ref.label}</span>
                              <span className="text-zinc-500 ml-2">{ref.detail}</span>
                            </div>
                            <ArrowUpRight className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Recommendations */}
                  {turn.response.insightsAndRecommendations.length > 0 && (
                    <div className="pt-3 border-t border-[#F0EEE9]">
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-zinc-500 mb-2">Recommendations</h3>
                      <ul className="space-y-1.5 text-[13px] text-zinc-700 list-disc list-inside leading-relaxed">
                        {turn.response.insightsAndRecommendations.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Estimates & Data Gaps */}
                  {turn.response.caveatsAndEstimates.length > 0 && (
                    <div className="pt-3 border-t border-[#F0EEE9]">
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-amber-700 mb-1.5">
                        Estimates, Gaps & Permission Scope
                      </h3>
                      <ul className="space-y-1 text-xs text-zinc-600 list-disc list-inside">
                        {turn.response.caveatsAndEstimates.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Proposed Actions */}
                  {turn.response.proposedActions.length > 0 && (
                    <div className="pt-3 border-t border-[#F0EEE9] space-y-2">
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#141416]">
                        Proposed Actions (Require Human Approval)
                      </h3>
                      {turn.response.proposedActions.map((act, i) => (
                        <div key={i} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2.5 px-3 bg-[#FAF9F7] border border-[#ECEAE4] rounded">
                          <div className="text-xs">
                            <p className="font-semibold text-[#141416]">{act.title}</p>
                            <p className="text-zinc-600 mt-0.5">{act.rationale}</p>
                            <p className="text-[11px] text-zinc-400 mt-0.5 font-mono">{act.actionTier || 'PREPARE'} · {act.targetModule}</p>
                          </div>
                          <Button variant="secondary" size="sm" onClick={() => void queueProposalForApproval(act)}>
                            Queue for approval
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Feedback */}
                  <div className="pt-2 border-t border-[#F0EEE9] flex items-center justify-between text-[11px] text-zinc-400">
                    <span>{turn.response.model} · {turn.createdAt}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="Helpful response"
                        onClick={() => void rateTurn(turn, 'up')}
                        className={`p-1 rounded cursor-pointer ${turn.feedback === 'up' ? 'text-emerald-700 bg-emerald-50' : 'hover:text-zinc-700'}`}
                      >
                        <ThumbsUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Unhelpful response"
                        onClick={() => void rateTurn(turn, 'down')}
                        className={`p-1 rounded cursor-pointer ${turn.feedback === 'down' ? 'text-red-700 bg-red-50' : 'hover:text-zinc-700'}`}
                      >
                        <ThumbsDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            ))}

            {/* Prompt Composer */}
            <form onSubmit={handleSubmit} className="bg-white border border-[#D8D4CC] rounded-lg p-4 flex items-end gap-3 shadow-xs focus-within:border-amber-600 focus-within:ring-2 focus-within:ring-amber-600/15 transition-all">
              <div className="flex-1">
                <label htmlFor="ai-input" className="block text-[11px] font-medium text-zinc-500 mb-1">
                  Ask {activeSpec.label} about authorized company records
                </label>
                <textarea
                  id="ai-input"
                  rows={2}
                  maxLength={2000}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void ask(question);
                    }
                  }}
                  placeholder="e.g., Why is our net profit changing, and which invoices need follow-up first?"
                  className="w-full text-[13px] text-[#141416] placeholder:text-zinc-400 focus:outline-none resize-none"
                />
              </div>
              <Button type="submit" disabled={loading || !question.trim()}>
                {loading ? <Sparkles className="w-4 h-4 animate-pulse" /> : <Send className="w-4 h-4" />}
                {loading ? 'Analyzing...' : 'Run'}
              </Button>
            </form>
          </div>

          {/* Right Context Rail */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white border border-[#E6E3DC] rounded-lg p-5 space-y-3">
              <h2 className="text-[13px] font-semibold text-[#141416]">Authorization & Safety</h2>
              <div className="text-xs text-zinc-600 space-y-2 leading-relaxed">
                <p>Caller role: <span className="font-semibold text-[#141416] capitalize">{member?.role}</span></p>
                <p>Provider: <span className="font-mono text-[#141416]">{provider} ({mode})</span></p>
                <p className="text-zinc-500">Every query executes deterministic checks over authorized modules first. Restricted records (including admin-only payroll) are never included for unauthorized roles.</p>
              </div>
            </div>

            <div className="bg-white border border-[#E6E3DC] rounded-lg p-5 space-y-2">
              <h3 className="text-[13px] font-semibold text-[#141416]">Live Context Coverage</h3>
              <dl className="text-xs divide-y divide-[#F0EEE9]">
                <div className="py-1.5 flex justify-between"><dt className="text-zinc-500">Transactions</dt><dd className="font-mono tabular-nums text-[#141416]">{data.transactions.length}</dd></div>
                <div className="py-1.5 flex justify-between"><dt className="text-zinc-500">Invoices</dt><dd className="font-mono tabular-nums text-[#141416]">{data.invoices.length}</dd></div>
                <div className="py-1.5 flex justify-between"><dt className="text-zinc-500">Journal Entries</dt><dd className="font-mono tabular-nums text-[#141416]">{data.journalEntries.length}</dd></div>
                <div className="py-1.5 flex justify-between"><dt className="text-zinc-500">Inventory Items</dt><dd className="font-mono tabular-nums text-[#141416]">{data.products.length}</dd></div>
                <div className="py-1.5 flex justify-between"><dt className="text-zinc-500">Sales & Leads</dt><dd className="font-mono tabular-nums text-[#141416]">{data.sales.length + data.leads.length}</dd></div>
                <div className="py-1.5 flex justify-between"><dt className="text-zinc-500">Projects & Tasks</dt><dd className="font-mono tabular-nums text-[#141416]">{data.projects.length + data.tasks.length}</dd></div>
              </dl>
            </div>
          </div>
        </div>
      )}

      {tab === 'approvals' && (
        <div className="bg-white border border-[#E6E3DC] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#ECEAE4] bg-[#FAF9F7]">
            <h2 className="text-sm font-semibold text-[#141416]">Human Approval Queue</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Consequential AI recommendations require explicit Administrator or Manager approval before creating tasks or changes.
            </p>
          </div>
          {data.aiProposals.length === 0 ? (
            <p className="px-5 py-10 text-center text-xs text-zinc-500">No proposals queued yet.</p>
          ) : (
            <div className="divide-y divide-[#F0EEE9]">
              {data.aiProposals.map((prop) => (
                <div key={prop.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1 text-xs min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#141416] text-[13px]">{prop.title}</span>
                      <StatusText status={prop.status} />
                    </div>
                    <p className="text-zinc-600 leading-relaxed">{prop.rationale}</p>
                    <p className="text-zinc-400 font-mono text-[11px]">{prop.targetModule} · {prop.actionType.replace(/_/g, ' ')}</p>
                  </div>
                  {prop.status === 'pending' && managerOrAdmin && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void decideProposal(prop, 'approved')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void decideProposal(prop, 'rejected')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-zinc-700 bg-[#EFECE6] rounded-md hover:bg-[#E4E0D8] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="bg-white border border-[#E6E3DC] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#ECEAE4] bg-[#FAF9F7] flex items-center gap-2">
            <Clock className="w-4 h-4 text-zinc-500" />
            <div>
              <h2 className="text-sm font-semibold text-[#141416]">AI Execution History</h2>
              <p className="text-xs text-zinc-500">Audit record of specialist runs, model used, latency, and feedback.</p>
            </div>
          </div>
          {data.aiLogs.length === 0 ? (
            <p className="px-5 py-10 text-center text-xs text-zinc-500">No AI queries logged yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#FAF9F7] border-b border-[#ECEAE4] text-zinc-500 font-medium">
                  <tr>
                    <th className="text-left px-4 py-2.5">Prompt</th>
                    <th className="text-left px-4 py-2.5">Specialist</th>
                    <th className="text-left px-4 py-2.5">Model</th>
                    <th className="text-right px-4 py-2.5">Tools</th>
                    <th className="text-right px-4 py-2.5">Latency</th>
                    <th className="text-left px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EEE9]">
                  {data.aiLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#FAF9F7]">
                      <td className="px-4 py-2.5 text-[#141416] max-w-md">
                        <p className="font-medium truncate">{log.question}</p>
                        <p className="text-zinc-500 truncate mt-0.5">{log.summary}</p>
                      </td>
                      <td className="px-4 py-2.5 capitalize text-zinc-600">{log.specialist}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-zinc-500">{log.model}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-600">{log.toolCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-zinc-600">{(log.durationMs / 1000).toFixed(1)}s</td>
                      <td className="px-4 py-2.5"><StatusText status={log.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
