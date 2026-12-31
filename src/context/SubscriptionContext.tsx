import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { auth } from '../lib/firebase';
import { useWorkspace } from './WorkspaceContext';
import type {
  AddonCatalogItem,
  AiCreditPack,
  AiCreditTransaction,
  AlertRuleConfig,
  BillingInterval,
  BillingProfile,
  FeatureKey,
  FeatureMeta,
  OrganizationSubscription,
  PlanId,
  PlanQuotas,
  SubscriptionAuditLog,
  SubscriptionInvoice,
  SubscriptionPayment,
  SubscriptionPlan,
  SupportedCurrency,
} from '../lib/saas';

export interface ProviderStatus {
  flutterwaveEnabled: boolean;
  flutterwaveConfigured: boolean;
  flutterwaveEnvironment: 'sandbox' | 'production' | 'simulated_sandbox';
  webhookConfigured: boolean;
  ugandaMobileMoneyEnabled: boolean;
  googlePayEnabled: boolean;
  googlePayReason: string;
  aiCreditPacksEnabled: boolean;
  gracePeriodDays: number;
}

export interface FeatureAccessCheck {
  allowed: boolean;
  requiredPlan: PlanId;
  reason: string;
  readOnlyDataSafe: boolean;
}

export interface AiBalanceSummary {
  monthlyAllowance: number;
  usedThisPeriod: number;
  addonCredits: number;
  remainingTotal: number;
  utilizationPct: number;
}

interface SubscriptionContextValue {
  catalogLoading: boolean;
  plans: SubscriptionPlan[];
  features: FeatureMeta[];
  aiCreditPacks: AiCreditPack[];
  addons: AddonCatalogItem[];
  providerStatus: ProviderStatus | null;

  subLoading: boolean;
  subError: string | null;
  subscription: OrganizationSubscription | null;
  currentPlan: SubscriptionPlan | null;
  entitlementState: { entitled: boolean; readOnly: boolean; reason: string };
  quotas: PlanQuotas | null;
  aiBalance: AiBalanceSummary | null;
  featureAccess: Record<string, FeatureAccessCheck>;
  billingProfile: BillingProfile | null;
  invoices: SubscriptionInvoice[];
  payments: SubscriptionPayment[];
  aiTransactions: AiCreditTransaction[];
  alertRules: AlertRuleConfig[];
  auditLogs: SubscriptionAuditLog[];
  isPlatformAdmin: boolean;

  hasFeature: (key: FeatureKey) => boolean;
  getFeatureCheck: (key: FeatureKey) => FeatureAccessCheck;
  refreshCatalog: () => Promise<void>;
  refreshSubscription: () => Promise<void>;
  retryInitTrial: () => Promise<void>;
  authedFetch: (url: string, init?: RequestInit) => Promise<Response>;
}

const SubscriptionContext = createContext<SubscriptionContextValue | null>(null);

export function SubscriptionProvider({ children }: { children: React.ReactNode }) {
  const { user, organization, member } = useWorkspace();

  const [catalogLoading, setCatalogLoading] = useState(true);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [features, setFeatures] = useState<FeatureMeta[]>([]);
  const [aiCreditPacks, setAiCreditPacks] = useState<AiCreditPack[]>([]);
  const [addons, setAddons] = useState<AddonCatalogItem[]>([]);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);

  const [subLoading, setSubLoading] = useState(false);
  const [subError, setSubError] = useState<string | null>(null);
  const initTrialInFlightRef = useRef<string | null>(null);
  const [subscription, setSubscription] = useState<OrganizationSubscription | null>(null);
  const [currentPlan, setCurrentPlan] = useState<SubscriptionPlan | null>(null);
  const [entitlementState, setEntitlementState] = useState({
    entitled: true,
    readOnly: false,
    reason: '',
  });
  const [quotas, setQuotas] = useState<PlanQuotas | null>(null);
  const [aiBalance, setAiBalance] = useState<AiBalanceSummary | null>(null);
  const [featureAccess, setFeatureAccess] = useState<Record<string, FeatureAccessCheck>>({});
  const [billingProfile, setBillingProfile] = useState<BillingProfile | null>(null);
  const [invoices, setInvoices] = useState<SubscriptionInvoice[]>([]);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [aiTransactions, setAiTransactions] = useState<AiCreditTransaction[]>([]);
  const [alertRules, setAlertRules] = useState<AlertRuleConfig[]>([]);
  const [auditLogs, setAuditLogs] = useState<SubscriptionAuditLog[]>([]);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);

  const authedFetch = useCallback(async (url: string, init?: RequestInit): Promise<Response> => {
    const token = await auth.currentUser?.getIdToken();
    const headers = new Headers(init?.headers || {});
    if (!headers.has('Content-Type') && init?.body) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return fetch(url, { ...init, headers });
  }, []);

  const refreshCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const resp = await fetch('/api/billing/catalog');
      if (!resp.ok) return;
      const data = await resp.json();
      setPlans(data.plans || []);
      setFeatures(data.features || []);
      setAiCreditPacks(data.aiCreditPacks || []);
      setAddons(data.addons || []);
      setProviderStatus(data.providerStatus || null);
    } catch (err) {
      console.warn('Unable to load billing catalog:', err);
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  const refreshSubscription = useCallback(async () => {
    if (!user || !organization) {
      setSubError(null);
      setSubscription(null);
      setCurrentPlan(null);
      setInvoices([]);
      setPayments([]);
      setAiTransactions([]);
      setAlertRules([]);
      setAuditLogs([]);
      setIsPlatformAdmin(false);
      return;
    }

    setSubLoading(true);
    setSubError(null);
    try {
      let resp = await authedFetch(`/api/billing/subscription/${encodeURIComponent(organization.id)}`);
      let data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const message = typeof data?.error === 'string' && data.error ? data.error : `Unable to load subscription state (HTTP ${resp.status}).`;
        setSubError(message);
        console.warn('Subscription fetch failed:', message);
        return;
      }

      // Auto-initialize 14-day Free Trial (no card required) on first load for org admin
      if (!data.subscription && member?.role === 'admin' && initTrialInFlightRef.current !== organization.id) {
        initTrialInFlightRef.current = organization.id;
        try {
          const supported: SupportedCurrency[] = ['USD', 'UGX', 'EUR', 'GBP', 'KES'];
          const currency = supported.includes(organization.currency as SupportedCurrency)
            ? (organization.currency as SupportedCurrency)
            : 'USD';
          const initResp = await authedFetch('/api/billing/organizations/init-trial', {
            method: 'POST',
            body: JSON.stringify({
              orgId: organization.id,
              orgName: organization.name,
              currency,
            }),
          });
          if (initResp.ok) {
            resp = await authedFetch(`/api/billing/subscription/${encodeURIComponent(organization.id)}`);
            const refreshedData = await resp.json().catch(() => ({}));
            if (resp.ok) {
              data = refreshedData;
            }
          } else {
            const initErr = await initResp.json().catch(() => ({}));
            const message =
              typeof initErr?.error === 'string' && initErr.error
                ? initErr.error
                : `Could not initialize free trial (HTTP ${initResp.status}).`;
            setSubError(message);
            console.warn('Trial initialization failed:', message);
          }
        } finally {
          initTrialInFlightRef.current = null;
        }
      }

      setSubscription(data.subscription || null);
      setCurrentPlan(data.plan || null);
      setEntitlementState(data.entitlementState || { entitled: false, readOnly: true, reason: '' });
      setQuotas(data.quotas || null);
      setAiBalance(data.aiBalance || null);
      setFeatureAccess(data.featureAccess || {});
      setBillingProfile(data.billingProfile || null);
      setInvoices(data.invoices || []);
      setPayments(data.payments || []);
      setAiTransactions(data.aiTransactions || []);
      setAlertRules(data.alertRules || []);
      setAuditLogs(data.auditLogs || []);
      setIsPlatformAdmin(Boolean(data.isPlatformAdmin));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load subscription state.';
      setSubError(message);
      console.warn('Unable to load subscription state:', err);
    } finally {
      setSubLoading(false);
    }
  }, [user, organization, member, authedFetch]);

  const retryInitTrial = useCallback(async () => {
    if (!organization || member?.role !== 'admin') return;
    setSubLoading(true);
    setSubError(null);
    try {
      const supported: SupportedCurrency[] = ['USD', 'UGX', 'EUR', 'GBP', 'KES'];
      const currency = supported.includes(organization.currency as SupportedCurrency)
        ? (organization.currency as SupportedCurrency)
        : 'USD';
      const resp = await authedFetch('/api/billing/organizations/init-trial', {
        method: 'POST',
        body: JSON.stringify({
          orgId: organization.id,
          orgName: organization.name,
          currency,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(typeof json?.error === 'string' && json.error ? json.error : `Unable to start trial (HTTP ${resp.status}).`);
      }
      await refreshSubscription();
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Unable to initialize free trial.');
      setSubLoading(false);
    }
  }, [organization, member, authedFetch, refreshSubscription]);

  useEffect(() => {
    void refreshCatalog();
  }, [refreshCatalog]);

  useEffect(() => {
    void refreshSubscription();
  }, [refreshSubscription]);

  const getFeatureCheck = useCallback(
    (key: FeatureKey): FeatureAccessCheck => {
      if (key === 'data_export' || key === 'core_dashboard') {
        return {
          allowed: true,
          requiredPlan: 'starter',
          reason: 'Always enabled so your records remain accessible.',
          readOnlyDataSafe: true,
        };
      }
      return (
        featureAccess[key] || {
          allowed: Boolean(entitlementState.entitled),
          requiredPlan: 'starter',
          reason: entitlementState.reason || 'Checking subscription entitlement...',
          readOnlyDataSafe: true,
        }
      );
    },
    [featureAccess, entitlementState],
  );

  const hasFeature = useCallback((key: FeatureKey) => getFeatureCheck(key).allowed, [getFeatureCheck]);

  return (
    <SubscriptionContext.Provider
      value={{
        catalogLoading,
        plans,
        features,
        aiCreditPacks,
        addons,
        providerStatus,
        subLoading,
        subError,
        subscription,
        currentPlan,
        entitlementState,
        quotas,
        aiBalance,
        featureAccess,
        billingProfile,
        invoices,
        payments,
        aiTransactions,
        alertRules,
        auditLogs,
        isPlatformAdmin,
        hasFeature,
        getFeatureCheck,
        refreshCatalog,
        refreshSubscription,
        retryInitTrial,
        authedFetch,
      }}
    >
      {children}
    </SubscriptionContext.Provider>
  );
}

export function useSubscription() {
  const ctx = useContext(SubscriptionContext);
  if (!ctx) throw new Error('useSubscription must be used inside SubscriptionProvider');
  return ctx;
}

export type { BillingInterval };
