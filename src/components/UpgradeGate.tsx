import { ArrowUpRight, Lock } from 'lucide-react';
import { getMinimumPlanName, type FeatureKey, FEATURE_CATALOG, type PlanId } from '../lib/saas';
import { Button } from './ui';

export function UpgradeGate({
  featureKey,
  requiredPlan,
  customReason,
  onUpgrade,
  compact = false,
}: {
  featureKey: FeatureKey;
  requiredPlan?: PlanId;
  customReason?: string;
  onUpgrade: () => void;
  compact?: boolean;
}) {
  const meta = FEATURE_CATALOG.find((f) => f.key === featureKey);
  const tier = requiredPlan || meta?.minPlan || 'growth';
  const tierLabel = getMinimumPlanName(tier);

  if (compact) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg bg-accent-soft/65 border border-accent/30 text-xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <Lock className="w-4 h-4 text-accent shrink-0" />
          <p className="text-ink min-w-0">
            <span className="font-semibold">{meta?.label || featureKey}</span> requires the{' '}
            <span className="font-semibold text-accent">{tierLabel}</span> plan or higher.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={onUpgrade}>
          Upgrade plan
          <ArrowUpRight className="w-3.5 h-3.5" />
        </Button>
      </div>
    );
  }

  return (
    <div className="bg-surface border border-line rounded-xl p-8 sm:p-10 text-center max-w-2xl mx-auto">
      <div className="w-11 h-11 rounded-full bg-accent-soft text-accent flex items-center justify-center mx-auto mb-4">
        <Lock className="w-5 h-5" />
      </div>
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-accent mb-1.5">
        {tierLabel} Plan Feature
      </p>
      <h2 className="font-display text-[22px] font-semibold text-ink">
        {meta?.label || 'Premium Capability'}
      </h2>
      <p className="text-[14px] text-ink-secondary mt-2 leading-relaxed max-w-lg mx-auto">
        {customReason || meta?.description}
      </p>
      {meta?.benefit && (
        <p className="mt-3 text-[13px] text-ink bg-secondary/70 border border-line rounded-md px-4 py-2.5 inline-block">
          Benefit: {meta.benefit}
        </p>
      )}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Button variant="primary" onClick={onUpgrade}>
          View {tierLabel} Plan &amp; Upgrade
          <ArrowUpRight className="w-4 h-4" />
        </Button>
      </div>
      <p className="text-[11.5px] text-ink-muted mt-4">
        Your existing business records and exports remain accessible regardless of subscription tier.
      </p>
    </div>
  );
}
