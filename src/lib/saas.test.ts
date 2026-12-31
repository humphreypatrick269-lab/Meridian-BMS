import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCheckoutTotal,
  computeSaasAnalytics,
  createDefaultAiCreditPacks,
  createDefaultPlans,
  createDefaultProviderConfig,
  evaluateFeatureAccess,
  getAiCreditBalance,
  getAiCreditCost,
  getPlanPrice,
  getRequiredFeatureForAiRequest,
  isSubscriptionEntitledForPaidFeatures,
  type CouponRecord,
  type OrganizationSubscription,
  type SubscriptionPayment,
} from './saas.ts';
import { verifyFlutterwaveWebhookSignature } from '../../server/billing/providers.ts';

const plans = createDefaultPlans();
const planById = (id: string) => plans.find((p) => p.id === id)!;

function makeSub(overrides: Partial<OrganizationSubscription> = {}): OrganizationSubscription {
  return {
    orgId: 'org_test_1',
    orgName: 'Acme Test Ltd',
    ownerUid: 'uid_owner_1',
    ownerEmail: 'owner@acme.test',
    planId: 'starter',
    status: 'active',
    billingInterval: 'monthly',
    currency: 'USD',
    currentPeriodStart: '2026-12-01T00:00:00.000Z',
    currentPeriodEnd: '2027-01-01T00:00:00.000Z',
    cancelAtPeriodEnd: false,
    autoRenew: true,
    aiCreditsUsedThisPeriod: 0,
    addonCreditsRemaining: 0,
    aiCreditsResetAt: '2027-01-01T00:00:00.000Z',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('SaaS Plans, Pricing & Checkout Calculations', () => {
  it('calculates monthly and discounted annual pricing in USD and UGX', () => {
    const growth = planById('growth');
    const monthlyUsd = getPlanPrice(growth, 'USD', 'monthly');
    assert.equal(monthlyUsd.billedTotal, 79);
    assert.equal(monthlyUsd.savingsAmount, 0);

    const annualUsd = getPlanPrice(growth, 'USD', 'annual');
    // 79 * 12 = 948, 20% discount -> 758.4 -> rounded 758
    assert.equal(annualUsd.billedTotal, 758);
    assert.equal(annualUsd.savingsAmount, 190);

    const monthlyUgx = getPlanPrice(growth, 'UGX', 'monthly');
    assert.equal(monthlyUgx.billedTotal, 295000);
  });

  it('applies valid percent and fixed coupons and rejects expired or wrong-plan coupons', () => {
    const growth = planById('growth');
    const now = new Date('2026-12-15T12:00:00.000Z');

    const percentCoupon: CouponRecord = {
      id: 'cpn_1',
      code: 'LAUNCH20',
      description: '20% off',
      discountType: 'percent',
      discountValue: 20,
      applicablePlans: ['growth'],
      validFrom: '2026-12-01',
      validUntil: '2026-12-31',
      maxRedemptions: 100,
      redemptionsCount: 0,
      active: true,
      createdAt: '2026-12-01T00:00:00.000Z',
    };

    const q1 = calculateCheckoutTotal({
      plan: growth,
      currency: 'USD',
      interval: 'monthly',
      coupon: percentCoupon,
      now,
    });
    assert.equal(q1.couponValid, true);
    assert.equal(q1.discountAmount, 15.8);
    assert.equal(q1.taxableAmount, 63.2);
    assert.equal(q1.taxAmount, 11.38);
    assert.equal(q1.total, 74.58);

    const wrongPlan = calculateCheckoutTotal({
      plan: planById('starter'),
      currency: 'USD',
      interval: 'monthly',
      coupon: percentCoupon,
      now,
    });
    assert.equal(wrongPlan.couponValid, false);
    assert.equal(wrongPlan.discountAmount, 0);

    const expiredCoupon: CouponRecord = {
      ...percentCoupon,
      validUntil: '2026-12-10',
    };
    const qExpired = calculateCheckoutTotal({
      plan: growth,
      currency: 'USD',
      interval: 'monthly',
      coupon: expiredCoupon,
      now,
    });
    assert.equal(qExpired.couponValid, false);
    assert.equal(qExpired.discountAmount, 0);
  });

  it('rounds UGX tax and total to whole shillings', () => {
    const starter = planById('starter');
    const quote = calculateCheckoutTotal({
      plan: starter,
      currency: 'UGX',
      interval: 'monthly',
    });
    assert.equal(Number.isInteger(quote.taxAmount), true);
    assert.equal(Number.isInteger(quote.total), true);
    assert.equal(quote.total, quote.taxableAmount + quote.taxAmount);
  });

  it('applies upgrade proration credit from remaining active period', () => {
    const starter = planById('starter');
    const growth = planById('growth');
    const currentSub = makeSub({
      planId: 'starter',
      status: 'active',
      currency: 'USD',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2026-12-31T00:00:00.000Z',
    });
    const midpoint = new Date('2026-12-16T00:00:00.000Z'); // 15 of 30 days remaining = 50%

    const quote = calculateCheckoutTotal({
      plan: growth,
      currency: 'USD',
      interval: 'monthly',
      currentSubscription: currentSub,
      currentPlan: starter,
      now: midpoint,
    });
    assert.equal(quote.prorationCredit, 14.5);
    assert.equal(quote.taxableAmount, 64.5);
  });
});

describe('Subscription Status & Data Ownership Guarantee', () => {
  const now = new Date('2026-12-15T12:00:00.000Z');

  it('evaluates trialing, past_due grace period, and canceled period-end accurately', () => {
    const activeTrial = makeSub({
      planId: 'trial',
      status: 'trialing',
      trialEndsAt: '2026-12-20T00:00:00.000Z',
    });
    assert.equal(isSubscriptionEntitledForPaidFeatures(activeTrial, now).entitled, true);

    const expiredTrial = makeSub({
      planId: 'trial',
      status: 'trialing',
      trialEndsAt: '2026-12-10T00:00:00.000Z',
    });
    assert.equal(isSubscriptionEntitledForPaidFeatures(expiredTrial, now).entitled, false);
    assert.equal(isSubscriptionEntitledForPaidFeatures(expiredTrial, now).readOnly, true);

    const gracePastDue = makeSub({
      status: 'past_due',
      gracePeriodEndsAt: '2026-12-18T00:00:00.000Z',
    });
    assert.equal(isSubscriptionEntitledForPaidFeatures(gracePastDue, now).entitled, true);

    const endedPastDue = makeSub({
      status: 'past_due',
      gracePeriodEndsAt: '2026-12-12T00:00:00.000Z',
    });
    assert.equal(isSubscriptionEntitledForPaidFeatures(endedPastDue, now).entitled, false);

    const canceledGrace = makeSub({
      status: 'canceled',
      cancelAtPeriodEnd: true,
      currentPeriodEnd: '2026-12-25T00:00:00.000Z',
    });
    assert.equal(isSubscriptionEntitledForPaidFeatures(canceledGrace, now).entitled, true);

    const canceledNow = makeSub({
      status: 'canceled',
      cancelAtPeriodEnd: false,
      currentPeriodEnd: '2026-12-25T00:00:00.000Z',
    });
    assert.equal(isSubscriptionEntitledForPaidFeatures(canceledNow, now).entitled, false);
  });

  it('always preserves data_export and core_dashboard even when expired or suspended', () => {
    const expiredSub = makeSub({ status: 'expired' });
    const suspendedSub = makeSub({ status: 'suspended' });
    const starter = planById('starter');

    assert.equal(evaluateFeatureAccess({ subscription: expiredSub, plan: starter, feature: 'data_export', now }).allowed, true);
    assert.equal(evaluateFeatureAccess({ subscription: suspendedSub, plan: starter, feature: 'core_dashboard', now }).allowed, true);
    assert.equal(evaluateFeatureAccess({ subscription: suspendedSub, plan: starter, feature: 'basic_ai', now }).allowed, false);
  });

  it('enforces tier feature matrix across Starter, Growth, Business, and Enterprise', () => {
    const starterSub = makeSub({ planId: 'starter' });
    const growthSub = makeSub({ planId: 'growth' });
    const businessSub = makeSub({ planId: 'business' });
    const enterpriseSub = makeSub({ planId: 'enterprise' });

    assert.equal(evaluateFeatureAccess({ subscription: starterSub, plan: planById('starter'), feature: 'basic_ai', now }).allowed, true);
    assert.equal(evaluateFeatureAccess({ subscription: starterSub, plan: planById('starter'), feature: 'specialist_agents', now }).allowed, false);
    assert.equal(evaluateFeatureAccess({ subscription: growthSub, plan: planById('growth'), feature: 'custom_workflows', now }).allowed, true);
    assert.equal(evaluateFeatureAccess({ subscription: growthSub, plan: planById('growth'), feature: 'specialist_agents', now }).allowed, false);
    assert.equal(evaluateFeatureAccess({ subscription: businessSub, plan: planById('business'), feature: 'specialist_agents', now }).allowed, true);
    assert.equal(evaluateFeatureAccess({ subscription: enterpriseSub, plan: planById('enterprise'), feature: 'sso_identity', now }).allowed, true);
  });
});

describe('AI Credit Metering & Entitlement Routing', () => {
  it('computes credit balance combining monthly allowance and add-on credit packs', () => {
    const starter = planById('starter');
    const sub = makeSub({ planId: 'starter', aiCreditsUsedThisPeriod: 140, addonCreditsRemaining: 500 });
    const balance = getAiCreditBalance(starter, sub);
    assert.equal(balance.monthlyAllowance, 200);
    assert.equal(balance.remainingTotal, 560);
    assert.equal(balance.utilizationPct, 70);
    assert.equal(createDefaultAiCreditPacks().length, 3);
  });

  it('assigns credit costs and required feature keys for specialist and deep modes', () => {
    assert.equal(getAiCreditCost({ specialist: 'auto', mode: 'fast' }), 2);
    assert.equal(getAiCreditCost({ specialist: 'finance', mode: 'fast' }), 3);
    assert.equal(getAiCreditCost({ specialist: 'auto', mode: 'deep' }), 5);
    assert.equal(getAiCreditCost({ specialist: 'finance', mode: 'deep' }), 8);

    assert.equal(getRequiredFeatureForAiRequest('auto', 'fast'), 'basic_ai');
    assert.equal(getRequiredFeatureForAiRequest('finance', 'fast'), 'specialist_agents');
    assert.equal(getRequiredFeatureForAiRequest('reporting', 'fast'), 'ai_report_generation');
    assert.equal(getRequiredFeatureForAiRequest('auto', 'deep'), 'advanced_ai');
  });
});

describe('SaaS Analytics, Google Pay Safety Flag & Webhook Signature', () => {
  it('keeps Google Pay strictly disabled by default until merchant approval is verified', () => {
    const cfg = createDefaultProviderConfig();
    assert.equal(cfg.googlePayEnabled, false);
    assert.equal(cfg.googlePayMerchantStatus, 'unverified');
  });

  it('computes honest MRR, ARR, ARPO, churn, and payment rates from real records', () => {
    const subs: OrganizationSubscription[] = [
      makeSub({ orgId: 'o1', planId: 'growth', status: 'active', billingInterval: 'monthly' }), // 79
      makeSub({ orgId: 'o2', planId: 'business', status: 'active', billingInterval: 'monthly' }), // 199
      makeSub({ orgId: 'o3', planId: 'trial', status: 'trialing' }),
      makeSub({ orgId: 'o4', planId: 'starter', status: 'canceled' }),
    ];
    const payments: SubscriptionPayment[] = [
      { id: 'p1', orgId: 'o1', invoiceId: 'inv1', txRef: 't1', provider: 'flutterwave', environment: 'sandbox', amount: 79, currency: 'USD', paymentMethod: 'card', status: 'successful', verifiedOnServer: true, createdAt: '2026-12-01' },
      { id: 'p2', orgId: 'o2', invoiceId: 'inv2', txRef: 't2', provider: 'flutterwave', environment: 'sandbox', amount: 199, currency: 'USD', paymentMethod: 'mobile_money', status: 'successful', verifiedOnServer: true, createdAt: '2026-12-02' },
      { id: 'p3', orgId: 'o4', invoiceId: 'inv3', txRef: 't3', provider: 'flutterwave', environment: 'sandbox', amount: 29, currency: 'USD', paymentMethod: 'card', status: 'failed', verifiedOnServer: true, createdAt: '2026-12-03' },
    ];
    const stats = computeSaasAnalytics({
      subscriptions: subs,
      payments,
      plans,
      aiTransactions: [
        { id: 'a1', orgId: 'o1', userId: 'u1', userEmail: 'u1@test.com', feature: 'basic_ai', specialist: 'auto', delta: -12, balanceAfter: 988, note: 'AI run', createdAt: '2026-12-01' },
      ],
    });
    assert.equal(stats.mrrUsd, 278);
    assert.equal(stats.arrUsd, 3336);
    assert.equal(stats.arpoUsd, 139);
    assert.equal(stats.churnRatePct, 33.3);
    assert.equal(stats.paymentSuccessRatePct, 66.7);
    assert.equal(stats.failedPaymentRatePct, 33.3);
    assert.equal(stats.totalAiCreditsConsumed, 12);
  });

  it('verifies Flutterwave webhook signatures in constant time and rejects invalid/missing hashes', () => {
    const original = process.env.FLW_SECRET_HASH;
    try {
      process.env.FLW_SECRET_HASH = 'test_webhook_secret_abc123';
      assert.equal(verifyFlutterwaveWebhookSignature('test_webhook_secret_abc123'), true);
      assert.equal(verifyFlutterwaveWebhookSignature('wrong_secret_abc123456789'), false);
      assert.equal(verifyFlutterwaveWebhookSignature('short'), false);
      assert.equal(verifyFlutterwaveWebhookSignature(undefined), false);

      delete process.env.FLW_SECRET_HASH;
      assert.equal(verifyFlutterwaveWebhookSignature('anything'), false);
    } finally {
      if (original === undefined) delete process.env.FLW_SECRET_HASH;
      else process.env.FLW_SECRET_HASH = original;
    }
  });
});
