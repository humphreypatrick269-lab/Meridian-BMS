import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import {
  calculateCheckoutTotal,
  computeSaasAnalytics,
  evaluateFeatureAccess,
  FEATURE_CATALOG,
  getAiCreditBalance,
  getAiCreditCost,
  getRequiredFeatureForAiRequest,
  isSubscriptionEntitledForPaidFeatures,
  PLAN_RANK,
  resolveEffectiveQuotas,
  type BillingInterval,
  type FeatureKey,
  type OrganizationSubscription,
  type PlanId,
  type SubscriptionInvoice,
  type SubscriptionPayment,
  type SupportedCurrency,
} from '../../src/lib/saas.ts';
import {
  getFlutterwaveRuntimeStatus,
  initiateFlutterwaveCheckout,
  isGooglePayEligible,
  refundFlutterwaveTransaction,
  verifyFlutterwaveTransaction,
  verifyFlutterwaveWebhookSignature,
} from './providers.ts';
import {
  appendSubscriptionAudit,
  defaultBillingRepo,
  loadSaasState,
  newId,
  nextInvoiceNumber,
  saveSaasState,
  withBillingTransaction,
  type SaasDatabaseState,
} from './store.ts';
import { getConfiguredProviders } from '../ai/provider.ts';
import {
  isValidEntityId,
  sanitizePublicError,
  SlidingWindowRateLimiter,
} from '../security.ts';

export const PLATFORM_ADMIN_EMAIL = 'humphreypatrick269@gmail.com';

export interface VerifiedServerUser {
  localId: string;
  email?: string;
  emailVerified?: boolean;
}

export interface FirebaseConfigLite {
  apiKey: string;
  projectId: string;
  databaseId: string;
}

type VerifyTokenFn = (
  authHeader: string | undefined,
) => Promise<{ user: VerifiedServerUser | null; reason?: string }>;

// Per-IP sliding window rate limiter for payment/webhook endpoints
const billingRateLimiter = new SlidingWindowRateLimiter();
function checkRateLimit(key: string, maxRequests = 60, windowMs = 60000): boolean {
  return billingRateLimiter.allow(key, maxRequests, windowMs);
}

export function isPlatformAdminUser(user: VerifiedServerUser | null): boolean {
  return Boolean(user?.emailVerified && user.email?.toLowerCase() === PLATFORM_ADMIN_EMAIL.toLowerCase());
}

/**
 * Verifies live organization membership & role directly against Firestore REST API
 * using the caller's own Bearer ID token (Firestore security rules remain enforced).
 */
async function fetchOrgMemberRole(
  cfg: FirebaseConfigLite,
  idToken: string,
  orgId: string,
  uid: string,
): Promise<{ ok: boolean; role?: string; status?: string; reason?: string }> {
  if (!cfg.projectId || !cfg.databaseId) {
    return { ok: false, reason: 'Firestore configuration missing on server.' };
  }
  const safeOrg = encodeURIComponent(orgId);
  const safeUid = encodeURIComponent(uid);
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId,
  )}/databases/${encodeURIComponent(cfg.databaseId)}/documents/organizations/${safeOrg}/members/${safeUid}`;
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(8000),
    });
    if (resp.status === 404 || resp.status === 403) {
      return { ok: false, reason: 'Not an active member of this organization.' };
    }
    if (!resp.ok) {
      return { ok: false, reason: `Membership check failed (HTTP ${resp.status}).` };
    }
    const doc = (await resp.json()) as {
      fields?: {
        role?: { stringValue?: string };
        status?: { stringValue?: string };
      };
    };
    const status = doc.fields?.status?.stringValue || 'active';
    const role = doc.fields?.role?.stringValue || 'employee';
    if (status !== 'active') {
      return { ok: false, reason: 'Organization membership is not active.' };
    }
    return { ok: true, role, status };
  } catch (err) {
    console.error('Membership verification error:', err instanceof Error ? err.message : String(err));
    return { ok: false, reason: 'Unable to verify organization membership.' };
  }
}

function addDaysIso(base: Date, days: number): string {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

function addBillingPeriodIso(base: Date, interval: BillingInterval): string {
  const d = new Date(base.getTime());
  if (interval === 'annual') {
    d.setUTCFullYear(d.getUTCFullYear() + 1);
  } else {
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return d.toISOString();
}

function ensureMonthlyReset(sub: OrganizationSubscription, now: Date = new Date()): boolean {
  if (!sub.aiCreditsResetAt || new Date(sub.aiCreditsResetAt).getTime() <= now.getTime()) {
    sub.aiCreditsUsedThisPeriod = 0;
    sub.aiCreditsResetAt = addBillingPeriodIso(now, 'monthly');
    return true;
  }
  return false;
}

function finalizeVerifiedPayment(params: {
  state: SaasDatabaseState;
  txRef: string;
  providerTxId?: string;
  amount: number;
  currency: string;
  paymentMethod: string;
  environment: 'sandbox' | 'production' | 'simulated_sandbox';
  actorUid: string;
  actorEmail: string;
}): { ok: boolean; duplicate?: boolean; reason?: string; invoice?: SubscriptionInvoice; payment?: SubscriptionPayment } {
  const { state, txRef, providerTxId, amount, currency, paymentMethod, environment, actorUid, actorEmail } = params;

  // Idempotency guard: never process the same txRef twice as successful
  const existingPaid = state.payments.find((p) => p.txRef === txRef && p.status === 'successful');
  if (existingPaid) {
    return { ok: true, duplicate: true, payment: existingPaid };
  }

  const attempt = state.paymentAttempts.find((a) => a.txRef === txRef);
  if (!attempt) {
    return { ok: false, reason: `Unknown transaction reference: ${txRef}.` };
  }

  if (attempt.currency.toUpperCase() !== currency.toUpperCase()) {
    return { ok: false, reason: `Currency mismatch: expected ${attempt.currency}, received ${currency}.` };
  }

  const tolerance = attempt.currency === 'UGX' ? 1 : 0.01;
  if (amount + tolerance < attempt.expectedAmount) {
    return {
      ok: false,
      reason: `Amount mismatch: expected ${attempt.expectedAmount} ${attempt.currency}, received ${amount} ${currency}.`,
    };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const sub = state.subscriptions[attempt.orgId];
  if (!sub) {
    return { ok: false, reason: 'Associated organization subscription not found.' };
  }

  const invoiceId = newId('inv');
  const invoiceNumber = nextInvoiceNumber(state);

  let invoice: SubscriptionInvoice;
  if (attempt.creditPackId) {
    const pack = state.aiCreditPacks.find((p) => p.id === attempt.creditPackId);
    if (!pack) return { ok: false, reason: 'AI credit pack not found.' };

    sub.addonCreditsRemaining = (sub.addonCreditsRemaining || 0) + pack.credits;
    sub.updatedAt = nowIso;

    const plan = state.plans.find((p) => p.id === sub.planId) || state.plans[0];
    const balanceAfter = getAiCreditBalance(plan, sub).remainingTotal;
    state.aiCreditTransactions.unshift({
      id: newId('aic'),
      orgId: sub.orgId,
      userId: actorUid,
      userEmail: actorEmail,
      feature: 'basic_ai',
      specialist: 'credit_pack',
      delta: pack.credits,
      balanceAfter,
      note: `Purchased ${pack.name} (${txRef})`,
      createdAt: nowIso,
    });

    invoice = {
      id: invoiceId,
      invoiceNumber,
      orgId: sub.orgId,
      orgName: sub.orgName,
      planId: sub.planId,
      kind: 'ai_credits',
      description: `AI Credit Pack — ${pack.name}`,
      currency: attempt.currency,
      subtotal: attempt.subtotal,
      discountAmount: attempt.discountAmount,
      prorationCredit: 0,
      taxAmount: attempt.taxAmount,
      taxRatePct: 0,
      total: attempt.expectedAmount,
      status: 'paid',
      paymentRef: txRef,
      paymentMethod,
      issuedAt: nowIso,
      paidAt: nowIso,
      dueDate: nowIso.slice(0, 10),
    };

    appendSubscriptionAudit(state, {
      orgId: sub.orgId,
      actorUid,
      actorEmail,
      action: 'ai_credits_purchased',
      summary: `Verified payment ${txRef}: granted ${pack.credits} AI credits (${attempt.expectedAmount} ${attempt.currency}).`,
    });
  } else {
    const targetPlanId = attempt.planId || sub.planId;
    const targetPlan = state.plans.find((p) => p.id === targetPlanId);
    if (!targetPlan) return { ok: false, reason: 'Target plan not found.' };

    const interval = attempt.billingInterval || sub.billingInterval || 'monthly';
    const isUpgrade = PLAN_RANK[targetPlanId] > PLAN_RANK[sub.planId];

    sub.planId = targetPlanId;
    sub.status = 'active';
    sub.billingInterval = interval;
    sub.currency = attempt.currency;
    sub.currentPeriodStart = nowIso;
    sub.currentPeriodEnd = addBillingPeriodIso(now, interval);
    sub.trialEndsAt = undefined;
    sub.gracePeriodEndsAt = undefined;
    sub.cancelAtPeriodEnd = false;
    sub.canceledAt = undefined;
    sub.pausedAt = undefined;
    sub.pendingDowngradePlanId = undefined;
    sub.pendingDowngradeInterval = undefined;
    sub.autoRenew = attempt.recurringConsent && attempt.paymentMethod === 'card';
    sub.paymentMethodType = attempt.paymentMethod;
    sub.paymentProvider = 'flutterwave';
    sub.aiCreditsUsedThisPeriod = 0;
    sub.aiCreditsResetAt = addBillingPeriodIso(now, 'monthly');
    sub.updatedAt = nowIso;

    if (attempt.couponCode) {
      sub.appliedCouponCode = attempt.couponCode;
      const coupon = state.coupons.find((c) => c.code.toUpperCase() === attempt.couponCode!.toUpperCase());
      if (coupon) coupon.redemptionsCount += 1;
    }

    invoice = {
      id: invoiceId,
      invoiceNumber,
      orgId: sub.orgId,
      orgName: sub.orgName,
      planId: targetPlanId,
      kind: isUpgrade ? 'upgrade' : 'subscription',
      description: `${targetPlan.name} Plan (${interval})`,
      currency: attempt.currency,
      subtotal: attempt.subtotal,
      discountAmount: attempt.discountAmount,
      prorationCredit: attempt.prorationCredit,
      taxAmount: attempt.taxAmount,
      taxRatePct: targetPlan.pricing.taxRatePct,
      total: attempt.expectedAmount,
      couponCode: attempt.couponCode,
      status: 'paid',
      paymentRef: txRef,
      paymentMethod,
      issuedAt: nowIso,
      paidAt: nowIso,
      dueDate: nowIso.slice(0, 10),
    };

    appendSubscriptionAudit(state, {
      orgId: sub.orgId,
      actorUid,
      actorEmail,
      action: isUpgrade ? 'plan_upgraded' : 'subscription_activated',
      summary: `Verified payment ${txRef}: activated ${targetPlan.name} (${interval}) for ${attempt.expectedAmount} ${attempt.currency}.`,
    });
  }

  const payment: SubscriptionPayment = {
    id: newId('pay'),
    orgId: sub.orgId,
    invoiceId,
    txRef,
    providerTxId,
    provider: 'flutterwave',
    environment,
    amount,
    currency: attempt.currency,
    paymentMethod,
    status: 'successful',
    verifiedOnServer: true,
    createdAt: attempt.createdAt,
    verifiedAt: nowIso,
  };

  attempt.status = 'verified';
  attempt.updatedAt = nowIso;
  state.invoices.unshift(invoice);
  state.payments.unshift(payment);
  saveSaasState(state);

  return { ok: true, invoice, payment };
}

/**
 * Enforces subscription status, feature entitlement, and AI credit metering for /api/ai/analyze.
 */
export async function enforceAndMeterAiRequest(params: {
  orgId: string | undefined;
  user: VerifiedServerUser;
  idToken: string;
  cfg: FirebaseConfigLite;
  specialist: string;
  mode: 'fast' | 'deep';
}): Promise<
  | {
      allowed: true;
      creditCost: number;
      creditsRemaining: number;
      planId: PlanId;
      deductedFromMonthly: number;
      deductedFromAddon: number;
    }
  | { allowed: false; status: number; error: string; requiredPlan?: PlanId; feature?: FeatureKey }
> {
  const { orgId, user, idToken, cfg, specialist, mode } = params;
  if (!orgId) {
    return {
      allowed: false,
      status: 400,
      error: 'Organization identifier (orgId) is required to validate subscription entitlement.',
    };
  }

  // Verify live organization membership unless platform admin
  if (!isPlatformAdminUser(user)) {
    const memberCheck = await fetchOrgMemberRole(cfg, idToken, orgId, user.localId);
    if (!memberCheck.ok) {
      return { allowed: false, status: 403, error: memberCheck.reason || 'Unauthorized organization access.' };
    }
  }

  const state = loadSaasState();
  const sub = state.subscriptions[orgId];
  if (!sub) {
    return {
      allowed: false,
      status: 402,
      error: 'No active subscription found for this organization. Start your 14-day Free Trial or select a plan under Subscription & Billing.',
    };
  }

  const now = new Date();
  ensureMonthlyReset(sub, now);

  const plan = state.plans.find((p) => p.id === sub.planId);
  if (!plan) {
    return { allowed: false, status: 402, error: 'Subscription plan configuration not found.' };
  }

  const requiredFeature = getRequiredFeatureForAiRequest(specialist, mode);
  const access = evaluateFeatureAccess({ subscription: sub, plan, feature: requiredFeature, now });
  if (!access.allowed) {
    return {
      allowed: false,
      status: 403,
      error: access.reason,
      requiredPlan: access.requiredPlan,
      feature: requiredFeature,
    };
  }

  const cost = getAiCreditCost({ specialist, mode });
  const balance = getAiCreditBalance(plan, sub);
  if (balance.remainingTotal < cost) {
    return {
      allowed: false,
      status: 402,
      error: `Insufficient AI credits (${balance.remainingTotal} remaining, ${cost} required). Purchase an AI Credit Pack or upgrade your plan.`,
      requiredPlan: access.requiredPlan,
      feature: requiredFeature,
    };
  }

  // Deduct from monthly allowance first, then addon pack credits
  const monthlyRemaining = Math.max(0, balance.monthlyAllowance - sub.aiCreditsUsedThisPeriod);
  let deductedFromMonthly = 0;
  let deductedFromAddon = 0;
  if (monthlyRemaining >= cost) {
    deductedFromMonthly = cost;
    sub.aiCreditsUsedThisPeriod += cost;
  } else {
    deductedFromMonthly = monthlyRemaining;
    deductedFromAddon = cost - monthlyRemaining;
    sub.aiCreditsUsedThisPeriod = balance.monthlyAllowance;
    sub.addonCreditsRemaining = Math.max(0, sub.addonCreditsRemaining - deductedFromAddon);
  }
  sub.updatedAt = now.toISOString();

  const updatedBalance = getAiCreditBalance(plan, sub);
  state.aiCreditTransactions.unshift({
    id: newId('aic'),
    orgId,
    userId: user.localId,
    userEmail: user.email || '',
    feature: requiredFeature === 'specialist_agents'
      ? 'specialist_agents'
      : requiredFeature === 'ai_report_generation'
        ? 'ai_report_generation'
        : requiredFeature === 'advanced_ai'
          ? 'advanced_ai'
          : 'basic_ai',
    specialist,
    delta: -cost,
    balanceAfter: updatedBalance.remainingTotal,
    note: `${specialist} (${mode}) analysis`,
    createdAt: now.toISOString(),
  });
  if (state.aiCreditTransactions.length > 5000) {
    state.aiCreditTransactions = state.aiCreditTransactions.slice(0, 5000);
  }
  saveSaasState(state);

  return {
    allowed: true,
    creditCost: cost,
    creditsRemaining: updatedBalance.remainingTotal,
    planId: sub.planId,
    deductedFromMonthly,
    deductedFromAddon,
  };
}

/**
 * Refunds deducted AI credits if the upstream AI provider call fails before returning a response.
 */
export function refundAiCreditsForFailure(params: {
  orgId: string;
  user: VerifiedServerUser;
  deductedFromMonthly: number;
  deductedFromAddon: number;
  reason: string;
}): void {
  const { orgId, user, deductedFromMonthly, deductedFromAddon, reason } = params;
  const totalRefund = deductedFromMonthly + deductedFromAddon;
  if (totalRefund <= 0) return;

  const state = loadSaasState();
  const sub = state.subscriptions[orgId];
  if (!sub) return;
  const plan = state.plans.find((p) => p.id === sub.planId);
  if (!plan) return;

  sub.aiCreditsUsedThisPeriod = Math.max(0, sub.aiCreditsUsedThisPeriod - deductedFromMonthly);
  sub.addonCreditsRemaining = (sub.addonCreditsRemaining || 0) + deductedFromAddon;
  sub.updatedAt = new Date().toISOString();

  const updatedBalance = getAiCreditBalance(plan, sub);
  state.aiCreditTransactions.unshift({
    id: newId('aic'),
    orgId,
    userId: user.localId,
    userEmail: user.email || '',
    feature: 'basic_ai',
    specialist: 'refund_on_error',
    delta: totalRefund,
    balanceAfter: updatedBalance.remainingTotal,
    note: `Auto-refund after analysis error: ${reason.slice(0, 120)}`,
    createdAt: sub.updatedAt,
  });
  saveSaasState(state);
}

// ---------- Validation Schemas ----------
const InitTrialSchema = z.object({
  orgId: z.string().min(1).max(128),
  orgName: z.string().min(1).max(140),
  currency: z.enum(['USD', 'UGX', 'EUR', 'GBP', 'KES']).optional().default('USD'),
});

const QuoteSchema = z.object({
  orgId: z.string().min(1).max(128),
  planId: z.enum(['starter', 'growth', 'business', 'enterprise']),
  interval: z.enum(['monthly', 'annual']),
  currency: z.enum(['USD', 'UGX', 'EUR', 'GBP', 'KES']),
  couponCode: z.string().max(40).optional(),
});

const CheckoutSchema = z.object({
  orgId: z.string().min(1).max(128),
  planId: z.enum(['starter', 'growth', 'business', 'enterprise']).optional(),
  creditPackId: z.string().max(60).optional(),
  interval: z.enum(['monthly', 'annual']).optional().default('monthly'),
  currency: z.enum(['USD', 'UGX', 'EUR', 'GBP', 'KES']),
  couponCode: z.string().max(40).optional(),
  paymentMethod: z.enum(['card', 'mobile_money', 'bank_transfer']).default('card'),
  recurringConsent: z.boolean().default(false),
  redirectUrl: z.string().url().max(500).optional(),
});

const VerifyPaymentSchema = z.object({
  orgId: z.string().min(1).max(128),
  txRef: z.string().min(4).max(128),
  providerTxId: z.string().max(128).optional(),
  sandboxOutcome: z.enum(['successful', 'failed']).optional(),
});

const DowngradeSchema = z.object({
  orgId: z.string().min(1).max(128),
  planId: z.enum(['starter', 'growth', 'business']),
  interval: z.enum(['monthly', 'annual']),
  immediate: z.boolean().optional().default(false),
});

const CancelSchema = z.object({
  orgId: z.string().min(1).max(128),
  immediate: z.boolean().optional().default(false),
  reason: z.string().max(300).optional(),
});

const BillingProfileSchema = z.object({
  orgId: z.string().min(1).max(128),
  billingEmail: z.string().email().max(200),
  legalName: z.string().min(1).max(160),
  address: z.string().max(300),
  country: z.string().min(2).max(80),
  taxId: z.string().max(60).optional(),
  preferredCurrency: z.enum(['USD', 'UGX', 'EUR', 'GBP', 'KES']),
});

const AlertRuleSchema = z.object({
  orgId: z.string().min(1).max(128),
  name: z.string().min(2).max(120),
  category: z.enum(['inventory', 'finance', 'sales', 'operations', 'anomaly', 'escalation']),
  channel: z.enum(['in_app', 'email', 'webhook']),
  thresholdSummary: z.string().min(2).max(200),
  schedule: z.enum(['realtime', 'daily', 'weekly']),
});

export function createBillingRouter(
  verifyToken: VerifyTokenFn,
  cfg: FirebaseConfigLite,
) {
  const router = express.Router();

  // Express 4 does not catch rejected promises returned by async route handlers.
  const asyncHandler =
    (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(fn(req, res, next)).catch(next);
    };

  async function requireAuth(req: Request, res: Response): Promise<{ user: VerifiedServerUser; idToken: string } | null> {
    const authHeader = req.headers.authorization;
    const { user, reason } = await verifyToken(authHeader);
    if (!user || !authHeader) {
      res.status(401).json({ error: reason || 'Authentication required.' });
      return null;
    }
    return { user, idToken: authHeader.slice(7).trim() };
  }

  async function requireOrgAccess(
    req: Request,
    res: Response,
    orgId: string,
    requireAdmin = false,
  ): Promise<{ user: VerifiedServerUser; idToken: string; isPlatformAdmin: boolean } | null> {
    const authRes = await requireAuth(req, res);
    if (!authRes) return null;
    if (!isValidEntityId(orgId)) {
      res.status(400).json({ error: 'Invalid organization identifier format.' });
      return null;
    }
    const { user, idToken } = authRes;
    const platformAdmin = isPlatformAdminUser(user);
    if (platformAdmin) {
      return { user, idToken, isPlatformAdmin: true };
    }
    const mem = await fetchOrgMemberRole(cfg, idToken, orgId, user.localId);
    if (!mem.ok) {
      res.status(403).json({ error: mem.reason || 'Organization access denied.' });
      return null;
    }
    if (requireAdmin && mem.role !== 'admin') {
      res.status(403).json({ error: 'Only an organization Administrator or billing owner can perform this action.' });
      return null;
    }
    return { user, idToken, isPlatformAdmin: false };
  }

  async function requirePlatformAdmin(req: Request, res: Response): Promise<VerifiedServerUser | null> {
    const authRes = await requireAuth(req, res);
    if (!authRes) return null;
    if (!isPlatformAdminUser(authRes.user)) {
      res.status(403).json({ error: 'Platform Super Administrator access required.' });
      return null;
    }
    return authRes.user;
  }

  // ---------- Public Catalog & Provider Readiness ----------
  router.get('/billing/catalog', (_req, res) => {
    const state = loadSaasState();
    const runtime = getFlutterwaveRuntimeStatus();
    const gpay = isGooglePayEligible(state.providerConfig);
    res.json({
      plans: state.plans.filter((p) => !p.archived).sort((a, b) => a.sortOrder - b.sortOrder),
      features: FEATURE_CATALOG,
      aiCreditPacks: state.aiCreditPacks.filter((p) => p.enabled),
      addons: state.addons.filter((a) => a.enabled),
      providerStatus: {
        flutterwaveEnabled: state.providerConfig.flutterwaveEnabled,
        flutterwaveConfigured: runtime.configured,
        flutterwaveEnvironment: runtime.configured ? runtime.environment : 'simulated_sandbox',
        webhookConfigured: runtime.webhookConfigured,
        ugandaMobileMoneyEnabled: state.providerConfig.ugandaMobileMoneyEnabled,
        googlePayEnabled: gpay.enabled,
        googlePayReason: gpay.reason,
        aiCreditPacksEnabled: state.providerConfig.aiCreditPacksEnabled,
        gracePeriodDays: state.providerConfig.gracePeriodDays,
      },
    });
  });

  // ---------- Organization Subscription State ----------
  router.get('/billing/subscription/:orgId', asyncHandler(async (req, res) => {
    const orgId = String(req.params.orgId || '').trim();
    const authCtx = await requireOrgAccess(req, res, orgId, false);
    if (!authCtx) return;

    const state = loadSaasState();
    const sub = state.subscriptions[orgId] || null;
    if (sub) {
      const reset = ensureMonthlyReset(sub);
      if (reset) saveSaasState(state);
    }
    const plan = sub ? state.plans.find((p) => p.id === sub.planId) || null : null;
    const entitlementState = isSubscriptionEntitledForPaidFeatures(sub);
    const quotas = sub && plan ? resolveEffectiveQuotas(plan, sub) : null;
    const aiBalance = sub && plan ? getAiCreditBalance(plan, sub) : null;

    const featureAccess: Record<string, ReturnType<typeof evaluateFeatureAccess>> = {};
    for (const f of FEATURE_CATALOG) {
      featureAccess[f.key] = evaluateFeatureAccess({
        subscription: sub,
        plan,
        feature: f.key,
      });
    }

    res.json({
      subscription: sub,
      plan,
      entitlementState,
      quotas,
      aiBalance,
      featureAccess,
      billingProfile: state.billingProfiles[orgId] || null,
      invoices: state.invoices.filter((i) => i.orgId === orgId),
      payments: state.payments.filter((p) => p.orgId === orgId),
      aiTransactions: state.aiCreditTransactions.filter((t) => t.orgId === orgId).slice(0, 150),
      alertRules: state.alertRules.filter((r) => r.orgId === orgId),
      auditLogs: state.auditLogs.filter((a) => a.orgId === orgId).slice(0, 60),
      isPlatformAdmin: authCtx.isPlatformAdmin,
    });
  }));

  // ---------- Initialize 14-Day Free Trial (No Card Required) ----------
  router.post('/billing/organizations/init-trial', asyncHandler(async (req, res) => {
    if (!(await requireAuth(req, res))) return;
    const parsed = InitTrialSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid trial initialization request.' });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;

    const state = loadSaasState();
    if (state.subscriptions[parsed.data.orgId]) {
      res.json({ subscription: state.subscriptions[parsed.data.orgId], created: false });
      return;
    }

    const trialPlan = state.plans.find((p) => p.id === 'trial') || state.plans[0];
    const now = new Date();
    const trialDays = Math.max(1, trialPlan.trialDays || 14);
    const trialEnd = addDaysIso(now, trialDays);
    const nowIso = now.toISOString();

    const sub: OrganizationSubscription = {
      orgId: parsed.data.orgId,
      orgName: parsed.data.orgName,
      ownerUid: authCtx.user.localId,
      ownerEmail: authCtx.user.email || '',
      planId: 'trial',
      status: 'trialing',
      billingInterval: 'monthly',
      currency: parsed.data.currency,
      currentPeriodStart: nowIso,
      currentPeriodEnd: trialEnd,
      trialEndsAt: trialEnd,
      cancelAtPeriodEnd: false,
      autoRenew: false,
      paymentMethodType: 'none',
      paymentProvider: 'none',
      addonCreditsRemaining: 0,
      aiCreditsUsedThisPeriod: 0,
      aiCreditsResetAt: addBillingPeriodIso(now, 'monthly'),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    state.subscriptions[parsed.data.orgId] = sub;
    if (!state.billingProfiles[parsed.data.orgId]) {
      state.billingProfiles[parsed.data.orgId] = {
        orgId: parsed.data.orgId,
        billingEmail: authCtx.user.email || '',
        legalName: parsed.data.orgName,
        address: '',
        country: parsed.data.currency === 'UGX' ? 'UG' : 'US',
        preferredCurrency: parsed.data.currency,
        updatedAt: nowIso,
      };
    }

    appendSubscriptionAudit(state, {
      orgId: parsed.data.orgId,
      actorUid: authCtx.user.localId,
      actorEmail: authCtx.user.email || '',
      action: 'trial_started',
      summary: `Started ${trialDays}-day Free Trial (no payment card required).`,
    });
    saveSaasState(state);

    res.status(201).json({ subscription: sub, created: true });
  }));

  // ---------- Server-side Checkout Quote (Tax, Coupon, Proration) ----------
  router.post('/billing/quote', asyncHandler(async (req, res) => {
    if (!(await requireAuth(req, res))) return;
    const parsed = QuoteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid quote request.' });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, false);
    if (!authCtx) return;

    const state = loadSaasState();
    const targetPlan = state.plans.find((p) => p.id === parsed.data.planId && !p.archived);
    if (!targetPlan) {
      res.status(404).json({ error: 'Requested plan not found.' });
      return;
    }
    const currentSub = state.subscriptions[parsed.data.orgId] || null;
    const currentPlan = currentSub ? state.plans.find((p) => p.id === currentSub.planId) || null : null;
    const coupon = parsed.data.couponCode
      ? state.coupons.find((c) => c.code.toUpperCase() === parsed.data.couponCode!.trim().toUpperCase()) || null
      : null;

    const quote = calculateCheckoutTotal({
      plan: targetPlan,
      currency: parsed.data.currency,
      interval: parsed.data.interval,
      coupon,
      currentSubscription: currentSub,
      currentPlan,
    });

    res.json({
      planId: targetPlan.id,
      planName: targetPlan.name,
      interval: parsed.data.interval,
      currency: parsed.data.currency,
      ...quote,
      couponNotFound: Boolean(parsed.data.couponCode && !coupon),
    });
  }));

  // ---------- Initiate Secure Payment Checkout ----------
  router.post('/billing/checkout/initiate', asyncHandler(async (req, res) => {
    if (!checkRateLimit(`checkout_${req.ip}`, 30, 60000)) {
      res.status(429).json({ error: 'Too many checkout requests. Please wait a moment.' });
      return;
    }
    if (!(await requireAuth(req, res))) return;
    const parsed = CheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid checkout parameters.' });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;

    const state = loadSaasState();
    if (!state.providerConfig.flutterwaveEnabled) {
      res.status(503).json({ error: 'Payments are temporarily paused by the platform administrator.' });
      return;
    }
    const sub = state.subscriptions[parsed.data.orgId];
    if (!sub) {
      res.status(400).json({ error: 'Initialize your organization subscription before checkout.' });
      return;
    }

    if (!parsed.data.planId && !parsed.data.creditPackId) {
      res.status(400).json({ error: 'Specify either a planId or a creditPackId.' });
      return;
    }

    let expectedAmount = 0;
    let subtotal = 0;
    let discountAmount = 0;
    let prorationCredit = 0;
    let taxAmount = 0;
    let description = '';
    let validCouponCode: string | undefined;

    if (parsed.data.creditPackId) {
      if (!state.providerConfig.aiCreditPacksEnabled) {
        res.status(403).json({ error: 'AI credit pack purchases are currently disabled by the platform administrator.' });
        return;
      }
      const pack = state.aiCreditPacks.find((p) => p.id === parsed.data.creditPackId && p.enabled);
      if (!pack) {
        res.status(404).json({ error: 'AI credit pack not found.' });
        return;
      }
      subtotal = pack.prices[parsed.data.currency] ?? pack.prices.USD;
      expectedAmount = subtotal;
      description = `Meridian BMS ${pack.name}`;
    } else if (parsed.data.planId) {
      const targetPlan = state.plans.find((p) => p.id === parsed.data.planId && !p.archived);
      if (!targetPlan) {
        res.status(404).json({ error: 'Selected plan not found.' });
        return;
      }
      if (parsed.data.paymentMethod === 'card' && !parsed.data.recurringConsent) {
        res.status(400).json({ error: 'Explicit recurring billing consent is required for card subscriptions.' });
        return;
      }
      const currentPlan = state.plans.find((p) => p.id === sub.planId) || null;
      const coupon = parsed.data.couponCode
        ? state.coupons.find((c) => c.code.toUpperCase() === parsed.data.couponCode!.trim().toUpperCase()) || null
        : null;
      const quote = calculateCheckoutTotal({
        plan: targetPlan,
        currency: parsed.data.currency,
        interval: parsed.data.interval,
        coupon,
        currentSubscription: sub,
        currentPlan,
      });
      subtotal = quote.subtotal;
      discountAmount = quote.discountAmount;
      prorationCredit = quote.prorationCredit;
      taxAmount = quote.taxAmount;
      expectedAmount = quote.total;
      if (quote.couponValid && coupon) validCouponCode = coupon.code;
      description = `Meridian BMS ${targetPlan.name} (${parsed.data.interval})`;
    }

    if (parsed.data.paymentMethod === 'mobile_money') {
      if (parsed.data.currency !== 'UGX') {
        res.status(400).json({ error: 'Uganda Mobile Money is only available for UGX payments. Switch currency to UGX or choose Card / Bank Transfer.' });
        return;
      }
      if (!state.providerConfig.ugandaMobileMoneyEnabled) {
        res.status(403).json({ error: 'Uganda Mobile Money is currently disabled by the platform administrator.' });
        return;
      }
    }

    const txRef = `MBMS-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const paymentOptions =
      parsed.data.paymentMethod === 'mobile_money'
        ? 'mobilemoneyuganda'
        : parsed.data.paymentMethod === 'bank_transfer'
          ? 'banktransfer'
          : 'card';

    let redirectBase = process.env.APP_URL || 'http://localhost:3000';
    if (parsed.data.redirectUrl) {
      try {
        const parsedRedirect = new URL(parsed.data.redirectUrl);
        if (parsedRedirect.protocol === 'https:' || parsedRedirect.protocol === 'http:') {
          redirectBase = parsedRedirect.toString();
        }
      } catch {
        // Fallback to APP_URL
      }
    }

    let initResult;
    try {
      initResult = await initiateFlutterwaveCheckout({
        txRef,
        amount: expectedAmount,
        currency: parsed.data.currency,
        customerEmail: state.billingProfiles[parsed.data.orgId]?.billingEmail || authCtx.user.email || '',
        customerName: sub.orgName,
        title: 'Meridian BMS Subscription',
        description,
        redirectUrl: redirectBase,
        paymentOptions,
        meta: {
          orgId: parsed.data.orgId,
          planId: parsed.data.planId || '',
          creditPackId: parsed.data.creditPackId || '',
          interval: parsed.data.interval,
        },
      });
    } catch (err) {
      const message = sanitizePublicError(err, 'Unable to reach Flutterwave checkout.');
      console.error('Checkout initiation failed:', message);
      res.status(502).json({ error: message });
      return;
    }

    const nowIso = new Date().toISOString();
    const attemptEnv: 'sandbox' | 'production' | 'simulated_sandbox' =
      initResult.mode === 'flutterwave_live'
        ? 'production'
        : initResult.mode === 'flutterwave_sandbox'
          ? 'sandbox'
          : 'simulated_sandbox';

    state.paymentAttempts.unshift({
      id: newId('att'),
      txRef,
      orgId: parsed.data.orgId,
      planId: parsed.data.planId,
      creditPackId: parsed.data.creditPackId,
      billingInterval: parsed.data.interval,
      currency: parsed.data.currency,
      expectedAmount,
      subtotal,
      discountAmount,
      prorationCredit,
      taxAmount,
      couponCode: validCouponCode,
      paymentMethod: parsed.data.paymentMethod,
      recurringConsent: parsed.data.recurringConsent,
      status: 'initiated',
      provider: 'flutterwave',
      environment: attemptEnv,
      initiatedByUid: authCtx.user.localId,
      initiatedByEmail: authCtx.user.email || '',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    saveSaasState(state);

    res.status(201).json({
      txRef,
      expectedAmount,
      currency: parsed.data.currency,
      mode: initResult.mode,
      checkoutUrl: initResult.checkoutUrl,
      message: initResult.message,
      subtotal,
      discountAmount,
      prorationCredit,
      taxAmount,
      recurringNotice:
        parsed.data.paymentMethod === 'card'
          ? 'Auto-renewal enabled upon successful payment verification.'
          : 'Manual renewal applies for mobile money / bank transfer payments.',
    });
  }));

  // ---------- Server-side Payment Verification ----------
  router.post('/billing/payments/verify', asyncHandler(async (req, res) => {
    if (!(await requireAuth(req, res))) return;
    const parsed = VerifyPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payment verification payload.' });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;

    const state = loadSaasState();
    const attempt = state.paymentAttempts.find((a) => a.txRef === parsed.data.txRef);
    if (!attempt || attempt.orgId !== parsed.data.orgId) {
      res.status(404).json({ error: 'Payment attempt not found for this organization.' });
      return;
    }

    const runtime = getFlutterwaveRuntimeStatus();

    // Never allow simulated confirmation when live Flutterwave credentials are configured!
    if (attempt.environment !== 'simulated_sandbox' && runtime.configured) {
      let verified;
      try {
        verified = await verifyFlutterwaveTransaction({
          txRef: attempt.txRef,
          providerTxId: parsed.data.providerTxId,
        });
      } catch (err) {
        const message = sanitizePublicError(err, 'Unable to verify transaction with Flutterwave.');
        console.error('Payment verification upstream error:', message);
        res.status(502).json({ error: message });
        return;
      }
      if (!verified.verified) {
        if (verified.status === 'failed') {
          attempt.status = 'failed';
          attempt.updatedAt = new Date().toISOString();
          state.payments.unshift({
            id: newId('pay'),
            orgId: attempt.orgId,
            invoiceId: '',
            txRef: attempt.txRef,
            providerTxId: verified.providerTxId,
            provider: 'flutterwave',
            environment: attempt.environment,
            amount: verified.amount || attempt.expectedAmount,
            currency: attempt.currency,
            paymentMethod: verified.paymentType || attempt.paymentMethod,
            status: 'failed',
            verifiedOnServer: true,
            createdAt: attempt.createdAt,
            failureReason: verified.reason || 'Payment was not confirmed successful by Flutterwave.',
          });
          saveSaasState(state);
        }
        res.status(400).json({ error: verified.reason || 'Transaction could not be verified as successful.' });
        return;
      }

      const result = finalizeVerifiedPayment({
        state,
        txRef: verified.txRef,
        providerTxId: verified.providerTxId,
        amount: verified.amount,
        currency: verified.currency,
        paymentMethod: verified.paymentType || attempt.paymentMethod,
        environment: attempt.environment,
        actorUid: authCtx.user.localId,
        actorEmail: authCtx.user.email || '',
      });
      if (!result.ok) {
        res.status(400).json({ error: result.reason });
        return;
      }
      res.json({ verified: true, duplicate: Boolean(result.duplicate), invoice: result.invoice, payment: result.payment });
      return;
    }

    // Explicit simulated sandbox testing path (only active when FLW_SECRET_KEY is not set)
    if (attempt.environment !== 'simulated_sandbox') {
      res.status(503).json({ error: 'Flutterwave credentials are required to verify this transaction.' });
      return;
    }

    if (parsed.data.sandboxOutcome === 'failed') {
      const nowIso = new Date().toISOString();
      attempt.status = 'failed';
      attempt.updatedAt = nowIso;
      const sub = state.subscriptions[attempt.orgId];
      if (sub && sub.status === 'active') {
        sub.status = 'past_due';
        sub.gracePeriodEndsAt = addDaysIso(new Date(), state.providerConfig.gracePeriodDays || 7);
        sub.updatedAt = nowIso;
      }
      state.payments.unshift({
        id: newId('pay'),
        orgId: attempt.orgId,
        invoiceId: '',
        txRef: attempt.txRef,
        provider: 'flutterwave',
        environment: 'simulated_sandbox',
        amount: attempt.expectedAmount,
        currency: attempt.currency,
        paymentMethod: attempt.paymentMethod,
        status: 'failed',
        verifiedOnServer: true,
        createdAt: attempt.createdAt,
        failureReason: 'Simulated sandbox payment failure.',
      });
      appendSubscriptionAudit(state, {
        orgId: attempt.orgId,
        actorUid: authCtx.user.localId,
        actorEmail: authCtx.user.email || '',
        action: 'payment_failed_simulated',
        summary: `Simulated failed payment ${attempt.txRef}.`,
      });
      saveSaasState(state);
      res.status(402).json({ verified: false, error: 'Payment declined in sandbox simulation. Subscription moved to Past Due if previously active.' });
      return;
    }

    const result = finalizeVerifiedPayment({
      state,
      txRef: attempt.txRef,
      providerTxId: `sim_tx_${Date.now()}`,
      amount: attempt.expectedAmount,
      currency: attempt.currency,
      paymentMethod: attempt.paymentMethod,
      environment: 'simulated_sandbox',
      actorUid: authCtx.user.localId,
      actorEmail: authCtx.user.email || '',
    });
    if (!result.ok) {
      res.status(400).json({ error: result.reason });
      return;
    }
    res.json({
      verified: true,
      simulated: true,
      duplicate: Boolean(result.duplicate),
      invoice: result.invoice,
      payment: result.payment,
    });
  }));

  // ---------- Flutterwave Webhook Receiver (Signature-Verified & Idempotent) ----------
  router.post('/billing/webhooks/flutterwave', asyncHandler(async (req, res) => {
    if (!checkRateLimit(`webhook_${req.ip}`, 120, 60000)) {
      res.status(429).json({ error: 'Rate limit exceeded.' });
      return;
    }
    const sigHeader = req.header('verif-hash');
    const signatureValid = verifyFlutterwaveWebhookSignature(sigHeader);
    const body = (req.body || {}) as {
      event?: string;
      data?: {
        id?: number | string;
        tx_ref?: string;
        status?: string;
        amount?: number;
        currency?: string;
        payment_type?: string;
      };
    };

    const txRef = String(body.data?.tx_ref || 'unknown');
    const eventType = String(body.event || 'charge.completed');
    const eventId = `${eventType}:${txRef}:${String(body.data?.id || '')}`;
    const state = loadSaasState();

    if (!signatureValid) {
      state.webhookEvents.unshift({
        id: newId('wh'),
        eventId,
        provider: 'flutterwave',
        txRef,
        eventType,
        signatureValid: false,
        processedStatus: 'rejected',
        summary: 'Rejected webhook: invalid or missing verif-hash signature.',
        receivedAt: new Date().toISOString(),
      });
      saveSaasState(state);
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    // Idempotency guard on duplicate event deliveries
    if (state.webhookEvents.some((e) => e.eventId === eventId && e.processedStatus === 'processed')) {
      state.webhookEvents.unshift({
        id: newId('wh'),
        eventId,
        provider: 'flutterwave',
        txRef,
        eventType,
        signatureValid: true,
        processedStatus: 'duplicate_ignored',
        summary: `Ignored duplicate webhook delivery for ${txRef}.`,
        receivedAt: new Date().toISOString(),
      });
      saveSaasState(state);
      res.json({ received: true, duplicate: true });
      return;
    }

    let verified;
    try {
      verified = await verifyFlutterwaveTransaction({
        txRef,
        providerTxId: body.data?.id !== undefined ? String(body.data.id) : undefined,
      });
    } catch (err) {
      const message = sanitizePublicError(err, 'Unable to reach Flutterwave verification API.');
      state.webhookEvents.unshift({
        id: newId('wh'),
        eventId,
        provider: 'flutterwave',
        txRef,
        eventType,
        signatureValid: true,
        processedStatus: 'error',
        summary: message.slice(0, 200),
        receivedAt: new Date().toISOString(),
      });
      saveSaasState(state);
      res.status(502).json({ received: true, verified: false, error: message });
      return;
    }

    if (!verified.verified) {
      state.webhookEvents.unshift({
        id: newId('wh'),
        eventId,
        provider: 'flutterwave',
        txRef,
        eventType,
        signatureValid: true,
        processedStatus: 'error',
        summary: verified.reason || `Transaction status ${verified.status}.`,
        receivedAt: new Date().toISOString(),
      });
      saveSaasState(state);
      res.status(200).json({ received: true, verified: false });
      return;
    }

    const result = finalizeVerifiedPayment({
      state,
      txRef: verified.txRef,
      providerTxId: verified.providerTxId,
      amount: verified.amount,
      currency: verified.currency,
      paymentMethod: verified.paymentType || 'card',
      environment: getFlutterwaveRuntimeStatus().environment,
      actorUid: 'webhook_flutterwave',
      actorEmail: 'webhook@flutterwave',
    });

    state.webhookEvents.unshift({
      id: newId('wh'),
      eventId,
      provider: 'flutterwave',
      txRef,
      eventType,
      signatureValid: true,
      processedStatus: result.duplicate ? 'duplicate_ignored' : result.ok ? 'processed' : 'error',
      summary: result.duplicate ? 'Already reconciled.' : result.ok ? 'Verified & activated entitlement.' : result.reason || 'Reconciliation error.',
      receivedAt: new Date().toISOString(),
    });
    saveSaasState(state);

    res.status(200).json({ received: true, verified: result.ok, duplicate: Boolean(result.duplicate) });
  }));

  // ---------- Plan Downgrade ----------
  router.post('/billing/subscription/downgrade', asyncHandler(async (req, res) => {
    if (!(await requireAuth(req, res))) return;
    const parsed = DowngradeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid downgrade request.' });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;

    const state = loadSaasState();
    const sub = state.subscriptions[parsed.data.orgId];
    if (!sub) {
      res.status(404).json({ error: 'Subscription not found.' });
      return;
    }

    const targetPlan = state.plans.find((p) => p.id === parsed.data.planId);
    if (!targetPlan) {
      res.status(404).json({ error: 'Target plan not found.' });
      return;
    }

    if (parsed.data.immediate) {
      sub.planId = parsed.data.planId;
      sub.billingInterval = parsed.data.interval;
      sub.pendingDowngradePlanId = undefined;
      sub.pendingDowngradeInterval = undefined;
    } else {
      sub.pendingDowngradePlanId = parsed.data.planId;
      sub.pendingDowngradeInterval = parsed.data.interval;
    }
    sub.updatedAt = new Date().toISOString();

    appendSubscriptionAudit(state, {
      orgId: sub.orgId,
      actorUid: authCtx.user.localId,
      actorEmail: authCtx.user.email || '',
      action: 'plan_downgrade_scheduled',
      summary: parsed.data.immediate
        ? `Immediate downgrade applied to ${targetPlan.name}. Existing business records preserved.`
        : `Scheduled downgrade to ${targetPlan.name} (${parsed.data.interval}) at period end (${sub.currentPeriodEnd?.slice(0, 10) || 'end of term'}).`,
    });
    saveSaasState(state);

    res.json({ subscription: sub });
  }));

  // ---------- Subscription Cancellation ----------
  router.post('/billing/subscription/cancel', asyncHandler(async (req, res) => {
    if (!(await requireAuth(req, res))) return;
    const parsed = CancelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid cancellation request.' });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;

    const state = loadSaasState();
    const sub = state.subscriptions[parsed.data.orgId];
    if (!sub) {
      res.status(404).json({ error: 'Subscription not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    sub.status = 'canceled';
    sub.autoRenew = false;
    sub.canceledAt = nowIso;
    sub.cancelAtPeriodEnd = !parsed.data.immediate;
    if (parsed.data.immediate) {
      sub.currentPeriodEnd = nowIso;
    }
    sub.updatedAt = nowIso;

    appendSubscriptionAudit(state, {
      orgId: sub.orgId,
      actorUid: authCtx.user.localId,
      actorEmail: authCtx.user.email || '',
      action: 'subscription_canceled',
      summary: parsed.data.immediate
        ? `Canceled immediately. Records remain preserved for read & export. ${parsed.data.reason || ''}`
        : `Canceled at end of paid period (${sub.currentPeriodEnd?.slice(0, 10) || 'end of term'}). Auto-renewal stopped. ${parsed.data.reason || ''}`,
    });
    saveSaasState(state);

    res.json({ subscription: sub });
  }));

  // ---------- Billing Profile ----------
  router.put('/billing/profile', asyncHandler(async (req, res) => {
    if (!(await requireAuth(req, res))) return;
    const parsed = BillingProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid billing profile fields.' });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;

    const state = loadSaasState();
    const profile = {
      ...parsed.data,
      updatedAt: new Date().toISOString(),
    };
    state.billingProfiles[parsed.data.orgId] = profile;
    appendSubscriptionAudit(state, {
      orgId: parsed.data.orgId,
      actorUid: authCtx.user.localId,
      actorEmail: authCtx.user.email || '',
      action: 'billing_profile_updated',
      summary: `Updated billing email (${profile.billingEmail}) and preferred currency (${profile.preferredCurrency}).`,
    });
    saveSaasState(state);
    res.json({ billingProfile: profile });
  }));

  // ---------- Subscription-Gated Alert Rules ----------
  router.post('/billing/alerts', asyncHandler(async (req, res) => {
    if (!(await requireAuth(req, res))) return;
    const parsed = AlertRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid alert rule payload.' });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, true);
    if (!authCtx) return;

    const state = loadSaasState();
    const sub = state.subscriptions[parsed.data.orgId];
    const plan = sub ? state.plans.find((p) => p.id === sub.planId) : null;

    const requiredFeature: FeatureKey =
      parsed.data.channel === 'webhook'
        ? 'webhook_alerts'
        : parsed.data.category === 'anomaly'
          ? 'anomaly_detection'
          : 'custom_alerts';

    const access = evaluateFeatureAccess({ subscription: sub, plan, feature: requiredFeature });
    if (!access.allowed) {
      res.status(403).json({ error: access.reason, requiredPlan: access.requiredPlan });
      return;
    }

    const rule = {
      id: newId('alrt'),
      ...parsed.data,
      enabled: true,
      requiredFeature,
      createdAt: new Date().toISOString(),
    };
    state.alertRules.unshift(rule);
    saveSaasState(state);
    res.status(201).json({ alertRule: rule });
  }));

  // ---------- Super Administrator Commercial Console ----------
  router.get('/admin/saas/overview', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    const subs = Object.values(state.subscriptions);
    const analytics = computeSaasAnalytics({
      subscriptions: subs,
      payments: state.payments,
      plans: state.plans,
      aiTransactions: state.aiCreditTransactions,
    });
    const runtime = getFlutterwaveRuntimeStatus();
    res.json({
      analytics,
      plans: state.plans,
      aiCreditPacks: state.aiCreditPacks,
      addons: state.addons,
      providerConfig: state.providerConfig,
      providerRuntime: runtime,
      subscriptions: subs,
      invoices: state.invoices.slice(0, 100),
      payments: state.payments.slice(0, 100),
      webhookEvents: state.webhookEvents.slice(0, 100),
      coupons: state.coupons,
      refunds: state.refunds,
      auditLogs: state.auditLogs.slice(0, 150),
      storageStatus: defaultBillingRepo.getStatus(),
      backupsMeta: state.backupsMeta,
      supportRequests: state.supportRequests.slice(0, 100),
      aiProviders: getConfiguredProviders(),
    });
  }));

  router.put('/admin/saas/plans/:planId', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    const idx = state.plans.findIndex((p) => p.id === req.params.planId);
    if (idx === -1) {
      res.status(404).json({ error: 'Plan not found.' });
      return;
    }
    const patch = req.body as Partial<typeof state.plans[number]>;
    const existing = state.plans[idx];
    state.plans[idx] = {
      ...existing,
      name: typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim().slice(0, 60) : existing.name,
      tagline: typeof patch.tagline === 'string' ? patch.tagline.slice(0, 120) : existing.tagline,
      description: typeof patch.description === 'string' ? patch.description.slice(0, 400) : existing.description,
      archived: typeof patch.archived === 'boolean' ? patch.archived : existing.archived,
      pricing: patch.pricing
        ? {
            monthly: { ...existing.pricing.monthly, ...(patch.pricing.monthly || {}) },
            annualDiscountPct: Number.isFinite(patch.pricing.annualDiscountPct)
              ? Math.max(0, Math.min(60, Number(patch.pricing.annualDiscountPct)))
              : existing.pricing.annualDiscountPct,
            taxRatePct: Number.isFinite(patch.pricing.taxRatePct)
              ? Math.max(0, Math.min(50, Number(patch.pricing.taxRatePct)))
              : existing.pricing.taxRatePct,
            isCustomContact:
              typeof patch.pricing.isCustomContact === 'boolean'
                ? patch.pricing.isCustomContact
                : existing.pricing.isCustomContact,
          }
        : existing.pricing,
      quotas: patch.quotas ? { ...existing.quotas, ...patch.quotas } : existing.quotas,
      features: patch.features ? { ...existing.features, ...patch.features } : existing.features,
    };
    appendSubscriptionAudit(state, {
      orgId: 'platform',
      actorUid: user.localId,
      actorEmail: user.email || '',
      action: 'admin_plan_updated',
      summary: `Updated plan configuration for ${state.plans[idx].name}.`,
    });
    saveSaasState(state);
    res.json({ plan: state.plans[idx] });
  }));

  router.patch('/admin/saas/subscriptions/:orgId', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    const sub = state.subscriptions[req.params.orgId];
    if (!sub) {
      res.status(404).json({ error: 'Organization subscription not found.' });
      return;
    }
    const body = req.body as {
      status?: OrganizationSubscription['status'];
      planId?: PlanId;
      extendTrialDays?: number;
      bonusAiCredits?: number;
    };
    const nowIso = new Date().toISOString();
    if (body.status && ['trialing', 'active', 'past_due', 'paused', 'canceled', 'expired', 'suspended'].includes(body.status)) {
      sub.status = body.status;
    }
    if (body.planId && state.plans.some((p) => p.id === body.planId)) {
      sub.planId = body.planId;
    }
    if (typeof body.extendTrialDays === 'number' && body.extendTrialDays > 0 && body.extendTrialDays <= 90) {
      const baseDate = sub.trialEndsAt ? new Date(sub.trialEndsAt) : new Date();
      sub.trialEndsAt = addDaysIso(baseDate, Math.floor(body.extendTrialDays));
      sub.currentPeriodEnd = sub.trialEndsAt;
      sub.status = 'trialing';
    }
    if (typeof body.bonusAiCredits === 'number' && body.bonusAiCredits > 0 && body.bonusAiCredits <= 100000) {
      sub.addonCreditsRemaining = (sub.addonCreditsRemaining || 0) + Math.floor(body.bonusAiCredits);
      state.aiCreditTransactions.unshift({
        id: newId('aic'),
        orgId: sub.orgId,
        userId: user.localId,
        userEmail: user.email || '',
        feature: 'basic_ai',
        specialist: 'admin_grant',
        delta: Math.floor(body.bonusAiCredits),
        balanceAfter: sub.addonCreditsRemaining,
        note: 'Super Administrator promotional credit grant',
        createdAt: nowIso,
      });
    }
    sub.updatedAt = nowIso;
    appendSubscriptionAudit(state, {
      orgId: sub.orgId,
      actorUid: user.localId,
      actorEmail: user.email || '',
      action: 'admin_subscription_updated',
      summary: `Admin updated ${sub.orgName}: plan=${sub.planId}, status=${sub.status}.`,
    });
    saveSaasState(state);
    res.json({ subscription: sub });
  }));

  router.post('/admin/saas/coupons', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const schema = z.object({
      code: z.string().trim().min(3).max(32),
      description: z.string().max(180),
      discountType: z.enum(['percent', 'fixed']),
      discountValue: z.number().positive(),
      currency: z.enum(['USD', 'UGX', 'EUR', 'GBP', 'KES']).optional(),
      validFrom: z.string().min(8).max(20),
      validUntil: z.string().min(8).max(20),
      maxRedemptions: z.number().int().min(0).max(100000),
      applicablePlans: z.array(z.enum(['starter', 'growth', 'business', 'enterprise'])).default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid coupon parameters.' });
      return;
    }
    const state = loadSaasState();
    const codeUpper = parsed.data.code.toUpperCase();
    if (state.coupons.some((c) => c.code.toUpperCase() === codeUpper)) {
      res.status(409).json({ error: 'Coupon code already exists.' });
      return;
    }
    const coupon = {
      id: newId('cpn'),
      ...parsed.data,
      code: codeUpper,
      redemptionsCount: 0,
      active: true,
      createdAt: new Date().toISOString(),
    };
    state.coupons.unshift(coupon);
    appendSubscriptionAudit(state, {
      orgId: 'platform',
      actorUid: user.localId,
      actorEmail: user.email || '',
      action: 'admin_coupon_created',
      summary: `Created coupon ${coupon.code} (${coupon.discountType === 'percent' ? `${coupon.discountValue}%` : `${coupon.discountValue} ${coupon.currency || 'USD'}`}).`,
    });
    saveSaasState(state);
    res.status(201).json({ coupon });
  }));

  router.patch('/admin/saas/providers', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    const patch = req.body as Partial<typeof state.providerConfig>;
    state.providerConfig = {
      ...state.providerConfig,
      flutterwaveEnabled:
        typeof patch.flutterwaveEnabled === 'boolean'
          ? patch.flutterwaveEnabled
          : state.providerConfig.flutterwaveEnabled,
      ugandaMobileMoneyEnabled:
        typeof patch.ugandaMobileMoneyEnabled === 'boolean'
          ? patch.ugandaMobileMoneyEnabled
          : state.providerConfig.ugandaMobileMoneyEnabled,
      aiCreditPacksEnabled:
        typeof patch.aiCreditPacksEnabled === 'boolean'
          ? patch.aiCreditPacksEnabled
          : state.providerConfig.aiCreditPacksEnabled,
      gracePeriodDays:
        typeof patch.gracePeriodDays === 'number'
          ? Math.max(0, Math.min(30, Math.floor(patch.gracePeriodDays)))
          : state.providerConfig.gracePeriodDays,
      // Safety rule: Google Pay can only be enabled if merchant status is explicitly approved AND env flag is true
      googlePayMerchantStatus:
        patch.googlePayMerchantStatus && ['unverified', 'pending_review', 'approved'].includes(patch.googlePayMerchantStatus)
          ? patch.googlePayMerchantStatus
          : state.providerConfig.googlePayMerchantStatus,
      googlePayEnabled:
        Boolean(patch.googlePayEnabled) &&
        (patch.googlePayMerchantStatus || state.providerConfig.googlePayMerchantStatus) === 'approved' &&
        getFlutterwaveRuntimeStatus().googlePayEnvFlag,
      updatedAt: new Date().toISOString(),
    };
    appendSubscriptionAudit(state, {
      orgId: 'platform',
      actorUid: user.localId,
      actorEmail: user.email || '',
      action: 'admin_provider_config_updated',
      summary: `Updated provider configuration (Flutterwave=${state.providerConfig.flutterwaveEnabled}, GooglePay=${state.providerConfig.googlePayEnabled}).`,
    });
    saveSaasState(state);
    res.json({ providerConfig: state.providerConfig });
  }));

  router.post('/admin/saas/refunds', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const schema = z.object({
      paymentId: z.string().min(1),
      reason: z.string().min(3).max(300),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid refund request.' });
      return;
    }
    const state = loadSaasState();
    const payment = state.payments.find((p) => p.id === parsed.data.paymentId);
    if (!payment || payment.status !== 'successful') {
      res.status(404).json({ error: 'Successful payment not found.' });
      return;
    }
    let providerRefund;
    try {
      providerRefund = payment.providerTxId
        ? await refundFlutterwaveTransaction({ providerTxId: payment.providerTxId, amount: payment.amount })
        : { ok: true, status: 'simulated_sandbox', message: 'Recorded locally.' };
    } catch (err) {
      const message = sanitizePublicError(err, 'Unable to reach Flutterwave refund API.');
      res.status(502).json({ error: message });
      return;
    }
    if (!providerRefund.ok) {
      res.status(502).json({ error: providerRefund.message });
      return;
    }
    payment.status = 'refunded';
    const inv = state.invoices.find((i) => i.id === payment.invoiceId);
    if (inv) inv.status = 'refunded';

    const refund = {
      id: newId('ref'),
      orgId: payment.orgId,
      paymentId: payment.id,
      txRef: payment.txRef,
      amount: payment.amount,
      currency: payment.currency,
      reason: parsed.data.reason,
      status: 'processed' as const,
      processedBy: user.email || user.localId,
      createdAt: new Date().toISOString(),
    };
    state.refunds.unshift(refund);
    appendSubscriptionAudit(state, {
      orgId: payment.orgId,
      actorUid: user.localId,
      actorEmail: user.email || '',
      action: 'admin_refund_processed',
      summary: `Refunded ${payment.amount} ${payment.currency} (${payment.txRef}). Reason: ${parsed.data.reason}`,
    });
    saveSaasState(state);
    res.status(201).json({ refund, message: providerRefund.message });
  }));

  // ---------- Organization Support & Data Rights Requests ----------
  router.get('/billing/support-requests/:orgId', asyncHandler(async (req, res) => {
    const orgId = String(req.params.orgId || '').trim();
    const authCtx = await requireOrgAccess(req, res, orgId, false);
    if (!authCtx) return;
    const state = loadSaasState();
    res.json({
      requests: state.supportRequests.filter((r) => r.orgId === orgId).slice(0, 50),
    });
  }));

  router.post('/billing/support-requests', asyncHandler(async (req, res) => {
    if (!checkRateLimit(`support_${req.ip}`, 20, 60000)) {
      res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
      return;
    }
    if (!(await requireAuth(req, res))) return;
    const schema = z.object({
      orgId: z.string().min(1).max(128),
      orgName: z.string().min(1).max(140),
      type: z.enum(['support', 'addon_inquiry', 'data_export', 'account_deletion', 'enterprise_quote']),
      subject: z.string().trim().min(3).max(160),
      details: z.string().trim().min(5).max(2000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid subject and details for your request.' });
      return;
    }
    const authCtx = await requireOrgAccess(req, res, parsed.data.orgId, false);
    if (!authCtx) return;

    const nowIso = new Date().toISOString();
    const record = await withBillingTransaction((state) => {
      const item = {
        id: newId('req'),
        orgId: parsed.data.orgId,
        orgName: parsed.data.orgName,
        userEmail: authCtx.user.email || '',
        userUid: authCtx.user.localId,
        type: parsed.data.type,
        subject: parsed.data.subject,
        details: parsed.data.details,
        status: 'open' as const,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      state.supportRequests.unshift(item);
      if (state.supportRequests.length > 500) {
        state.supportRequests = state.supportRequests.slice(0, 500);
      }
      appendSubscriptionAudit(state, {
        orgId: parsed.data.orgId,
        actorUid: authCtx.user.localId,
        actorEmail: authCtx.user.email || '',
        action: `request_${parsed.data.type}`,
        summary: `Submitted ${parsed.data.type} request: ${parsed.data.subject}`,
      });
      return item;
    });

    res.status(201).json({ request: record });
  }));

  // ---------- Enterprise Organization AI Governance Config ----------
  router.get('/ai/org-config/:orgId', asyncHandler(async (req, res) => {
    const orgId = String(req.params.orgId || '').trim();
    const authCtx = await requireOrgAccess(req, res, orgId, false);
    if (!authCtx) return;
    const state = loadSaasState();
    const config = state.orgAiConfigs[orgId] || {
      orgId,
      customInstructions: '',
      preferredProvider: 'gemini' as const,
      defaultMode: 'fast' as const,
      updatedByEmail: '',
      updatedAt: '',
    };
    const sub = state.subscriptions[orgId] || null;
    const plan = sub ? state.plans.find((p) => p.id === sub.planId) || null : null;
    const access = evaluateFeatureAccess({
      subscription: sub,
      plan,
      feature: 'org_ai_instructions',
    });
    res.json({ config, canEdit: access.allowed || authCtx.isPlatformAdmin, access });
  }));

  router.put('/ai/org-config/:orgId', asyncHandler(async (req, res) => {
    const orgId = String(req.params.orgId || '').trim();
    const authCtx = await requireOrgAccess(req, res, orgId, true);
    if (!authCtx) return;
    const schema = z.object({
      customInstructions: z.string().max(1200),
      preferredProvider: z.enum(['gemini', 'openai', 'anthropic']).default('gemini'),
      defaultMode: z.enum(['fast', 'deep']).default('fast'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid AI governance configuration.' });
      return;
    }

    const updated = await withBillingTransaction((state) => {
      const sub = state.subscriptions[orgId] || null;
      const plan = sub ? state.plans.find((p) => p.id === sub.planId) || null : null;
      const access = evaluateFeatureAccess({
        subscription: sub,
        plan,
        feature: 'org_ai_instructions',
      });
      if (!access.allowed && !authCtx.isPlatformAdmin) {
        return { forbidden: true as const, access };
      }
      const next = {
        orgId,
        customInstructions: parsed.data.customInstructions.trim(),
        preferredProvider: parsed.data.preferredProvider,
        defaultMode: parsed.data.defaultMode,
        updatedByEmail: authCtx.user.email || '',
        updatedAt: new Date().toISOString(),
      };
      state.orgAiConfigs[orgId] = next;
      appendSubscriptionAudit(state, {
        orgId,
        actorUid: authCtx.user.localId,
        actorEmail: authCtx.user.email || '',
        action: 'org_ai_config_updated',
        summary: `Updated organization AI instructions (${next.customInstructions.length} chars, preferred=${next.preferredProvider}).`,
      });
      return { forbidden: false as const, config: next };
    });

    if (updated.forbidden) {
      res.status(403).json({
        error: updated.access.reason,
        requiredPlan: updated.access.requiredPlan,
        feature: 'org_ai_instructions',
      });
      return;
    }

    res.json({ config: updated.config });
  }));

  // ---------- Super Admin System Health, Backups & Support Queue ----------
  router.get('/admin/saas/health', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    const flw = getFlutterwaveRuntimeStatus();
    const gpay = isGooglePayEligible(state.providerConfig);
    res.json({
      storage: defaultBillingRepo.getStatus(),
      aiProviders: getConfiguredProviders(),
      payments: {
        flutterwaveEnabled: state.providerConfig.flutterwaveEnabled,
        flutterwaveConfigured: flw.configured,
        environment: flw.configured ? flw.environment : 'simulated_sandbox',
        webhookConfigured: flw.webhookConfigured,
        googlePayEnabled: gpay.enabled,
        googlePayReason: gpay.reason,
      },
      metrics: {
        subscriptionCount: Object.keys(state.subscriptions).length,
        invoiceCount: state.invoices.length,
        paymentCount: state.payments.length,
        webhookCount: state.webhookEvents.length,
        openSupportRequests: state.supportRequests.filter((r) => r.status !== 'resolved').length,
        auditLogCount: state.auditLogs.length,
      },
      backupsMeta: state.backupsMeta,
      checkedAt: new Date().toISOString(),
    });
  }));

  router.get('/admin/saas/backups', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    res.json({
      storage: defaultBillingRepo.getStatus(),
      backups: state.backupsMeta,
    });
  }));

  router.post('/admin/saas/backups', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const meta = await withBillingTransaction((state) => {
      const created = defaultBillingRepo.createBackup(user.email || user.localId);
      appendSubscriptionAudit(state, {
        orgId: 'platform',
        actorUid: user.localId,
        actorEmail: user.email || '',
        action: 'admin_backup_created',
        summary: `Created SHA-256 checksummed billing backup ${created.filename}.`,
      });
      return created;
    });
    res.status(201).json({ backup: meta });
  }));

  router.post('/admin/saas/backups/restore', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const schema = z.object({ filename: z.string().min(4).max(160) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid backup filename.' });
      return;
    }
    try {
      const restored = defaultBillingRepo.restoreBackup(parsed.data.filename);
      appendSubscriptionAudit(restored, {
        orgId: 'platform',
        actorUid: user.localId,
        actorEmail: user.email || '',
        action: 'admin_backup_restored',
        summary: `Verified checksum and restored billing snapshot ${parsed.data.filename}.`,
      });
      saveSaasState(restored);
      res.json({
        ok: true,
        schemaVersion: restored.version,
        subscriptionCount: Object.keys(restored.subscriptions).length,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizePublicError(err, 'Backup restore failed.') });
    }
  }));

  router.get('/admin/saas/support-requests', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const state = loadSaasState();
    res.json({ requests: state.supportRequests.slice(0, 150) });
  }));

  router.patch('/admin/saas/support-requests/:id', asyncHandler(async (req, res) => {
    const user = await requirePlatformAdmin(req, res);
    if (!user) return;
    const schema = z.object({
      status: z.enum(['open', 'in_review', 'resolved']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request status.' });
      return;
    }
    const result = await withBillingTransaction((state) => {
      const target = state.supportRequests.find((r) => r.id === req.params.id);
      if (!target) return null;
      target.status = parsed.data.status;
      target.updatedAt = new Date().toISOString();
      appendSubscriptionAudit(state, {
        orgId: target.orgId,
        actorUid: user.localId,
        actorEmail: user.email || '',
        action: 'admin_support_status_updated',
        summary: `Marked ${target.type} request ${target.id} as ${parsed.data.status}.`,
      });
      return target;
    });
    if (!result) {
      res.status(404).json({ error: 'Support request not found.' });
      return;
    }
    res.json({ request: result });
  }));

  return router;
}
