import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  CreditCard,
  Download,
  Lock,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { useSubscription } from '../context/SubscriptionContext';
import { isOrgAdmin } from '../lib/permissions';
import {
  FEATURE_CATALOG,
  formatMoney,
  getMinimumPlanName,
  PLAN_RANK,
  SUPPORTED_CURRENCIES,
  type BillingInterval,
  type PlanId,
  type SubscriptionPlan,
  type SupportedCurrency,
} from '../lib/saas';
import { PricingSection } from '../components/PricingSection';
import { UpgradeGate } from '../components/UpgradeGate';
import {
  Button,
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
import { triggerFileDownload } from '../lib/db';

type BillingTab = 'overview' | 'plans' | 'features' | 'ai_usage' | 'history' | 'settings' | 'support';

interface SupportRequestRow {
  id: string;
  type: 'support' | 'addon_inquiry' | 'data_export' | 'account_deletion' | 'enterprise_quote';
  subject: string;
  details: string;
  status: 'open' | 'in_review' | 'resolved';
  createdAt: string;
}

interface OrgAiConfig {
  orgId: string;
  customInstructions: string;
  preferredProvider: 'gemini' | 'openai' | 'anthropic';
  defaultMode: 'fast' | 'deep';
  updatedByEmail: string;
  updatedAt: string;
}

interface CheckoutQuote {
  planId: PlanId;
  planName: string;
  interval: BillingInterval;
  currency: SupportedCurrency;
  subtotal: number;
  discountAmount: number;
  prorationCredit: number;
  taxableAmount: number;
  taxRatePct: number;
  taxAmount: number;
  total: number;
  couponValid: boolean;
  couponReason?: string;
  couponNotFound?: boolean;
}

interface PendingVerification {
  txRef: string;
  expectedAmount: number;
  currency: SupportedCurrency;
  mode: 'flutterwave_live' | 'flutterwave_sandbox' | 'simulated_sandbox';
  checkoutUrl?: string;
  message: string;
  description: string;
}

export function BillingView() {
  const { organization, member, data } = useWorkspace();
  const {
    subscription,
    subError,
    subLoading,
    currentPlan,
    entitlementState,
    quotas,
    aiBalance,
    featureAccess,
    aiCreditPacks,
    addons,
    providerStatus,
    billingProfile,
    invoices,
    payments,
    aiTransactions,
    alertRules,
    refreshSubscription,
    retryInitTrial,
    authedFetch,
    hasFeature,
  } = useSubscription();
  const { notify } = useToast();
  const admin = isOrgAdmin(member);
  const orgId = organization!.id;

  const [tab, setTab] = useState<BillingTab>('overview');
  const [busy, setBusy] = useState(false);

  // Checkout Modal State
  const [checkoutTarget, setCheckoutTarget] = useState<{
    plan?: SubscriptionPlan;
    creditPackId?: string;
    label: string;
    interval: BillingInterval;
    currency: SupportedCurrency;
    amount?: number;
  } | null>(null);
  const [couponCode, setCouponCode] = useState('');
  const [quote, setQuote] = useState<CheckoutQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'card' | 'mobile_money' | 'bank_transfer'>('card');
  const [recurringConsent, setRecurringConsent] = useState(false);
  const [pendingTx, setPendingTx] = useState<PendingVerification | null>(null);

  // Cancel / Downgrade Modals
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelImmediate, setCancelImmediate] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  // Billing Profile Form
  const [profileForm, setProfileForm] = useState({
    billingEmail: billingProfile?.billingEmail || member?.email || '',
    legalName: billingProfile?.legalName || organization?.name || '',
    address: billingProfile?.address || '',
    country: billingProfile?.country || (organization?.currency === 'UGX' ? 'UG' : 'US'),
    taxId: billingProfile?.taxId || '',
    preferredCurrency: (billingProfile?.preferredCurrency ||
      (['USD', 'UGX', 'EUR', 'GBP', 'KES'].includes(organization?.currency || '')
        ? organization?.currency
        : 'USD')) as SupportedCurrency,
  });

  useEffect(() => {
    if (!billingProfile) return;
    setProfileForm({
      billingEmail: billingProfile.billingEmail || member?.email || '',
      legalName: billingProfile.legalName || organization?.name || '',
      address: billingProfile.address || '',
      country: billingProfile.country || (organization?.currency === 'UGX' ? 'UG' : 'US'),
      taxId: billingProfile.taxId || '',
      preferredCurrency: billingProfile.preferredCurrency || 'USD',
    });
  }, [billingProfile, member?.email, organization?.name, organization?.currency]);

  // Alert Rule Form
  const [alertForm, setAlertForm] = useState({
    name: '',
    category: 'inventory' as 'inventory' | 'finance' | 'sales' | 'operations' | 'anomaly' | 'escalation',
    channel: 'in_app' as 'in_app' | 'email' | 'webhook',
    thresholdSummary: '',
    schedule: 'realtime' as 'realtime' | 'daily' | 'weekly',
  });

  // Enterprise AI Governance Config State
  const [aiConfig, setAiConfig] = useState<OrgAiConfig>({
    orgId,
    customInstructions: '',
    preferredProvider: 'gemini',
    defaultMode: 'fast',
    updatedByEmail: '',
    updatedAt: '',
  });
  const [aiConfigCanEdit, setAiConfigCanEdit] = useState(false);

  // Support & Data Rights State
  const [supportRequests, setSupportRequests] = useState<SupportRequestRow[]>([]);
  const [supportForm, setSupportForm] = useState({
    type: 'support' as SupportRequestRow['type'],
    subject: '',
    details: '',
  });

  useEffect(() => {
    let active = true;
    const loadExtras = async () => {
      try {
        const [supResp, aiResp] = await Promise.all([
          authedFetch(`/api/billing/support-requests/${encodeURIComponent(orgId)}`),
          authedFetch(`/api/ai/org-config/${encodeURIComponent(orgId)}`),
        ]);
        if (active && supResp.ok) {
          const sj = (await supResp.json()) as { requests?: SupportRequestRow[] };
          setSupportRequests(Array.isArray(sj.requests) ? sj.requests : []);
        }
        if (active && aiResp.ok) {
          const aj = (await aiResp.json()) as { config?: OrgAiConfig; canEdit?: boolean };
          if (aj.config) setAiConfig(aj.config);
          setAiConfigCanEdit(Boolean(aj.canEdit));
        }
      } catch {
        // Non-blocking supplementary fetch
      }
    };
    void loadExtras();
    return () => {
      active = false;
    };
  }, [authedFetch, orgId]);

  const aiUsageByEmployee = useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of aiTransactions) {
      if (tx.delta < 0) {
        map.set(tx.userEmail || tx.userId, (map.get(tx.userEmail || tx.userId) || 0) + Math.abs(tx.delta));
      }
    }
    return Array.from(map.entries()).map(([email, credits]) => ({ email, credits }));
  }, [aiTransactions]);

  const aiUsageByFeature = useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of aiTransactions) {
      if (tx.delta < 0) {
        map.set(tx.feature, (map.get(tx.feature) || 0) + Math.abs(tx.delta));
      }
    }
    return Array.from(map.entries()).map(([feature, credits]) => ({ feature, credits }));
  }, [aiTransactions]);

  const openPlanCheckout = async (plan: SubscriptionPlan, interval: BillingInterval, currency: SupportedCurrency) => {
    if (!admin) {
      notify('Only an organization Administrator can change subscription plans.', 'error');
      return;
    }
    if (plan.id === 'trial') return;

    // Handle downgrade vs upgrade clearly
    if (subscription && subscription.status === 'active' && subscription.planId !== 'trial' && PLAN_RANK[plan.id] < PLAN_RANK[subscription.planId]) {
      setBusy(true);
      try {
        const resp = await authedFetch('/api/billing/subscription/downgrade', {
          method: 'POST',
          body: JSON.stringify({ orgId, planId: plan.id, interval, immediate: false }),
        });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(json.error || 'Could not schedule downgrade.');
        notify(`Downgrade to ${plan.name} scheduled for end of current billing period. All records preserved.`);
        await refreshSubscription();
        setTab('overview');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Downgrade failed.', 'error');
      } finally {
        setBusy(false);
      }
      return;
    }

    setCheckoutTarget({
      plan,
      label: `${plan.name} (${interval})`,
      interval,
      currency,
    });
    setCouponCode('');
    setQuote(null);
    setQuoteError(null);
    setPendingTx(null);
    setRecurringConsent(false);
    setPaymentMethod(currency === 'UGX' ? 'mobile_money' : 'card');
    await fetchQuote(plan.id, interval, currency, '');
  };

  const fetchQuote = async (
    planId: PlanId,
    interval: BillingInterval,
    currency: SupportedCurrency,
    coupon: string,
  ) => {
    setQuoteError(null);
    try {
      const resp = await authedFetch('/api/billing/quote', {
        method: 'POST',
        body: JSON.stringify({ orgId, planId, interval, currency, couponCode: coupon || undefined }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setQuoteError(typeof data?.error === 'string' && data.error ? data.error : `Unable to calculate quote (HTTP ${resp.status}).`);
        return;
      }
      setQuote(data);
    } catch (err) {
      setQuoteError(err instanceof Error ? err.message : 'Unable to calculate quote.');
    }
  };

  const openCreditPackCheckout = (packId: string, name: string, amount: number, currency: SupportedCurrency) => {
    if (!admin) {
      notify('Only an organization Administrator can purchase AI credit packs.', 'error');
      return;
    }
    setCheckoutTarget({
      creditPackId: packId,
      label: name,
      interval: 'monthly',
      currency,
      amount,
    });
    setQuote(null);
    setQuoteError(null);
    setPendingTx(null);
    setRecurringConsent(false);
    setPaymentMethod(currency === 'UGX' ? 'mobile_money' : 'card');
  };

  const initiatePayment = async () => {
    if (!checkoutTarget) return;
    if (checkoutTarget.plan && paymentMethod === 'card' && !recurringConsent) {
      notify('Please confirm recurring billing consent for card subscriptions.', 'error');
      return;
    }
    setBusy(true);
    try {
      const resp = await authedFetch('/api/billing/checkout/initiate', {
        method: 'POST',
        body: JSON.stringify({
          orgId,
          planId: checkoutTarget.plan?.id,
          creditPackId: checkoutTarget.creditPackId,
          interval: checkoutTarget.interval,
          currency: checkoutTarget.currency,
          couponCode: couponCode.trim() || undefined,
          paymentMethod,
          recurringConsent: checkoutTarget.creditPackId ? false : recurringConsent,
          redirectUrl: window.location.origin,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || `Checkout initiation failed (HTTP ${resp.status}).`);
      setPendingTx({
        txRef: json.txRef,
        expectedAmount: json.expectedAmount,
        currency: json.currency,
        mode: json.mode,
        checkoutUrl: json.checkoutUrl,
        message: json.message,
        description: checkoutTarget.label,
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to initiate payment.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const verifyTx = async (sandboxOutcome?: 'successful' | 'failed') => {
    if (!pendingTx) return;
    setBusy(true);
    try {
      const resp = await authedFetch('/api/billing/payments/verify', {
        method: 'POST',
        body: JSON.stringify({
          orgId,
          txRef: pendingTx.txRef,
          sandboxOutcome,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        await refreshSubscription();
        throw new Error(json.error || `Payment verification did not succeed (HTTP ${resp.status}).`);
      }
      notify(
        json.simulated
          ? `Sandbox payment verified (${pendingTx.txRef}). Entitlements activated.`
          : `Payment verified by Flutterwave (${pendingTx.txRef}). Subscription active.`,
      );
      setCheckoutTarget(null);
      setPendingTx(null);
      await refreshSubscription();
      setTab('overview');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Verification failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelSubscription = async () => {
    setBusy(true);
    try {
      const resp = await authedFetch('/api/billing/subscription/cancel', {
        method: 'POST',
        body: JSON.stringify({ orgId, immediate: cancelImmediate, reason: cancelReason }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Cancellation failed.');
      setCancelOpen(false);
      setCancelReason('');
      notify(
        cancelImmediate
          ? 'Subscription canceled immediately. Your records remain safe and exportable.'
          : 'Cancellation scheduled for the end of your current paid period.',
      );
      await refreshSubscription();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to cancel subscription.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const resp = await authedFetch('/api/billing/profile', {
        method: 'PUT',
        body: JSON.stringify({ orgId, ...profileForm }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Could not save billing profile.');
      notify('Billing profile updated.');
      await refreshSubscription();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveAlertRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const resp = await authedFetch('/api/billing/alerts', {
        method: 'POST',
        body: JSON.stringify({ orgId, ...alertForm }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Could not create alert rule.');
      setAlertForm({ name: '', category: 'inventory', channel: 'in_app', thresholdSummary: '', schedule: 'realtime' });
      notify('Alert rule created.');
      await refreshSubscription();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Alert rule creation denied.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveOrgAiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const resp = await authedFetch(`/api/ai/org-config/${encodeURIComponent(orgId)}`, {
        method: 'PUT',
        body: JSON.stringify({
          customInstructions: aiConfig.customInstructions,
          preferredProvider: aiConfig.preferredProvider,
          defaultMode: aiConfig.defaultMode,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Could not save AI governance settings.');
      if (json.config) setAiConfig(json.config);
      notify('Organization AI instructions saved.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitSupportRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const resp = await authedFetch('/api/billing/support-requests', {
        method: 'POST',
        body: JSON.stringify({
          orgId,
          orgName: organization?.name || 'Organization',
          ...supportForm,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Could not submit request.');
      if (json.request) {
        setSupportRequests((prev) => [json.request as SupportRequestRow, ...prev]);
      }
      setSupportForm({ type: 'support', subject: '', details: '' });
      notify('Request submitted to the Meridian BMS platform team.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Submission failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const downloadInvoiceReceipt = (inv: typeof invoices[number]) => {
    const content = [
      `MERIDIAN BMS — SUBSCRIPTION INVOICE`,
      `Invoice #: ${inv.invoiceNumber}`,
      `Organization: ${inv.orgName}`,
      `Description: ${inv.description}`,
      `Status: ${inv.status.toUpperCase()}`,
      `Issued: ${inv.issuedAt.slice(0, 10)}`,
      `Paid: ${inv.paidAt ? inv.paidAt.slice(0, 10) : 'Unpaid'}`,
      `Payment Ref: ${inv.paymentRef || '—'}`,
      `Subtotal: ${formatMoney(inv.subtotal, inv.currency)}`,
      `Discount: -${formatMoney(inv.discountAmount, inv.currency)}`,
      `Proration Credit: -${formatMoney(inv.prorationCredit, inv.currency)}`,
      `Tax (${inv.taxRatePct}%): ${formatMoney(inv.taxAmount, inv.currency)}`,
      `TOTAL: ${formatMoney(inv.total, inv.currency)}`,
    ].join('\n');
    triggerFileDownload(`${inv.invoiceNumber}.txt`, content, 'text/plain');
    notify(`Downloaded receipt ${inv.invoiceNumber}.`);
  };

  const activeCurrency: SupportedCurrency = subscription?.currency || 'USD';
  const daysRemaining = subscription?.trialEndsAt
    ? Math.max(0, Math.ceil((new Date(subscription.trialEndsAt).getTime() - Date.now()) / 86400000))
    : subscription?.currentPeriodEnd
      ? Math.max(0, Math.ceil((new Date(subscription.currentPeriodEnd).getTime() - Date.now()) / 86400000))
      : 0;

  return (
    <div>
      <PageHeader
        title="Subscription & Billing"
        subtitle="Manage your organization plan, feature entitlements, AI credit balance, invoices, and payment preferences"
        actions={
          <Button variant="primary" size="sm" onClick={() => setTab('plans')}>
            View plans &amp; upgrade
          </Button>
        }
      />

      {/* Subscription Load / Init Error Banner */}
      {subError && (
        <div className="mb-6 px-4 py-3.5 rounded-lg border bg-status-danger-bg border-status-danger/30 text-status-danger flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Unable to synchronize subscription status</p>
              <p className="opacity-90 mt-0.5">{subError}</p>
            </div>
          </div>
          <Button variant="secondary" size="sm" disabled={subLoading} onClick={() => void refreshSubscription()}>
            Retry
          </Button>
        </div>
      )}

      {!subLoading && !subscription && admin && !subError && (
        <div className="mb-6 px-4 py-3.5 rounded-lg border bg-accent-soft border-accent/30 text-ink flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <p className="font-semibold">Activate your 14-day Free Trial</p>
            <p className="text-ink-secondary mt-0.5">No payment card is required to start exploring Meridian BMS.</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => void retryInitTrial()}>
            Start Free Trial
          </Button>
        </div>
      )}

      {/* Status Alert Banner (Trial expiry, Past Due, Canceled) */}
      {subscription && (subscription.status === 'trialing' || subscription.status === 'past_due' || !entitlementState.entitled) && (
        <div
          className={`mb-6 px-4 py-3.5 rounded-lg border flex flex-wrap items-center justify-between gap-3 text-xs ${
            !entitlementState.entitled || subscription.status === 'past_due'
              ? 'bg-status-warning-bg border-status-warning/30 text-status-warning'
              : 'bg-accent-soft border-accent/30 text-ink'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                {subscription.status === 'trialing'
                  ? `Free Trial active — ${daysRemaining} day(s) remaining`
                  : entitlementState.reason}
              </p>
              <p className="opacity-85 mt-0.5">
                Your organization&apos;s business records and data export access remain safe and preserved at all times.
              </p>
            </div>
          </div>
          {admin && (
            <Button variant="primary" size="sm" onClick={() => setTab('plans')}>
              {subscription.status === 'past_due' ? 'Resolve billing' : 'Choose a plan'}
            </Button>
          )}
        </div>
      )}

      <div className="mb-6">
        <TabBar
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'overview', label: 'My Subscription' },
            { id: 'plans', label: 'Plans & Upgrade' },
            { id: 'features', label: 'Feature Access' },
            { id: 'ai_usage', label: 'AI Usage & Credits' },
            { id: 'history', label: 'Payment History', count: invoices.length },
            { id: 'settings', label: 'Alerts & Settings' },
            { id: 'support', label: 'Support & Data Rights', count: supportRequests.length },
          ]}
        />
      </div>

      {/* A. My Subscription */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatMetric
              label="Current Plan"
              value={currentPlan?.name || 'No Plan'}
              meta={subscription ? `Billed ${subscription.billingInterval}` : 'Initializing...'}
            />
            <StatMetric
              label="Status"
              value={subscription ? subscription.status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '—'}
              meta={entitlementState.entitled ? 'Paid capabilities active' : 'Read & export mode'}
              tone={
                subscription?.status === 'active'
                  ? 'positive'
                  : subscription?.status === 'past_due'
                    ? 'warning'
                    : subscription?.status === 'trialing'
                      ? 'neutral'
                      : 'danger'
              }
            />
            <StatMetric
              label="Next Renewal / Expiry"
              value={subscription?.currentPeriodEnd ? subscription.currentPeriodEnd.slice(0, 10) : '—'}
              meta={`${daysRemaining} day(s) left in period`}
            />
            <StatMetric
              label="AI Credits Remaining"
              value={aiBalance ? aiBalance.remainingTotal.toLocaleString() : '0'}
              meta={aiBalance ? `${aiBalance.usedThisPeriod} / ${aiBalance.monthlyAllowance} monthly used` : undefined}
              tone={aiBalance && aiBalance.utilizationPct >= 85 ? 'warning' : 'neutral'}
            />
          </div>

          {quotas && (
            <div className="bg-surface border border-line rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-[16px] font-semibold text-ink">Organization Quota Utilization</h2>
                  <p className="text-xs text-ink-secondary">Live record counts compared against your active {currentPlan?.name} plan allowances</p>
                </div>
                {subscription?.pendingDowngradePlanId && (
                  <span className="text-xs font-medium text-status-warning bg-status-warning-bg px-2.5 py-1 rounded">
                    Scheduled downgrade to {getMinimumPlanName(subscription.pendingDowngradePlanId)} on {subscription.currentPeriodEnd?.slice(0, 10) || 'end of term'}
                  </span>
                )}
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { label: 'Employees', used: data.employees.length, limit: quotas.maxEmployees },
                  { label: 'Inventory SKUs', used: data.products.length, limit: quotas.maxInventoryItems },
                  { label: 'Workflow Rules', used: data.workflows.length, limit: quotas.maxWorkflowRules },
                  { label: 'Document Records', used: data.documents.length, limit: quotas.maxDocumentRecords },
                ].map((q) => {
                  const pct = q.limit > 0 ? Math.min(100, Math.round((q.used / q.limit) * 100)) : q.used > 0 ? 100 : 0;
                  return (
                    <div key={q.label} className="p-4 rounded-lg bg-app border border-line space-y-2">
                      <div className="flex justify-between text-xs">
                        <span className="font-medium text-ink">{q.label}</span>
                        <span className="font-mono tabular-nums text-ink-secondary">
                          {q.used} / {q.limit}
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-secondary rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${pct >= 90 ? 'bg-status-danger' : pct >= 75 ? 'bg-status-warning' : 'bg-accent'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid lg:grid-cols-2 gap-5">
            <div className="bg-surface border border-line rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-[15px] font-semibold text-ink">Payment Method &amp; Renewal</h3>
                {subscription && <StatusText status={subscription.autoRenew ? 'active' : 'pending'} />}
              </div>
              <p className="text-xs text-ink-secondary leading-relaxed">
                Method: <span className="font-medium text-ink capitalize">{(subscription?.paymentMethodType || 'none').replace(/_/g, ' ')}</span>
                {' · '}Auto-renewal: <span className="font-medium text-ink">{subscription?.autoRenew ? 'Enabled' : 'Manual'}</span>
              </p>
              <p className="text-[11.5px] text-ink-muted">
                Google Pay status: {providerStatus?.googlePayEnabled ? 'Available' : 'Disabled until verified merchant approval.'}
              </p>
              {admin && subscription && subscription.status !== 'canceled' && (
                <div className="pt-2 flex flex-wrap gap-2">
                  <Button variant="primary" size="sm" onClick={() => setTab('plans')}>
                    Change plan
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setCancelOpen(true)}>
                    Cancel subscription
                  </Button>
                </div>
              )}
            </div>

            <div className="bg-surface border border-line rounded-xl p-5 space-y-2.5">
              <div className="flex items-center gap-2 font-display text-[15px] font-semibold text-ink">
                <ShieldCheck className="w-4 h-4 text-status-success" />
                Included Data Protections
              </div>
              <p className="text-xs text-ink-secondary leading-relaxed">
                Regardless of subscription state, your business retains secure sign-in, tenant isolation, visibility over existing records, and full CSV/JSON export access.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* B. Plans & Upgrade */}
      {tab === 'plans' && (
        <div className="space-y-8">
          <PricingSection
            mode="portal"
            currentPlanId={subscription?.status === 'active' ? subscription.planId : undefined}
            onSelectPlan={(plan, interval, currency) => void openPlanCheckout(plan, interval, currency)}
          />
          {addons && addons.length > 0 && (
            <div className="bg-surface border border-line rounded-xl p-6 space-y-4">
              <div>
                <h2 className="font-display text-[16px] font-semibold text-ink">Optional Enterprise Add-ons</h2>
                <p className="text-xs text-ink-secondary">Extend capacity or request tailored onboarding services alongside your active plan.</p>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {addons.map((addon) => (
                  <div key={addon.id} className="p-4 rounded-lg bg-app border border-line flex flex-col justify-between gap-3">
                    <div>
                      <h3 className="font-display text-[14.5px] font-semibold text-ink">{addon.name}</h3>
                      <p className="text-xs text-ink-secondary mt-1">{addon.description}</p>
                      <p className="font-mono text-xs font-semibold text-ink mt-2">
                        {formatMoney(addon.monthlyPrices[activeCurrency] ?? addon.monthlyPrices.USD, activeCurrency)} / {addon.unitLabel || 'mo'}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setSupportForm({
                          type: 'addon_inquiry',
                          subject: `Add-on request: ${addon.name}`,
                          details: `We would like to enable the "${addon.name}" add-on for ${organization?.name || 'our organization'}.`,
                        });
                        setTab('support');
                      }}
                    >
                      Request add-on
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* C. Feature Access Matrix */}
      {tab === 'features' && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {FEATURE_CATALOG.map((feat) => {
            const check = featureAccess[feat.key];
            const allowed = Boolean(check?.allowed);
            return (
              <div
                key={feat.key}
                className={`p-5 rounded-xl border flex flex-col justify-between gap-4 ${
                  allowed ? 'bg-surface border-line' : 'bg-secondary/35 border-line'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
                      {feat.category}
                    </span>
                    {allowed ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-status-success bg-status-success-bg px-2 py-0.5 rounded">
                        <CheckCircle2 className="w-3 h-3" /> Included
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent bg-accent-soft px-2 py-0.5 rounded">
                        <Lock className="w-3 h-3" /> {getMinimumPlanName(feat.minPlan)}
                      </span>
                    )}
                  </div>
                  <h3 className="font-display text-[15px] font-semibold text-ink">{feat.label}</h3>
                  <p className="text-xs text-ink-secondary mt-1.5 leading-relaxed">{feat.description}</p>
                  <p className="text-[11.5px] text-ink-muted mt-1.5">Benefit: {feat.benefit}</p>
                </div>

                {!allowed && (
                  <Button variant="secondary" size="sm" onClick={() => setTab('plans')}>
                    Upgrade to {getMinimumPlanName(feat.minPlan)}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* D. AI Usage & Credits */}
      {tab === 'ai_usage' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatMetric label="Monthly Allowance" value={(aiBalance?.monthlyAllowance || 0).toLocaleString()} meta="Resets monthly" />
            <StatMetric label="Used This Period" value={(aiBalance?.usedThisPeriod || 0).toLocaleString()} meta={`${aiBalance?.utilizationPct || 0}% utilized`} />
            <StatMetric label="Add-on Credit Packs" value={(aiBalance?.addonCredits || 0).toLocaleString()} meta="Roll-over pack balance" />
            <StatMetric
              label="Total Available"
              value={(aiBalance?.remainingTotal || 0).toLocaleString()}
              meta={subscription?.aiCreditsResetAt ? `Reset: ${subscription.aiCreditsResetAt.slice(0, 10)}` : undefined}
              tone={(aiBalance?.remainingTotal || 0) <= 20 ? 'warning' : 'positive'}
            />
          </div>

          {aiBalance && aiBalance.utilizationPct >= 80 && (
            <div className="px-4 py-3 rounded-lg border bg-status-warning-bg border-status-warning/30 text-status-warning text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>You have used {aiBalance.utilizationPct}% of your monthly AI credit allowance. Top up with a credit pack or upgrade your plan to avoid interruption.</span>
            </div>
          )}

          {/* Optional AI Credit Packs */}
          {providerStatus?.aiCreditPacksEnabled && aiCreditPacks.length > 0 && (
            <div className="bg-surface border border-line rounded-xl p-6 space-y-4">
              <div>
                <h2 className="font-display text-[16px] font-semibold text-ink">Additional AI Credit Packs</h2>
                <p className="text-xs text-ink-secondary">Purchase one-time credits without upgrading your full subscription plan.</p>
              </div>
              <div className="grid md:grid-cols-3 gap-4">
                {aiCreditPacks.map((pack) => {
                  const price = pack.prices[activeCurrency] ?? pack.prices.USD;
                  return (
                    <div key={pack.id} className="p-4 rounded-lg border border-line bg-app flex flex-col justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2 text-accent font-semibold text-xs mb-1">
                          <Sparkles className="w-3.5 h-3.5" />
                          One-time pack
                        </div>
                        <h3 className="font-display text-[16px] font-semibold text-ink">{pack.name}</h3>
                        <p className="text-xs text-ink-secondary mt-1">{pack.description}</p>
                        <p className="font-display text-[22px] font-semibold text-ink tabular-nums mt-3">
                          {formatMoney(price, activeCurrency)}
                        </p>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!admin}
                        onClick={() => openCreditPackCheckout(pack.id, pack.name, price, activeCurrency)}
                      >
                        Purchase pack
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid lg:grid-cols-2 gap-5">
            <div className="bg-surface border border-line rounded-xl p-5 space-y-3">
              <h3 className="font-display text-[15px] font-semibold text-ink">Usage by AI Feature</h3>
              {aiUsageByFeature.length === 0 ? (
                <p className="text-xs text-ink-secondary py-6">No AI credits consumed yet this period.</p>
              ) : (
                <div className="divide-y divide-line text-xs">
                  {aiUsageByFeature.map((row) => (
                    <div key={row.feature} className="py-2 flex justify-between">
                      <span className="text-ink font-medium">{row.feature.replace(/_/g, ' ')}</span>
                      <span className="font-mono tabular-nums text-ink-secondary">{row.credits} credits</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="bg-surface border border-line rounded-xl p-5 space-y-3">
              <h3 className="font-display text-[15px] font-semibold text-ink">Usage by Employee</h3>
              {aiUsageByEmployee.length === 0 ? (
                <p className="text-xs text-ink-secondary py-6">No employee AI usage recorded yet.</p>
              ) : (
                <div className="divide-y divide-line text-xs">
                  {aiUsageByEmployee.map((row) => (
                    <div key={row.email} className="py-2 flex justify-between">
                      <span className="text-ink truncate">{row.email}</span>
                      <span className="font-mono tabular-nums text-ink-secondary shrink-0">{row.credits} credits</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {aiTransactions.length > 0 && (
            <TableShell>
              <table className="w-full text-xs">
                <thead className="bg-secondary/60 border-b border-line text-ink-secondary">
                  <tr>
                    <th className="text-left px-4 py-2.5">Date</th>
                    <th className="text-left px-4 py-2.5">User</th>
                    <th className="text-left px-4 py-2.5">Detail</th>
                    <th className="text-right px-4 py-2.5">Credits</th>
                    <th className="text-right px-4 py-2.5">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {aiTransactions.slice(0, 30).map((tx) => (
                    <tr key={tx.id}>
                      <td className="px-4 py-2 font-mono text-ink-muted">{tx.createdAt.slice(0, 10)}</td>
                      <td className="px-4 py-2 text-ink">{tx.userEmail}</td>
                      <td className="px-4 py-2 text-ink-secondary">{tx.note}</td>
                      <td className={`px-4 py-2 text-right font-mono tabular-nums font-medium ${tx.delta >= 0 ? 'text-status-success' : 'text-ink'}`}>
                        {tx.delta >= 0 ? `+${tx.delta}` : tx.delta}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-ink-secondary">{tx.balanceAfter}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableShell>
          )}
        </div>
      )}

      {/* E. Payment History & Invoices */}
      {tab === 'history' && (
        invoices.length === 0 && payments.length === 0 ? (
          <EmptyState
            title="No billing transactions yet"
            description="Completed subscription payments, upgrades, renewals, and AI credit pack purchases will appear here with downloadable receipts."
            actionLabel="View plans"
            onAction={() => setTab('plans')}
          />
        ) : (
          <div className="space-y-6">
            <TableShell>
              <table className="w-full text-xs">
                <thead className="bg-secondary/60 border-b border-line text-ink-secondary">
                  <tr>
                    <th className="text-left px-4 py-2.5">Invoice</th>
                    <th className="text-left px-4 py-2.5">Date</th>
                    <th className="text-left px-4 py-2.5">Description</th>
                    <th className="text-left px-4 py-2.5">Method</th>
                    <th className="text-right px-4 py-2.5">Total</th>
                    <th className="text-left px-4 py-2.5">Status</th>
                    <th className="text-right px-4 py-2.5">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="px-4 py-2.5 font-mono text-ink">{inv.invoiceNumber}</td>
                      <td className="px-4 py-2.5 text-ink-secondary">{inv.issuedAt.slice(0, 10)}</td>
                      <td className="px-4 py-2.5 text-ink">{inv.description}</td>
                      <td className="px-4 py-2.5 capitalize text-ink-secondary">{(inv.paymentMethod || 'card').replace(/_/g, ' ')}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink font-medium">{formatMoney(inv.total, inv.currency)}</td>
                      <td className="px-4 py-2.5"><StatusText status={inv.status} /></td>
                      <td className="px-4 py-2.5 text-right">
                        <Button variant="ghost" size="sm" onClick={() => downloadInvoiceReceipt(inv)}>
                          <Download className="w-3.5 h-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableShell>

            {payments.some((p) => p.status === 'failed') && (
              <div className="bg-surface border border-line rounded-xl p-5 space-y-2">
                <h3 className="font-display text-[14px] font-semibold text-ink">Failed Payment Attempts</h3>
                {payments
                  .filter((p) => p.status === 'failed')
                  .map((p) => (
                    <div key={p.id} className="flex flex-wrap justify-between gap-2 text-xs py-2 border-b border-line last:border-0">
                      <span className="font-mono text-ink">{p.txRef}</span>
                      <span className="text-status-danger">{p.failureReason || 'Declined'}</span>
                      <span className="font-mono text-ink-secondary">{formatMoney(p.amount, p.currency)}</span>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )
      )}

      {/* F. Alerts & Billing Settings */}
      {tab === 'settings' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 bg-surface border border-line rounded-xl p-6 space-y-4">
            <h2 className="font-display text-[16px] font-semibold text-ink">Billing Profile</h2>
            <form onSubmit={saveProfile} className="space-y-4">
              <Field label="Billing email" htmlFor="bp-email" required>
                <input id="bp-email" type="email" required disabled={!admin} value={profileForm.billingEmail} onChange={(e) => setProfileForm({ ...profileForm, billingEmail: e.target.value })} className={inputClass} />
              </Field>
              <Field label="Legal organization name" htmlFor="bp-name" required>
                <input id="bp-name" required disabled={!admin} value={profileForm.legalName} onChange={(e) => setProfileForm({ ...profileForm, legalName: e.target.value })} className={inputClass} />
              </Field>
              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Country" htmlFor="bp-country" required>
                  <input id="bp-country" required disabled={!admin} value={profileForm.country} onChange={(e) => setProfileForm({ ...profileForm, country: e.target.value })} className={inputClass} />
                </Field>
                <Field label="Preferred currency" htmlFor="bp-cur">
                  <select id="bp-cur" disabled={!admin} value={profileForm.preferredCurrency} onChange={(e) => setProfileForm({ ...profileForm, preferredCurrency: e.target.value as SupportedCurrency })} className={inputClass}>
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>{c.code} — {c.label}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="Billing address" htmlFor="bp-addr">
                <input id="bp-addr" disabled={!admin} value={profileForm.address} onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })} className={inputClass} />
              </Field>
              <Field label="Tax ID / TIN (optional)" htmlFor="bp-tax">
                <input id="bp-tax" disabled={!admin} value={profileForm.taxId} onChange={(e) => setProfileForm({ ...profileForm, taxId: e.target.value })} className={inputClass} />
              </Field>
              {admin && (
                <div className="pt-2 flex justify-end">
                  <Button type="submit" disabled={busy}>Save billing profile</Button>
                </div>
              )}
            </form>
          </div>

          <div className="lg:col-span-6 space-y-5">
            <div className="bg-surface border border-line rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-accent" />
                <h2 className="font-display text-[16px] font-semibold text-ink">Subscription Alert Rules</h2>
              </div>
              {!hasFeature('custom_alerts') ? (
                <UpgradeGate featureKey="custom_alerts" compact onUpgrade={() => setTab('plans')} />
              ) : (
                <form onSubmit={saveAlertRule} className="space-y-3">
                  <Field label="Rule name" htmlFor="al-name" required>
                    <input id="al-name" required placeholder="e.g., Margin drop warning" value={alertForm.name} onChange={(e) => setAlertForm({ ...alertForm, name: e.target.value })} className={inputClass} />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Category" htmlFor="al-cat">
                      <select id="al-cat" value={alertForm.category} onChange={(e) => setAlertForm({ ...alertForm, category: e.target.value as typeof alertForm.category })} className={inputClass}>
                        <option value="inventory">Inventory</option>
                        <option value="finance">Finance</option>
                        <option value="sales">Sales</option>
                        <option value="operations">Operations</option>
                        <option value="anomaly">Anomaly (Business+)</option>
                      </select>
                    </Field>
                    <Field label="Channel" htmlFor="al-ch">
                      <select id="al-ch" value={alertForm.channel} onChange={(e) => setAlertForm({ ...alertForm, channel: e.target.value as typeof alertForm.channel })} className={inputClass}>
                        <option value="in_app">In-App</option>
                        <option value="email">Email (Growth+)</option>
                        <option value="webhook">Webhook (Enterprise)</option>
                      </select>
                    </Field>
                  </div>
                  <Field label="Condition / threshold" htmlFor="al-thr" required>
                    <input id="al-thr" required placeholder="e.g., Stock below 15 units" value={alertForm.thresholdSummary} onChange={(e) => setAlertForm({ ...alertForm, thresholdSummary: e.target.value })} className={inputClass} />
                  </Field>
                  <Button type="submit" size="sm" disabled={busy || !admin}>Create alert rule</Button>
                </form>
              )}
              {alertRules.length > 0 && (
                <div className="divide-y divide-line pt-2 border-t border-line text-xs">
                  {alertRules.map((r) => (
                    <div key={r.id} className="py-2 flex justify-between gap-2">
                      <div>
                        <p className="font-medium text-ink">{r.name}</p>
                        <p className="text-ink-muted">{r.thresholdSummary} · {r.channel}</p>
                      </div>
                      <StatusText status="active" />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-surface border border-line rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-accent" />
                <h2 className="font-display text-[16px] font-semibold text-ink">Custom AI Instructions (Enterprise)</h2>
              </div>
              {!aiConfigCanEdit ? (
                <UpgradeGate featureKey="org_ai_instructions" compact onUpgrade={() => setTab('plans')} />
              ) : (
                <form onSubmit={saveOrgAiConfig} className="space-y-3">
                  <Field label="Organization AI policy & tone guidelines" htmlFor="org-ai-instr">
                    <textarea
                      id="org-ai-instr"
                      rows={4}
                      maxLength={1200}
                      disabled={!admin}
                      placeholder="e.g., Always highlight UGX cash flow coverage first and reference our fiscal year starting July."
                      value={aiConfig.customInstructions}
                      onChange={(e) => setAiConfig({ ...aiConfig, customInstructions: e.target.value })}
                      className={inputClass}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Preferred provider" htmlFor="org-ai-prov">
                      <select
                        id="org-ai-prov"
                        disabled={!admin}
                        value={aiConfig.preferredProvider}
                        onChange={(e) =>
                          setAiConfig({ ...aiConfig, preferredProvider: e.target.value as OrgAiConfig['preferredProvider'] })
                        }
                        className={inputClass}
                      >
                        <option value="gemini">Gemini</option>
                        <option value="openai">OpenAI (requires key)</option>
                        <option value="anthropic">Anthropic (requires key)</option>
                      </select>
                    </Field>
                    <Field label="Default mode" htmlFor="org-ai-mode">
                      <select
                        id="org-ai-mode"
                        disabled={!admin}
                        value={aiConfig.defaultMode}
                        onChange={(e) =>
                          setAiConfig({ ...aiConfig, defaultMode: e.target.value as 'fast' | 'deep' })
                        }
                        className={inputClass}
                      >
                        <option value="fast">Fast Analyst</option>
                        <option value="deep">Deep Reasoning</option>
                      </select>
                    </Field>
                  </div>
                  {admin && (
                    <Button type="submit" size="sm" disabled={busy}>
                      Save AI instructions
                    </Button>
                  )}
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* G. Support & Data Rights */}
      {tab === 'support' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form onSubmit={submitSupportRequest} className="lg:col-span-5 bg-surface border border-line rounded-xl p-6 space-y-4">
            <div>
              <h2 className="font-display text-[16px] font-semibold text-ink">Submit Request</h2>
              <p className="text-xs text-ink-secondary mt-0.5">
                Contact support, request add-ons or enterprise quotes, or submit formal data export and account deletion requests.
              </p>
            </div>
            <Field label="Request type" htmlFor="sr-type">
              <select
                id="sr-type"
                value={supportForm.type}
                onChange={(e) => setSupportForm({ ...supportForm, type: e.target.value as SupportRequestRow['type'] })}
                className={inputClass}
              >
                <option value="support">Technical Support</option>
                <option value="addon_inquiry">Add-on Inquiry</option>
                <option value="enterprise_quote">Enterprise Custom Quote</option>
                <option value="data_export">Formal Data Export Request</option>
                <option value="account_deletion">Account / Organization Deletion Request</option>
              </select>
            </Field>
            <Field label="Subject" htmlFor="sr-subj" required>
              <input
                id="sr-subj"
                required
                minLength={3}
                maxLength={160}
                value={supportForm.subject}
                onChange={(e) => setSupportForm({ ...supportForm, subject: e.target.value })}
                placeholder="Brief summary of your request"
                className={inputClass}
              />
            </Field>
            <Field label="Details" htmlFor="sr-det" required>
              <textarea
                id="sr-det"
                required
                rows={4}
                minLength={5}
                maxLength={2000}
                value={supportForm.details}
                onChange={(e) => setSupportForm({ ...supportForm, details: e.target.value })}
                placeholder="Include relevant details, timeline, or preferred contact method."
                className={inputClass}
              />
            </Field>
            <Button type="submit" disabled={busy}>
              Submit request
            </Button>
          </form>

          <div className="lg:col-span-7">
            {supportRequests.length === 0 ? (
              <EmptyState
                title="No requests submitted yet"
                description="Track your organization's support tickets, enterprise quote inquiries, and data privacy requests here."
              />
            ) : (
              <TableShell>
                <table className="w-full text-xs">
                  <thead className="bg-secondary/60 border-b border-line text-ink-secondary">
                    <tr>
                      <th className="text-left px-4 py-2.5">Type</th>
                      <th className="text-left px-4 py-2.5">Subject</th>
                      <th className="text-left px-4 py-2.5">Date</th>
                      <th className="text-right px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {supportRequests.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 capitalize text-ink-secondary">{r.type.replace(/_/g, ' ')}</td>
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-ink">{r.subject}</p>
                          <p className="text-ink-muted line-clamp-1">{r.details}</p>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-ink-muted">{r.createdAt.slice(0, 10)}</td>
                        <td className="px-4 py-2.5 text-right">
                          <StatusText status={r.status === 'resolved' ? 'approved' : r.status === 'in_review' ? 'pending' : 'draft'} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableShell>
            )}
          </div>
        </div>
      )}

      {/* Checkout Modal */}
      <Modal
        open={Boolean(checkoutTarget)}
        onClose={() => setCheckoutTarget(null)}
        title={pendingTx ? 'Verify Payment' : `Checkout — ${checkoutTarget?.label || ''}`}
        subtitle={
          providerStatus?.flutterwaveConfigured
            ? `Processed via Flutterwave (${providerStatus.flutterwaveEnvironment})`
            : 'Sandbox Verification Mode (FLW live keys not configured on server)'
        }
        maxWidth="max-w-lg"
      >
        {checkoutTarget && !pendingTx && (
          <div className="space-y-4">
            {checkoutTarget.plan && (
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Coupon or promo code (optional)"
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                  className={inputClass}
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    void fetchQuote(
                      checkoutTarget.plan!.id,
                      checkoutTarget.interval,
                      checkoutTarget.currency,
                      couponCode,
                    )
                  }
                >
                  Apply
                </Button>
              </div>
            )}

            {quoteError && (
              <p className="text-xs text-status-danger">{quoteError}</p>
            )}
            {quote?.couponReason && (
              <p className="text-xs text-status-danger">{quote.couponReason}</p>
            )}
            {quote?.couponNotFound && (
              <p className="text-xs text-status-danger">Coupon code not found.</p>
            )}

            {/* Price Breakdown */}
            <div className="bg-app border border-line rounded-lg p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-ink-secondary">Subtotal</span>
                <span className="font-mono tabular-nums text-ink">
                  {formatMoney(quote ? quote.subtotal : checkoutTarget.amount || 0, checkoutTarget.currency)}
                </span>
              </div>
              {quote && quote.discountAmount > 0 && (
                <div className="flex justify-between text-status-success">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">-{formatMoney(quote.discountAmount, checkoutTarget.currency)}</span>
                </div>
              )}
              {quote && quote.prorationCredit > 0 && (
                <div className="flex justify-between text-status-success">
                  <span>Prorated credit from current plan</span>
                  <span className="font-mono tabular-nums">-{formatMoney(quote.prorationCredit, checkoutTarget.currency)}</span>
                </div>
              )}
              {quote && (
                <div className="flex justify-between">
                  <span className="text-ink-secondary">Tax ({quote.taxRatePct}%)</span>
                  <span className="font-mono tabular-nums text-ink">{formatMoney(quote.taxAmount, checkoutTarget.currency)}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-line font-semibold text-sm text-ink">
                <span>Total Due Today</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(quote ? quote.total : checkoutTarget.amount || 0, checkoutTarget.currency)}
                </span>
              </div>
            </div>

            {/* Payment Method */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-ink-secondary">Payment Method</p>
              <div className="grid grid-cols-3 gap-2 text-xs">
                {([
                  ['card', 'Card (Auto-renew)', false],
                  ['mobile_money', 'Mobile Money (UGX)', checkoutTarget.currency !== 'UGX' || providerStatus?.ugandaMobileMoneyEnabled === false],
                  ['bank_transfer', 'Bank Transfer', false],
                ] as const).map(([id, label, isDisabled]) => (
                  <button
                    key={id}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => setPaymentMethod(id)}
                    className={`px-3 py-2.5 rounded-md border font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                      paymentMethod === id
                        ? 'bg-accent-soft border-accent text-ink cursor-pointer'
                        : 'bg-surface border-line text-ink-secondary hover:border-line-strong cursor-pointer'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {checkoutTarget.currency !== 'UGX' && (
                <p className="text-[11px] text-ink-muted">
                  Uganda Mobile Money is available when checking out in UGX.
                </p>
              )}
              <p className="text-[11px] text-ink-muted">
                Google Pay: {providerStatus?.googlePayEnabled ? 'Available' : 'Disabled pending verified merchant/processor approval.'}
              </p>
            </div>

            {checkoutTarget.plan && paymentMethod === 'card' && (
              <label className="flex items-start gap-2.5 text-xs text-ink-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={recurringConsent}
                  onChange={(e) => setRecurringConsent(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I explicitly consent to recurring {checkoutTarget.interval} billing until canceled. I understand no raw card details are stored by Meridian BMS.
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setCheckoutTarget(null)}>Cancel</Button>
              <Button variant="primary" disabled={busy} onClick={() => void initiatePayment()}>
                <CreditCard className="w-3.5 h-3.5" />
                {busy ? 'Creating payment...' : 'Proceed to payment'}
              </Button>
            </div>
          </div>
        )}

        {pendingTx && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-lg bg-app border border-line space-y-1.5">
              <p className="font-mono text-ink font-semibold">Ref: {pendingTx.txRef}</p>
              <p className="text-ink-secondary">Expected amount: <span className="font-mono text-ink">{formatMoney(pendingTx.expectedAmount, pendingTx.currency)}</span></p>
              <p className="text-ink-muted leading-relaxed pt-1">{pendingTx.message}</p>
            </div>

            {pendingTx.checkoutUrl ? (
              <div className="space-y-3">
                <a
                  href={pendingTx.checkoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-10 inline-flex items-center justify-center rounded-md bg-accent text-accent-fg font-medium hover:bg-accent-hover transition-colors"
                >
                  Open Flutterwave Checkout
                </a>
                <Button variant="secondary" className="w-full" disabled={busy} onClick={() => void verifyTx()}>
                  Verify transaction status on server
                </Button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <p className="text-[11.5px] text-status-warning">
                  Because live Flutterwave credentials are not configured, use these server-verified sandbox controls to test success or failed renewal handling.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" disabled={busy} onClick={() => void verifyTx('successful')}>
                    Verify Sandbox Success
                  </Button>
                  <Button variant="danger" disabled={busy} onClick={() => void verifyTx('failed')}>
                    Simulate Payment Failure
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Cancellation Modal */}
      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel Subscription" maxWidth="max-w-md">
        <div className="space-y-4 text-xs">
          <p className="text-ink-secondary leading-relaxed">
            Your business records, financial statements, and export tools will remain preserved even after cancellation.
          </p>
          <label className="flex items-center gap-2 text-ink cursor-pointer">
            <input type="radio" checked={!cancelImmediate} onChange={() => setCancelImmediate(false)} />
            <span>Cancel at end of paid period ({subscription?.currentPeriodEnd?.slice(0, 10) || 'current term'})</span>
          </label>
          <label className="flex items-center gap-2 text-ink cursor-pointer">
            <input type="radio" checked={cancelImmediate} onChange={() => setCancelImmediate(true)} />
            <span>Cancel immediately</span>
          </label>
          <Field label="Reason (optional)" htmlFor="can-reason">
            <input id="can-reason" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} className={inputClass} placeholder="Optional feedback" />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>Keep subscription</Button>
            <Button variant="danger" disabled={busy} onClick={() => void handleCancelSubscription()}>Confirm cancellation</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
