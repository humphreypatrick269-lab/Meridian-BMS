import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { useSubscription } from '../context/SubscriptionContext';
import {
  formatMoney,
  type OrganizationSubscription,
  type PaymentProviderConfig,
  type PaymentWebhookEvent,
  type PlanId,
  type SubscriptionAuditLog,
  type SubscriptionPayment,
  type SubscriptionPlan,
  type SupportedCurrency,
} from '../lib/saas';
import {
  Button,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  StatMetric,
  StatusText,
  TabBar,
  TableShell,
  useToast,
} from '../components/ui';

type AdminTab = 'analytics' | 'plans' | 'customers' | 'payments' | 'coupons' | 'providers' | 'system' | 'support';

interface AdminOverviewPayload {
  analytics: {
    totalOrganizations: number;
    activeSubscriptions: number;
    trialOrganizations: number;
    canceledOrganizations: number;
    pastDueOrganizations: number;
    mrrUsd: number;
    arrUsd: number;
    arpoUsd: number;
    churnRatePct: number;
    paymentSuccessRatePct: number;
    failedPaymentRatePct: number;
    totalSuccessfulPayments: number;
    totalFailedPayments: number;
    totalAiCreditsConsumed: number;
    revenueByPlan: { planName: string; count: number; mrrUsd: number }[];
  };
  plans: SubscriptionPlan[];
  providerConfig: PaymentProviderConfig;
  providerRuntime: {
    configured: boolean;
    webhookConfigured: boolean;
    environment: string;
    googlePayEnvFlag: boolean;
  };
  subscriptions: OrganizationSubscription[];
  payments: SubscriptionPayment[];
  webhookEvents: PaymentWebhookEvent[];
  coupons: {
    id: string;
    code: string;
    description: string;
    discountType: 'percent' | 'fixed';
    discountValue: number;
    currency?: SupportedCurrency;
    validFrom: string;
    validUntil: string;
    maxRedemptions: number;
    redemptionsCount: number;
    active: boolean;
  }[];
  auditLogs: SubscriptionAuditLog[];
  storageStatus?: {
    activeBackend: string;
    requestedBackend: string;
    schemaVersion: number;
    durableMultiInstance: boolean;
    firestoreAdminReady: boolean;
    notes: string;
    backupCount: number;
    lastBackupAt?: string;
  };
  backupsMeta?: {
    id: string;
    filename: string;
    sha256: string;
    sizeBytes: number;
    schemaVersion: number;
    subscriptionCount: number;
    invoiceCount: number;
    paymentCount: number;
    createdAt: string;
    createdBy: string;
  }[];
  supportRequests?: {
    id: string;
    orgId: string;
    orgName: string;
    userEmail: string;
    type: string;
    subject: string;
    details: string;
    status: 'open' | 'in_review' | 'resolved';
    createdAt: string;
    updatedAt: string;
  }[];
  aiProviders?: {
    id: string;
    label: string;
    configured: boolean;
    envKeyHint: string;
    notes: string;
  }[];
}

export function PlatformAdminView() {
  const { authedFetch, isPlatformAdmin, refreshCatalog } = useSubscription();
  const { notify } = useToast();
  const [tab, setTab] = useState<AdminTab>('analytics');
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null);
  const [busy, setBusy] = useState(false);

  const [couponForm, setCouponForm] = useState({
    code: '',
    description: '',
    discountType: 'percent' as 'percent' | 'fixed',
    discountValue: '15',
    currency: 'USD' as SupportedCurrency,
    validFrom: new Date().toISOString().slice(0, 10),
    validUntil: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10),
    maxRedemptions: '100',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await authedFetch('/api/admin/saas/overview');
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || `Access denied (HTTP ${resp.status}).`);
      setOverview(json);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load platform overview.', 'error');
    } finally {
      setLoading(false);
    }
  }, [authedFetch, notify]);

  useEffect(() => {
    if (isPlatformAdmin) void load();
  }, [isPlatformAdmin, load]);

  if (!isPlatformAdmin) {
    return (
      <EmptyState
        title="Platform Super Administrator Required"
        description="Commercial plan management, SaaS revenue analytics, payment provider settings, and refund controls are isolated strictly to the platform owner account."
      />
    );
  }

  const updatePlanPrice = async (plan: SubscriptionPlan, currency: SupportedCurrency, value: number) => {
    setBusy(true);
    try {
      const resp = await authedFetch(`/api/admin/saas/plans/${plan.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          pricing: {
            ...plan.pricing,
            monthly: { ...plan.pricing.monthly, [currency]: value },
          },
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Could not update plan pricing.');
      notify(`Updated ${plan.name} (${currency}) pricing.`);
      await Promise.all([load(), refreshCatalog()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateCustomerSub = async (
    orgId: string,
    patch: { status?: OrganizationSubscription['status']; planId?: PlanId; extendTrialDays?: number; bonusAiCredits?: number },
  ) => {
    setBusy(true);
    try {
      const resp = await authedFetch(`/api/admin/saas/subscriptions/${encodeURIComponent(orgId)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Could not update subscription.');
      notify('Organization subscription updated.');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const createCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const resp = await authedFetch('/api/admin/saas/coupons', {
        method: 'POST',
        body: JSON.stringify({
          ...couponForm,
          discountValue: Number(couponForm.discountValue),
          maxRedemptions: Number(couponForm.maxRedemptions),
          applicablePlans: [],
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Could not create coupon.');
      setCouponForm({ ...couponForm, code: '', description: '' });
      notify(`Coupon ${json.coupon.code} created.`);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Creation failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const refundPayment = async (paymentId: string) => {
    setBusy(true);
    try {
      const resp = await authedFetch('/api/admin/saas/refunds', {
        method: 'POST',
        body: JSON.stringify({ paymentId, reason: 'Platform administrator refund' }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Refund failed.');
      notify(json.message || 'Refund processed.');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Refund error.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateProvider = async (patch: Partial<PaymentProviderConfig>) => {
    setBusy(true);
    try {
      const resp = await authedFetch('/api/admin/saas/providers', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Could not update provider config.');
      notify('Payment provider configuration saved.');
      await Promise.all([load(), refreshCatalog()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const createBackup = async () => {
    setBusy(true);
    try {
      const resp = await authedFetch('/api/admin/saas/backups', { method: 'POST' });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Could not create backup.');
      notify(`Created checksummed backup ${json.backup?.filename || ''}.`);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Backup creation failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const restoreBackup = async (filename: string) => {
    setBusy(true);
    try {
      const resp = await authedFetch('/api/admin/saas/backups/restore', {
        method: 'POST',
        body: JSON.stringify({ filename }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Backup restore failed.');
      notify(`Verified SHA-256 checksum and restored ${filename}.`);
      await Promise.all([load(), refreshCatalog()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Restore failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateSupportStatus = async (id: string, status: 'open' | 'in_review' | 'resolved') => {
    setBusy(true);
    try {
      const resp = await authedFetch(`/api/admin/saas/support-requests/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json.error || 'Could not update request status.');
      notify(`Request marked ${status.replace('_', ' ')}.`);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Platform Super Admin"
        subtitle="Manage commercial subscription plans, customer organizations, payment reconciliation, backups, support queue, and SaaS analytics"
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        }
      />

      <div className="mb-6">
        <TabBar
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'analytics', label: 'SaaS Analytics' },
            { id: 'plans', label: 'Plans & Pricing' },
            { id: 'customers', label: 'Subscriptions', count: overview?.subscriptions.length || 0 },
            { id: 'payments', label: 'Payments & Webhooks', count: overview?.payments.length || 0 },
            { id: 'coupons', label: 'Coupons', count: overview?.coupons.length || 0 },
            { id: 'providers', label: 'Providers & Flags' },
            { id: 'support', label: 'Support & Data Requests', count: (overview?.supportRequests || []).filter((r) => r.status !== 'resolved').length },
            { id: 'system', label: 'System & Backups', count: overview?.backupsMeta?.length || 0 },
          ]}
        />
      </div>

      {!overview ? (
        <div className="py-12 text-center text-sm text-ink-secondary">Loading commercial platform data...</div>
      ) : (
        <>
          {tab === 'analytics' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <StatMetric label="MRR (USD equiv.)" value={formatMoney(overview.analytics.mrrUsd, 'USD')} meta={`ARR: ${formatMoney(overview.analytics.arrUsd, 'USD')}`} />
                <StatMetric label="Active Subscriptions" value={String(overview.analytics.activeSubscriptions)} meta={`${overview.analytics.trialOrganizations} trialing · ${overview.analytics.totalOrganizations} total orgs`} />
                <StatMetric label="ARPO / Churn" value={formatMoney(overview.analytics.arpoUsd, 'USD')} meta={`Churn rate: ${overview.analytics.churnRatePct}%`} />
                <StatMetric label="Payment Success Rate" value={`${overview.analytics.paymentSuccessRatePct}%`} meta={`${overview.analytics.totalSuccessfulPayments} paid · ${overview.analytics.totalFailedPayments} failed`} />
              </div>

              <div className="grid lg:grid-cols-2 gap-5">
                <div className="bg-surface border border-line rounded-xl p-5 space-y-3">
                  <h2 className="font-display text-[15px] font-semibold text-ink">Revenue by Plan</h2>
                  {overview.analytics.revenueByPlan.length === 0 ? (
                    <p className="text-xs text-ink-secondary py-6">No active paid subscriptions yet. Figures calculate strictly from verified billing records.</p>
                  ) : (
                    <div className="divide-y divide-line text-xs">
                      {overview.analytics.revenueByPlan.map((row) => (
                        <div key={row.planName} className="py-2 flex justify-between">
                          <span className="font-medium text-ink">{row.planName} ({row.count})</span>
                          <span className="font-mono tabular-nums text-ink">{formatMoney(row.mrrUsd, 'USD')}/mo</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-surface border border-line rounded-xl p-5 space-y-2">
                  <h2 className="font-display text-[15px] font-semibold text-ink">Platform AI Metering</h2>
                  <p className="font-display text-[24px] font-semibold text-ink tabular-nums">
                    {overview.analytics.totalAiCreditsConsumed.toLocaleString()} credits
                  </p>
                  <p className="text-xs text-ink-secondary">Total credits consumed across all customer organizations.</p>
                </div>
              </div>
            </div>
          )}

          {tab === 'plans' && (
            <div className="space-y-4">
              {overview.plans.map((p) => (
                <div key={p.id} className="bg-surface border border-line rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-[16px] font-semibold text-ink">{p.name}</h3>
                      <p className="text-xs text-ink-secondary">{p.tagline} · Tax: {p.pricing.taxRatePct}% · Annual discount: {p.pricing.annualDiscountPct}%</p>
                    </div>
                    <span className="text-xs font-mono text-ink-muted">
                      {p.quotas.maxEmployees} emp · {p.quotas.maxBranches} br · {p.quotas.monthlyAiCredits} AI cr
                    </span>
                  </div>
                  {p.id !== 'trial' && (
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                      {(['USD', 'UGX', 'EUR', 'GBP', 'KES'] as SupportedCurrency[]).map((cur) => (
                        <div key={cur} className="space-y-1">
                          <label className="text-[11px] font-medium text-ink-secondary">{cur} / month</label>
                          <input
                            key={`${p.id}-${cur}-${p.pricing.monthly[cur]}`}
                            type="number"
                            defaultValue={p.pricing.monthly[cur]}
                            onBlur={(e) => {
                              const next = Number(e.target.value);
                              if (Number.isFinite(next) && next >= 0 && next !== p.pricing.monthly[cur]) {
                                void updatePlanPrice(p, cur, next);
                              }
                            }}
                            className={`${inputClass} font-mono tabular-nums`}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {tab === 'customers' && (
            overview.subscriptions.length === 0 ? (
              <EmptyState title="No registered organizations yet" description="Organizations appear automatically when owners onboard and begin their 14-day Free Trial." />
            ) : (
              <TableShell>
                <table className="w-full text-xs">
                  <thead className="bg-secondary/60 border-b border-line text-ink-secondary">
                    <tr>
                      <th className="text-left px-4 py-2.5">Organization</th>
                      <th className="text-left px-4 py-2.5">Owner</th>
                      <th className="text-left px-4 py-2.5">Plan</th>
                      <th className="text-left px-4 py-2.5">Status</th>
                      <th className="text-right px-4 py-2.5">Admin Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {overview.subscriptions.map((sub) => (
                      <tr key={sub.orgId}>
                        <td className="px-4 py-2.5 font-medium text-ink">{sub.orgName}</td>
                        <td className="px-4 py-2.5 text-ink-secondary">{sub.ownerEmail}</td>
                        <td className="px-4 py-2.5 capitalize text-ink">{sub.planId}</td>
                        <td className="px-4 py-2.5"><StatusText status={sub.status} /></td>
                        <td className="px-4 py-2.5 text-right space-x-2">
                          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void updateCustomerSub(sub.orgId, { extendTrialDays: 7 })}>
                            +7d trial
                          </Button>
                          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void updateCustomerSub(sub.orgId, { bonusAiCredits: 250 })}>
                            +250 AI cr
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void updateCustomerSub(sub.orgId, {
                                status: sub.status === 'suspended' ? 'active' : 'suspended',
                              })
                            }
                          >
                            {sub.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableShell>
            )
          )}

          {tab === 'payments' && (
            <div className="space-y-6">
              {overview.payments.length === 0 ? (
                <EmptyState title="No payments recorded yet" description="Verified Flutterwave and sandbox subscription transactions appear here." />
              ) : (
                <TableShell>
                  <table className="w-full text-xs">
                    <thead className="bg-secondary/60 border-b border-line text-ink-secondary">
                      <tr>
                        <th className="text-left px-4 py-2.5">Reference</th>
                        <th className="text-left px-4 py-2.5">Environment</th>
                        <th className="text-right px-4 py-2.5">Amount</th>
                        <th className="text-left px-4 py-2.5">Status</th>
                        <th className="text-right px-4 py-2.5">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {overview.payments.map((p) => (
                        <tr key={p.id}>
                          <td className="px-4 py-2.5 font-mono text-ink">{p.txRef}</td>
                          <td className="px-4 py-2.5 text-ink-secondary">{p.environment}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink">{formatMoney(p.amount, p.currency)}</td>
                          <td className="px-4 py-2.5"><StatusText status={p.status} /></td>
                          <td className="px-4 py-2.5 text-right">
                            {p.status === 'successful' && (
                              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void refundPayment(p.id)}>
                                Refund
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableShell>
              )}

              <div className="bg-surface border border-line rounded-xl p-5 space-y-3">
                <h3 className="font-display text-[15px] font-semibold text-ink">Immutable Webhook Event Log</h3>
                {overview.webhookEvents.length === 0 ? (
                  <p className="text-xs text-ink-secondary">No Flutterwave webhook deliveries received yet.</p>
                ) : (
                  <div className="divide-y divide-line text-xs">
                    {overview.webhookEvents.slice(0, 20).map((ev) => (
                      <div key={ev.id} className="py-2 flex flex-wrap justify-between gap-2">
                        <span className="font-mono text-ink">{ev.txRef}</span>
                        <span className="text-ink-secondary">{ev.summary}</span>
                        <StatusText status={ev.processedStatus === 'processed' ? 'approved' : ev.processedStatus === 'rejected' ? 'rejected' : 'pending'} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'coupons' && (
            <div className="grid lg:grid-cols-12 gap-6 items-start">
              <form onSubmit={createCoupon} className="lg:col-span-5 bg-surface border border-line rounded-xl p-5 space-y-3">
                <h3 className="font-display text-[15px] font-semibold text-ink">Create Promotional Coupon</h3>
                <Field label="Coupon code" htmlFor="cp-code" required>
                  <input id="cp-code" required value={couponForm.code} onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })} placeholder="LAUNCH20" className={`${inputClass} font-mono`} />
                </Field>
                <Field label="Description" htmlFor="cp-desc" required>
                  <input id="cp-desc" required value={couponForm.description} onChange={(e) => setCouponForm({ ...couponForm, description: e.target.value })} placeholder="Early adopter offer" className={inputClass} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Type" htmlFor="cp-type">
                    <select id="cp-type" value={couponForm.discountType} onChange={(e) => setCouponForm({ ...couponForm, discountType: e.target.value as 'percent' | 'fixed' })} className={inputClass}>
                      <option value="percent">Percent (%)</option>
                      <option value="fixed">Fixed amount</option>
                    </select>
                  </Field>
                  <Field label="Value" htmlFor="cp-val" required>
                    <input id="cp-val" type="number" min="1" required value={couponForm.discountValue} onChange={(e) => setCouponForm({ ...couponForm, discountValue: e.target.value })} className={`${inputClass} font-mono`} />
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Valid from" htmlFor="cp-from">
                    <input id="cp-from" type="date" value={couponForm.validFrom} onChange={(e) => setCouponForm({ ...couponForm, validFrom: e.target.value })} className={inputClass} />
                  </Field>
                  <Field label="Valid until" htmlFor="cp-until">
                    <input id="cp-until" type="date" value={couponForm.validUntil} onChange={(e) => setCouponForm({ ...couponForm, validUntil: e.target.value })} className={inputClass} />
                  </Field>
                </div>
                <Button type="submit" disabled={busy}>Create coupon</Button>
              </form>

              <div className="lg:col-span-7">
                {overview.coupons.length === 0 ? (
                  <EmptyState title="No coupons configured" description="Create discount percentages or fixed offers with validity windows and usage caps." />
                ) : (
                  <TableShell>
                    <table className="w-full text-xs">
                      <thead className="bg-secondary/60 border-b border-line text-ink-secondary">
                        <tr>
                          <th className="text-left px-4 py-2.5">Code</th>
                          <th className="text-left px-4 py-2.5">Discount</th>
                          <th className="text-left px-4 py-2.5">Window</th>
                          <th className="text-right px-4 py-2.5">Used</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {overview.coupons.map((c) => (
                          <tr key={c.id}>
                            <td className="px-4 py-2.5 font-mono font-semibold text-ink">{c.code}</td>
                            <td className="px-4 py-2.5 text-ink-secondary">
                              {c.discountType === 'percent' ? `${c.discountValue}%` : `${c.discountValue} ${c.currency || 'USD'}`}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-ink-muted">{c.validFrom} → {c.validUntil}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink">{c.redemptionsCount} / {c.maxRedemptions}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableShell>
                )}
              </div>
            </div>
          )}

          {tab === 'providers' && (
            <div className="grid md:grid-cols-2 gap-5">
              <div className="bg-surface border border-line rounded-xl p-6 space-y-4">
                <div className="flex items-center gap-2 font-display text-[15px] font-semibold text-ink">
                  <ShieldCheck className="w-4 h-4 text-status-success" />
                  Flutterwave Gateway
                </div>
                <p className="text-xs text-ink-secondary leading-relaxed">
                  Server credentials: <span className="font-mono text-ink">{overview.providerRuntime.configured ? `Configured (${overview.providerRuntime.environment})` : 'Not set (running simulated sandbox)'}</span>
                  <br />
                  Webhook secret hash: <span className="font-mono text-ink">{overview.providerRuntime.webhookConfigured ? 'Configured' : 'Not set'}</span>
                </p>
                <label className="flex items-center justify-between text-xs py-2 border-t border-line">
                  <span className="text-ink font-medium">Enable Uganda Mobile Money (UGX)</span>
                  <input
                    type="checkbox"
                    checked={overview.providerConfig.ugandaMobileMoneyEnabled}
                    onChange={(e) => void updateProvider({ ugandaMobileMoneyEnabled: e.target.checked })}
                  />
                </label>
                <label className="flex items-center justify-between text-xs py-2 border-t border-line">
                  <span className="text-ink font-medium">Enable AI Credit Pack Purchases</span>
                  <input
                    type="checkbox"
                    checked={overview.providerConfig.aiCreditPacksEnabled}
                    onChange={(e) => void updateProvider({ aiCreditPacksEnabled: e.target.checked })}
                  />
                </label>
                <Field label="Past-due grace period (days)" htmlFor="pv-grace">
                  <input
                    key={overview.providerConfig.gracePeriodDays}
                    id="pv-grace"
                    type="number"
                    min="0"
                    max="30"
                    defaultValue={overview.providerConfig.gracePeriodDays}
                    onBlur={(e) => {
                      const next = Number(e.target.value);
                      if (Number.isFinite(next) && next !== overview.providerConfig.gracePeriodDays) {
                        void updateProvider({ gracePeriodDays: next });
                      }
                    }}
                    className={`${inputClass} font-mono`}
                  />
                </Field>
              </div>

              <div className="bg-surface border border-line rounded-xl p-6 space-y-3">
                <h3 className="font-display text-[15px] font-semibold text-ink">Google Pay Feature Flag</h3>
                <StatusText status={overview.providerConfig.googlePayEnabled ? 'active' : 'pending'} />
                <p className="text-xs text-ink-secondary leading-relaxed">
                  {overview.providerConfig.googlePayNotes}
                </p>
                <div className="p-3 rounded-md bg-app border border-line text-[11.5px] font-mono text-ink-muted space-y-1">
                  <p>google_pay_enabled = {String(overview.providerConfig.googlePayEnabled)}</p>
                  <p>merchant_status = {overview.providerConfig.googlePayMerchantStatus}</p>
                  <p>GOOGLE_PAY_ENABLED env = {String(overview.providerRuntime.googlePayEnvFlag)}</p>
                </div>
              </div>
            </div>
          )}

          {tab === 'support' && (
            (overview.supportRequests || []).length === 0 ? (
              <EmptyState
                title="No support or data rights requests"
                description="Customer support tickets, enterprise quote inquiries, data export requests, and account deletion requests appear here."
              />
            ) : (
              <TableShell>
                <table className="w-full text-xs">
                  <thead className="bg-secondary/60 border-b border-line text-ink-secondary">
                    <tr>
                      <th className="text-left px-4 py-2.5">Organization</th>
                      <th className="text-left px-4 py-2.5">Type</th>
                      <th className="text-left px-4 py-2.5">Subject &amp; Details</th>
                      <th className="text-left px-4 py-2.5">Date</th>
                      <th className="text-right px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {(overview.supportRequests || []).map((req) => (
                      <tr key={req.id}>
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-ink">{req.orgName}</p>
                          <p className="text-ink-muted">{req.userEmail}</p>
                        </td>
                        <td className="px-4 py-2.5 capitalize text-ink-secondary">{req.type.replace(/_/g, ' ')}</td>
                        <td className="px-4 py-2.5 max-w-md">
                          <p className="font-medium text-ink">{req.subject}</p>
                          <p className="text-ink-secondary mt-0.5 line-clamp-2">{req.details}</p>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-ink-muted">{req.createdAt.slice(0, 10)}</td>
                        <td className="px-4 py-2.5 text-right">
                          <select
                            aria-label={`Status for ${req.subject}`}
                            disabled={busy}
                            value={req.status}
                            onChange={(e) =>
                              void updateSupportStatus(req.id, e.target.value as 'open' | 'in_review' | 'resolved')
                            }
                            className="h-7 px-2 text-xs rounded border border-line-strong bg-surface text-ink cursor-pointer"
                          >
                            <option value="open">Open</option>
                            <option value="in_review">In Review</option>
                            <option value="resolved">Resolved</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableShell>
            )
          )}

          {tab === 'system' && (
            <div className="space-y-6">
              <div className="grid md:grid-cols-2 gap-5">
                <div className="bg-surface border border-line rounded-xl p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-[15px] font-semibold text-ink">Billing Storage Backend</h3>
                    <StatusText status={overview.storageStatus?.durableMultiInstance ? 'active' : 'draft'} />
                  </div>
                  <div className="p-3 rounded-md bg-app border border-line text-[11.5px] font-mono text-ink-muted space-y-1">
                    <p>activeBackend = {overview.storageStatus?.activeBackend || 'file_transactional'}</p>
                    <p>schemaVersion = v{overview.storageStatus?.schemaVersion || 2}</p>
                    <p>durableMultiInstance = {String(overview.storageStatus?.durableMultiInstance ?? false)}</p>
                    <p>firestoreAdminReady = {String(overview.storageStatus?.firestoreAdminReady ?? false)}</p>
                  </div>
                  <p className="text-xs text-ink-secondary leading-relaxed">
                    {overview.storageStatus?.notes}
                  </p>
                </div>

                <div className="bg-surface border border-line rounded-xl p-6 space-y-3">
                  <h3 className="font-display text-[15px] font-semibold text-ink">AI Provider Readiness</h3>
                  <div className="divide-y divide-line text-xs">
                    {(overview.aiProviders || []).map((p) => (
                      <div key={p.id} className="py-2.5 flex items-start justify-between gap-3">
                        <div>
                          <p className="font-medium text-ink">{p.label}</p>
                          <p className="text-ink-muted text-[11px]">{p.notes}</p>
                        </div>
                        <StatusText status={p.configured ? 'active' : 'inactive'} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="bg-surface border border-line rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-[15px] font-semibold text-ink">SHA-256 Checksummed Backups</h3>
                    <p className="text-xs text-ink-secondary">Retains the last 10 snapshots with integrity verification prior to restore.</p>
                  </div>
                  <Button variant="primary" size="sm" disabled={busy} onClick={() => void createBackup()}>
                    Create backup snapshot
                  </Button>
                </div>
                {(overview.backupsMeta || []).length === 0 ? (
                  <p className="text-xs text-ink-secondary py-4">No manual snapshots created yet.</p>
                ) : (
                  <div className="divide-y divide-line text-xs">
                    {(overview.backupsMeta || []).map((b) => (
                      <div key={b.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-mono font-medium text-ink truncate">{b.filename}</p>
                          <p className="text-[11px] text-ink-muted font-mono">
                            SHA-256: {b.sha256.slice(0, 16)}… · {(b.sizeBytes / 1024).toFixed(1)} KB · {b.createdAt.slice(0, 19).replace('T', ' ')}
                          </p>
                        </div>
                        <Button variant="secondary" size="sm" disabled={busy} onClick={() => void restoreBackup(b.filename)}>
                          Verify &amp; Restore
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-surface border border-line rounded-xl p-6 space-y-3">
                <h3 className="font-display text-[15px] font-semibold text-ink">Platform Audit Trail</h3>
                {overview.auditLogs.length === 0 ? (
                  <p className="text-xs text-ink-secondary">No administrative audit entries logged yet.</p>
                ) : (
                  <div className="divide-y divide-line text-xs max-h-80 overflow-y-auto">
                    {overview.auditLogs.slice(0, 40).map((log) => (
                      <div key={log.id} className="py-2 flex flex-wrap items-baseline justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono text-[11px] text-accent mr-2">{log.action}</span>
                          <span className="text-ink">{log.summary}</span>
                        </div>
                        <span className="text-[11px] text-ink-muted font-mono shrink-0">
                          {log.actorEmail || log.actorUid} · {log.createdAt.slice(0, 16).replace('T', ' ')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
