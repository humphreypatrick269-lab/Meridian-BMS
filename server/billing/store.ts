import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  createDefaultAddons,
  createDefaultAiCreditPacks,
  createDefaultPlans,
  createDefaultProviderConfig,
  type AddonCatalogItem,
  type AiCreditPack,
  type AiCreditTransaction,
  type AlertRuleConfig,
  type BillingProfile,
  type CouponRecord,
  type OrganizationSubscription,
  type PaymentAttempt,
  type PaymentProviderConfig,
  type PaymentWebhookEvent,
  type RefundRecord,
  type SubscriptionAuditLog,
  type SubscriptionInvoice,
  type SubscriptionPayment,
  type SubscriptionPlan,
} from '../../src/lib/saas.ts';

export interface SaasDatabaseState {
  version: number;
  plans: SubscriptionPlan[];
  aiCreditPacks: AiCreditPack[];
  addons: AddonCatalogItem[];
  providerConfig: PaymentProviderConfig;
  subscriptions: Record<string, OrganizationSubscription>;
  billingProfiles: Record<string, BillingProfile>;
  invoices: SubscriptionInvoice[];
  payments: SubscriptionPayment[];
  paymentAttempts: PaymentAttempt[];
  webhookEvents: PaymentWebhookEvent[];
  aiCreditTransactions: AiCreditTransaction[];
  coupons: CouponRecord[];
  alertRules: AlertRuleConfig[];
  refunds: RefundRecord[];
  auditLogs: SubscriptionAuditLog[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'saas-billing.json');

function createInitialState(): SaasDatabaseState {
  return {
    version: 1,
    plans: createDefaultPlans(),
    aiCreditPacks: createDefaultAiCreditPacks(),
    addons: createDefaultAddons(),
    providerConfig: createDefaultProviderConfig(),
    subscriptions: {},
    billingProfiles: {},
    invoices: [],
    payments: [],
    paymentAttempts: [],
    webhookEvents: [],
    aiCreditTransactions: [],
    coupons: [],
    alertRules: [],
    refunds: [],
    auditLogs: [],
  };
}

let cachedState: SaasDatabaseState | null = null;

export function loadSaasState(): SaasDatabaseState {
  if (cachedState) return cachedState;
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<SaasDatabaseState>;
      const base = createInitialState();
      cachedState = {
        ...base,
        ...parsed,
        plans: Array.isArray(parsed.plans) && parsed.plans.length > 0 ? parsed.plans : base.plans,
        aiCreditPacks:
          Array.isArray(parsed.aiCreditPacks) && parsed.aiCreditPacks.length > 0
            ? parsed.aiCreditPacks
            : base.aiCreditPacks,
        addons: Array.isArray(parsed.addons) && parsed.addons.length > 0 ? parsed.addons : base.addons,
        providerConfig: parsed.providerConfig
          ? { ...base.providerConfig, ...parsed.providerConfig }
          : base.providerConfig,
        subscriptions: parsed.subscriptions || {},
        billingProfiles: parsed.billingProfiles || {},
        invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
        payments: Array.isArray(parsed.payments) ? parsed.payments : [],
        paymentAttempts: Array.isArray(parsed.paymentAttempts) ? parsed.paymentAttempts : [],
        webhookEvents: Array.isArray(parsed.webhookEvents) ? parsed.webhookEvents : [],
        aiCreditTransactions: Array.isArray(parsed.aiCreditTransactions) ? parsed.aiCreditTransactions : [],
        coupons: Array.isArray(parsed.coupons) ? parsed.coupons : [],
        alertRules: Array.isArray(parsed.alertRules) ? parsed.alertRules : [],
        refunds: Array.isArray(parsed.refunds) ? parsed.refunds : [],
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      };
      return cachedState;
    }
  } catch (err) {
    console.error('Failed to read saas-billing.json, initializing fresh store:', err instanceof Error ? err.message : String(err));
  }
  cachedState = createInitialState();
  saveSaasState(cachedState);
  return cachedState;
}

export function saveSaasState(state: SaasDatabaseState): void {
  cachedState = state;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    console.error('Failed to persist saas-billing.json:', err instanceof Error ? err.message : String(err));
  }
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function appendSubscriptionAudit(
  state: SaasDatabaseState,
  entry: Omit<SubscriptionAuditLog, 'id' | 'createdAt'>,
): void {
  state.auditLogs.unshift({
    id: newId('saud'),
    ...entry,
    createdAt: new Date().toISOString(),
  });
  if (state.auditLogs.length > 1000) {
    state.auditLogs = state.auditLogs.slice(0, 1000);
  }
}

export function nextInvoiceNumber(state: SaasDatabaseState): string {
  const year = new Date().getUTCFullYear();
  const seq = String(state.invoices.length + 1).padStart(5, '0');
  return `MBMS-${year}-${seq}`;
}
