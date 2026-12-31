import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';
import {
  FEATURE_CATALOG,
  formatMoney,
  getPlanPrice,
  SUPPORTED_CURRENCIES,
  type BillingInterval,
  type PlanId,
  type SubscriptionPlan,
  type SupportedCurrency,
} from '../lib/saas';
import { useSubscription } from '../context/SubscriptionContext';
import { Button } from './ui';

const FAQS = [
  {
    q: 'What happens to our business records if our trial or subscription expires?',
    a: 'All your financial entries, invoices, inventory records, customer data, and exports remain preserved and accessible for viewing and export. Paid automation, AI credit allowances, and premium intelligence capabilities pause until billing is resolved.',
  },
  {
    q: 'Do I need a payment card to start the 14-day Free Trial?',
    a: 'No payment card is required to begin the default 14-day Free Trial. You can explore core finance, operations, and AI Copilot before choosing a commercial plan.',
  },
  {
    q: 'Which payment methods are supported for Uganda and international organizations?',
    a: 'Meridian BMS integrates with Flutterwave for card payments and supported Ugandan mobile-money methods (UGX). Google Pay remains disabled until merchant country eligibility and processor tokenization approval are verified in production.',
  },
  {
    q: 'Can we purchase extra AI credits without upgrading our entire plan?',
    a: 'Yes. Organizations on active plans can purchase optional AI credit packs from Subscription & Billing → AI Usage whenever their monthly allowance runs low.',
  },
  {
    q: 'How are plan upgrades and downgrades billed?',
    a: 'Upgrades calculate a prorated credit from your remaining active period before showing the final tax-inclusive total. Downgrades preserve all records and apply at the end of your current paid period unless you request an immediate change.',
  },
];

export function PricingSection({
  mode = 'marketing',
  currentPlanId,
  onSelectPlan,
}: {
  mode?: 'marketing' | 'portal';
  currentPlanId?: PlanId;
  onSelectPlan: (plan: SubscriptionPlan, interval: BillingInterval, currency: SupportedCurrency) => void;
}) {
  const { plans, providerStatus, catalogLoading } = useSubscription();
  const [interval, setInterval] = useState<BillingInterval>('annual');
  const [currency, setCurrency] = useState<SupportedCurrency>('USD');
  const [compareOpen, setCompareOpen] = useState(mode === 'portal');

  const commercialPlans = plans
    .filter((p) => p.id !== 'trial' && !p.archived)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const trialPlan = plans.find((p) => p.id === 'trial');

  const categories = Array.from(new Set(FEATURE_CATALOG.map((f) => f.category)));

  if (catalogLoading && commercialPlans.length === 0) {
    return (
      <div className="py-16 text-center text-sm text-ink-secondary">
        Loading subscription plans...
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* Controls Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="inline-flex items-center p-1 bg-secondary border border-line rounded-lg self-start" role="group" aria-label="Billing frequency">
          <button
            type="button"
            onClick={() => setInterval('monthly')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              interval === 'monthly'
                ? 'bg-surface text-ink border border-line shadow-xs'
                : 'text-ink-secondary hover:text-ink border border-transparent'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setInterval('annual')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              interval === 'annual'
                ? 'bg-surface text-ink border border-line shadow-xs'
                : 'text-ink-secondary hover:text-ink border border-transparent'
            }`}
          >
            Annual
            <span className="text-[10.5px] font-mono text-accent bg-accent-soft px-1.5 py-0.5 rounded">
              Save up to 20%
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          <label htmlFor="pricing-currency" className="text-xs font-medium text-ink-secondary">
            Currency
          </label>
          <select
            id="pricing-currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value as SupportedCurrency)}
            className="h-9 px-3 text-xs font-medium bg-surface text-ink border border-line-strong rounded-md focus:outline-none focus:border-accent"
          >
            {SUPPORTED_CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} — {c.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Free Trial Banner */}
      {trialPlan && (
        <div className="bg-surface border border-line rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="text-[13.5px] font-semibold text-ink">
              Start with a {trialPlan.trialDays || 14}-day Free Trial — no payment card required
            </p>
            <p className="text-xs text-ink-secondary mt-0.5">
              Includes up to {trialPlan.quotas.maxEmployees} employees, {trialPlan.quotas.maxBranches} branches, and {trialPlan.quotas.monthlyAiCredits.toLocaleString()} trial AI credits. All business records stay preserved and exportable.
            </p>
          </div>
          {mode === 'marketing' && (
            <Button variant="secondary" size="sm" onClick={() => onSelectPlan(trialPlan, 'monthly', currency)}>
              Start free trial
            </Button>
          )}
        </div>
      )}

      {/* 4 Commercial Plan Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 items-stretch">
        {commercialPlans.map((plan) => {
          const price = getPlanPrice(plan, currency, interval);
          const isCurrent = currentPlanId === plan.id;
          const isRecommended = Boolean(plan.recommended);
          return (
            <div
              key={plan.id}
              className={`flex flex-col bg-surface rounded-xl border p-6 transition-colors ${
                isRecommended
                  ? 'border-accent ring-1 ring-accent/25 shadow-token-card'
                  : 'border-line hover:border-line-strong'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <h3 className="font-display text-[18px] font-semibold text-ink">{plan.name}</h3>
                {isRecommended && (
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] px-2 py-0.5 rounded bg-accent-soft text-accent whitespace-nowrap">
                    Recommended
                  </span>
                )}
                {isCurrent && !isRecommended && (
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] px-2 py-0.5 rounded bg-status-success-bg text-status-success whitespace-nowrap">
                    Current
                  </span>
                )}
              </div>

              <p className="text-xs text-ink-secondary min-h-[34px] leading-relaxed">{plan.description}</p>

              <div className="mt-5 pb-5 border-b border-line">
                {plan.pricing.isCustomContact ? (
                  <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-ink-muted mb-0.5">
                    Starting from
                  </p>
                ) : (
                  <p className="text-[11px] leading-none mb-0.5 invisible" aria-hidden="true">
                    Starting from
                  </p>
                )}
                <div className="flex items-baseline gap-1 whitespace-nowrap">
                  <span
                    className={`font-display font-semibold text-ink tabular-nums tracking-[-0.03em] leading-tight ${
                      currency === 'UGX' ? 'text-[22px]' : 'text-[28px]'
                    }`}
                  >
                    {formatMoney(price.unitMonthly, currency)}
                  </span>
                  <span className="text-xs text-ink-muted shrink-0">/mo</span>
                </div>
                <p className="text-[11.5px] text-ink-secondary mt-1 tabular-nums">
                  {interval === 'annual'
                    ? `Billed annually at ${formatMoney(price.billedTotal, currency)} (${plan.pricing.annualDiscountPct}% off)`
                    : 'Billed monthly · Cancel anytime'}
                </p>
                <p className="text-[11px] text-ink-muted mt-0.5">
                  Excludes applicable tax ({plan.pricing.taxRatePct}% default rate configured)
                </p>
              </div>

              {/* Transparent Numeric Quotas (never fake "unlimited") */}
              <div className="py-4 border-b border-line space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-ink-secondary">Employees</span>
                  <span className="font-mono font-medium text-ink tabular-nums">{plan.quotas.maxEmployees}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-secondary">Branches</span>
                  <span className="font-mono font-medium text-ink tabular-nums">{plan.quotas.maxBranches}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-secondary">Inventory SKUs</span>
                  <span className="font-mono font-medium text-ink tabular-nums">{plan.quotas.maxInventoryItems.toLocaleString()}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-secondary">Monthly AI credits</span>
                  <span className="font-mono font-medium text-ink tabular-nums">{plan.quotas.monthlyAiCredits.toLocaleString()}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-secondary">Document storage</span>
                  <span className="font-mono font-medium text-ink tabular-nums">{plan.quotas.storageGb.toLocaleString('en-US')} GB</span>
                </div>
              </div>

              <ul className="py-4 space-y-2 text-[12.5px] text-ink-secondary flex-1">
                {plan.highlights.map((h) => (
                  <li key={h} className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-status-success shrink-0 mt-0.5" />
                    <span>{h}</span>
                  </li>
                ))}
              </ul>

              <div className="pt-2">
                <Button
                  variant={isRecommended ? 'primary' : isCurrent ? 'secondary' : 'dark'}
                  className="w-full"
                  disabled={isCurrent}
                  onClick={() => onSelectPlan(plan, interval, currency)}
                >
                  {isCurrent
                    ? 'Current plan'
                    : plan.pricing.isCustomContact
                      ? 'Configure Enterprise'
                      : mode === 'marketing'
                        ? `Choose ${plan.name}`
                        : `Select ${plan.name}`}
                </Button>
                <p className="text-[11px] text-center text-ink-muted mt-2">{plan.supportTier}</p>
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-[11.5px] text-ink-muted text-center">
        Illustrative commercial pricing configured in the Super Administrator console. Final contract pricing, taxes, and quotas are confirmed at checkout before payment.
      </p>

      {/* Expandable Full Feature Comparison Table */}
      <div className="bg-surface border border-line rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={() => setCompareOpen((v) => !v)}
          className="w-full px-5 py-4 flex items-center justify-between text-left bg-secondary/50 hover:bg-secondary/80 transition-colors cursor-pointer"
        >
          <div>
            <h3 className="font-display text-[15px] font-semibold text-ink">Compare all features &amp; entitlements</h3>
            <p className="text-xs text-ink-secondary mt-0.5">Full plan-by-plan breakdown across core operations, analytics, AI, automation, and security</p>
          </div>
          {compareOpen ? <ChevronUp className="w-4 h-4 text-ink-secondary" /> : <ChevronDown className="w-4 h-4 text-ink-secondary" />}
        </button>

        {compareOpen && (
          <div className="overflow-x-auto border-t border-line">
            <table className="w-full text-xs">
              <thead className="bg-secondary/35 border-b border-line text-ink-secondary">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold min-w-[220px]">Capability</th>
                  {commercialPlans.map((p) => (
                    <th key={p.id} className="text-center px-3 py-3 font-semibold whitespace-nowrap">
                      {p.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {categories.map((cat) => (
                  <CategoryRows key={cat} category={cat} plans={commercialPlans} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Payment Security & Provider Status Notice */}
      <div className="grid md:grid-cols-2 gap-5">
        <div className="bg-surface border border-line rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 font-display text-[14px] font-semibold text-ink">
            <ShieldCheck className="w-4 h-4 text-status-success" />
            Secure Payment Processing
          </div>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Payments are processed server-side via Flutterwave supporting cards and eligible Ugandan mobile-money methods (UGX). Meridian BMS never stores raw card numbers or CVV codes, and activates subscriptions only after server-side transaction verification and webhook signature validation.
          </p>
          <p className="text-[11px] font-mono text-ink-muted pt-1">
            Gateway mode:{' '}
            {providerStatus?.flutterwaveConfigured
              ? `Flutterwave ${providerStatus.flutterwaveEnvironment}`
              : 'Sandbox setup mode (live FLW keys not configured)'}
            {' · '}Google Pay: {providerStatus?.googlePayEnabled ? 'Enabled' : 'Disabled pending merchant verification'}
          </p>
        </div>

        <div className="bg-surface border border-line rounded-xl p-5 space-y-2">
          <h3 className="font-display text-[14px] font-semibold text-ink">Data Ownership &amp; Export Guarantee</h3>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Basic security, record visibility, and CSV/JSON data exports never disappear if a trial expires or a subscription lapses. Paid plans unlock advanced automation, forecasting, multi-branch operations, and specialist AI capabilities—never hostage-locked business records.
          </p>
        </div>
      </div>

      {/* FAQ */}
      {mode === 'marketing' && (
        <div className="space-y-4 pt-2">
          <h3 className="font-display text-[22px] font-semibold text-ink">Billing &amp; subscription questions</h3>
          <div className="grid md:grid-cols-2 gap-4">
            {FAQS.map((faq) => (
              <div key={faq.q} className="bg-surface border border-line rounded-lg p-5">
                <h4 className="font-display text-[14px] font-semibold text-ink">{faq.q}</h4>
                <p className="text-xs text-ink-secondary mt-2 leading-relaxed">{faq.a}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function CategoryRows({ category, plans }: { category: string; plans: SubscriptionPlan[] }) {
  const items = FEATURE_CATALOG.filter((f) => f.category === category);
  return (
    <>
      <tr className="bg-secondary/40">
        <td colSpan={plans.length + 1} className="px-4 py-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-accent">
          {category}
        </td>
      </tr>
      {items.map((item) => (
        <tr key={item.key} className="hover:bg-secondary/25">
          <td className="px-4 py-2.5">
            <p className="font-medium text-ink">{item.label}</p>
            <p className="text-[11px] text-ink-muted">{item.description}</p>
          </td>
          {plans.map((p) => {
            const on = Boolean(p.features[item.key]);
            return (
              <td key={p.id} className="px-3 py-2.5 text-center">
                {on ? (
                  <Check className="w-4 h-4 text-status-success mx-auto" aria-label="Included" />
                ) : (
                  <span className="text-ink-muted" aria-label="Not included">—</span>
                )}
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}
