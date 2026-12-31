export type PlanId = 'trial' | 'starter' | 'growth' | 'business' | 'enterprise';

export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'payment_pending'
  | 'paused'
  | 'canceled'
  | 'expired'
  | 'suspended';

export type BillingInterval = 'monthly' | 'annual';

export type SupportedCurrency = 'USD' | 'UGX' | 'EUR' | 'GBP' | 'KES';

export type FeatureKey =
  | 'core_dashboard'
  | 'core_finance'
  | 'basic_invoicing'
  | 'customer_management'
  | 'sales_tracking'
  | 'basic_inventory'
  | 'supplier_management'
  | 'basic_reporting'
  | 'standard_notifications'
  | 'basic_ai'
  | 'advanced_finance_analytics'
  | 'automated_reports'
  | 'advanced_inventory_insights'
  | 'multi_branch'
  | 'custom_alerts'
  | 'advanced_customer_analytics'
  | 'custom_workflows'
  | 'advanced_ai'
  | 'ai_report_generation'
  | 'ai_document_analysis'
  | 'advanced_permissions'
  | 'email_integrations'
  | 'specialist_agents'
  | 'predictive_analytics'
  | 'anomaly_detection'
  | 'sales_forecasting'
  | 'inventory_forecasting'
  | 'custom_approvals'
  | 'api_integrations'
  | 'expanded_audit_history'
  | 'multi_agent_architecture'
  | 'custom_ai_assistants'
  | 'custom_ai_providers'
  | 'ai_knowledge_bases'
  | 'org_ai_instructions'
  | 'sso_identity'
  | 'custom_roles_enterprise'
  | 'configurable_audit_retention'
  | 'webhook_alerts'
  | 'data_export';

export interface PlanQuotas {
  maxEmployees: number;
  maxBranches: number;
  maxInventoryItems: number;
  monthlyAiCredits: number;
  storageGb: number;
  maxWorkflowRules: number;
  maxMonthlyWorkflowRuns: number;
  maxApiCallsMonthly: number;
  maxDocumentRecords: number;
  auditRetentionDays: number;
}

export interface PlanPricing {
  monthly: Record<SupportedCurrency, number>;
  annualDiscountPct: number;
  taxRatePct: number;
  isCustomContact?: boolean;
}

export interface SubscriptionPlan {
  id: PlanId;
  name: string;
  tagline: string;
  description: string;
  recommended?: boolean;
  archived?: boolean;
  sortOrder: number;
  trialDays?: number;
  cardRequiredForTrial?: boolean;
  pricing: PlanPricing;
  quotas: PlanQuotas;
  features: Record<FeatureKey, boolean>;
  highlights: string[];
  supportTier: string;
}

export interface FeatureMeta {
  key: FeatureKey;
  label: string;
  description: string;
  benefit: string;
  category: 'Core Operations' | 'Finance & Analytics' | 'AI Intelligence' | 'Automation & Alerts' | 'Security & Enterprise';
  minPlan: PlanId;
}

export interface AiCreditPack {
  id: string;
  name: string;
  credits: number;
  prices: Record<SupportedCurrency, number>;
  description: string;
  enabled: boolean;
}

export interface AddonCatalogItem {
  id: string;
  name: string;
  description: string;
  unitLabel: string;
  monthlyPrices: Record<SupportedCurrency, number>;
  enabled: boolean;
}

export interface CouponRecord {
  id: string;
  code: string;
  description: string;
  discountType: 'percent' | 'fixed';
  discountValue: number;
  currency?: SupportedCurrency;
  applicablePlans: PlanId[];
  validFrom: string;
  validUntil: string;
  maxRedemptions: number;
  redemptionsCount: number;
  active: boolean;
  createdAt: string;
}

export interface BillingProfile {
  orgId: string;
  billingEmail: string;
  legalName: string;
  address: string;
  country: string;
  taxId?: string;
  preferredCurrency: SupportedCurrency;
  updatedAt: string;
}

export interface OrganizationSubscription {
  orgId: string;
  orgName: string;
  ownerUid: string;
  ownerEmail: string;
  planId: PlanId;
  status: SubscriptionStatus;
  billingInterval: BillingInterval;
  currency: SupportedCurrency;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  trialEndsAt?: string;
  gracePeriodEndsAt?: string;
  cancelAtPeriodEnd: boolean;
  canceledAt?: string;
  pausedAt?: string;
  pendingDowngradePlanId?: PlanId;
  pendingDowngradeInterval?: BillingInterval;
  autoRenew: boolean;
  paymentMethodType?: 'card' | 'mobile_money' | 'bank_transfer' | 'manual' | 'none';
  paymentProvider?: 'flutterwave' | 'manual' | 'none';
  providerSubscriptionId?: string;
  appliedCouponCode?: string;
  referralCode?: string;
  addonCreditsRemaining: number;
  aiCreditsUsedThisPeriod: number;
  aiCreditsResetAt: string;
  customQuotaOverrides?: Partial<PlanQuotas>;
  customFeatureOverrides?: Partial<Record<FeatureKey, boolean>>;
  updatedAt: string;
  createdAt: string;
}

export interface SubscriptionInvoice {
  id: string;
  invoiceNumber: string;
  orgId: string;
  orgName: string;
  planId: PlanId;
  kind: 'subscription' | 'upgrade' | 'renewal' | 'ai_credits';
  description: string;
  currency: SupportedCurrency;
  subtotal: number;
  discountAmount: number;
  prorationCredit: number;
  taxAmount: number;
  taxRatePct: number;
  total: number;
  couponCode?: string;
  status: 'pending' | 'paid' | 'failed' | 'refunded' | 'void';
  paymentRef?: string;
  paymentMethod?: string;
  issuedAt: string;
  paidAt?: string;
  dueDate: string;
}

export interface SubscriptionPayment {
  id: string;
  orgId: string;
  invoiceId: string;
  txRef: string;
  providerTxId?: string;
  provider: 'flutterwave' | 'manual';
  environment: 'sandbox' | 'production' | 'simulated_sandbox';
  amount: number;
  currency: SupportedCurrency;
  paymentMethod: string;
  status: 'pending' | 'successful' | 'failed' | 'refunded';
  verifiedOnServer: boolean;
  createdAt: string;
  verifiedAt?: string;
  failureReason?: string;
}

export interface PaymentAttempt {
  id: string;
  txRef: string;
  orgId: string;
  planId?: PlanId;
  creditPackId?: string;
  billingInterval?: BillingInterval;
  currency: SupportedCurrency;
  expectedAmount: number;
  subtotal: number;
  discountAmount: number;
  prorationCredit: number;
  taxAmount: number;
  couponCode?: string;
  paymentMethod: 'card' | 'mobile_money' | 'bank_transfer';
  recurringConsent: boolean;
  status: 'initiated' | 'pending' | 'verified' | 'failed';
  provider: 'flutterwave';
  environment: 'sandbox' | 'production' | 'simulated_sandbox';
  initiatedByUid: string;
  initiatedByEmail: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentWebhookEvent {
  id: string;
  eventId: string;
  provider: 'flutterwave';
  txRef: string;
  eventType: string;
  signatureValid: boolean;
  processedStatus: 'processed' | 'duplicate_ignored' | 'rejected' | 'error';
  summary: string;
  receivedAt: string;
}

export interface AiCreditTransaction {
  id: string;
  orgId: string;
  userId: string;
  userEmail: string;
  feature: 'basic_ai' | 'advanced_ai' | 'specialist_agents' | 'ai_report_generation' | 'ai_document_analysis';
  specialist: string;
  delta: number; // negative for consumption, positive for pack purchase/grant
  balanceAfter: number;
  note: string;
  createdAt: string;
}

export interface AlertRuleConfig {
  id: string;
  orgId: string;
  name: string;
  category: 'inventory' | 'finance' | 'sales' | 'operations' | 'anomaly' | 'escalation';
  channel: 'in_app' | 'email' | 'webhook';
  thresholdSummary: string;
  schedule: 'realtime' | 'daily' | 'weekly';
  enabled: boolean;
  requiredFeature: FeatureKey;
  createdAt: string;
}

export interface RefundRecord {
  id: string;
  orgId: string;
  paymentId: string;
  txRef: string;
  amount: number;
  currency: SupportedCurrency;
  reason: string;
  status: 'requested' | 'processed' | 'rejected';
  processedBy: string;
  createdAt: string;
}

export interface SubscriptionAuditLog {
  id: string;
  orgId: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  summary: string;
  createdAt: string;
}

export interface PaymentProviderConfig {
  flutterwaveEnabled: boolean;
  flutterwaveEnvironment: 'sandbox' | 'production';
  flutterwaveSupportedCurrencies: SupportedCurrency[];
  ugandaMobileMoneyEnabled: boolean;
  googlePayEnabled: boolean; // MUST remain false until verified merchant/processor approval
  googlePayMerchantStatus: 'unverified' | 'pending_review' | 'approved';
  googlePayNotes: string;
  gracePeriodDays: number;
  aiCreditPacksEnabled: boolean;
  updatedAt: string;
}

export const SUPPORTED_CURRENCIES: { code: SupportedCurrency; label: string; symbol: string }[] = [
  { code: 'USD', label: 'US Dollar', symbol: '$' },
  { code: 'UGX', label: 'Ugandan Shilling', symbol: 'UGX ' },
  { code: 'EUR', label: 'Euro', symbol: '€' },
  { code: 'GBP', label: 'British Pound', symbol: '£' },
  { code: 'KES', label: 'Kenyan Shilling', symbol: 'KES ' },
];

export const FEATURE_CATALOG: FeatureMeta[] = [
  { key: 'core_dashboard', label: 'Executive Dashboard', description: 'Live operational KPIs and executive overview.', benefit: 'Real-time visibility across finance and operations.', category: 'Core Operations', minPlan: 'starter' },
  { key: 'core_finance', label: 'Core Finance & Ledger', description: 'Income/expense tracking, Chart of Accounts, and journals.', benefit: 'Maintain audit-ready financial records.', category: 'Finance & Analytics', minPlan: 'starter' },
  { key: 'basic_invoicing', label: 'Basic Invoicing', description: 'Issue invoices, quotations, and record payments.', benefit: 'Faster collections and clear receivable tracking.', category: 'Finance & Analytics', minPlan: 'starter' },
  { key: 'customer_management', label: 'Customer Management (CRM)', description: 'Customer profiles and interaction history.', benefit: 'Centralized client relationship tracking.', category: 'Core Operations', minPlan: 'starter' },
  { key: 'sales_tracking', label: 'Sales & Pipeline Tracking', description: 'Leads, deals, quotations, and sales orders.', benefit: 'Monitor deal progression and win rates.', category: 'Core Operations', minPlan: 'starter' },
  { key: 'basic_inventory', label: 'Basic Inventory', description: 'Products, services, quantities, and stock movements.', benefit: 'Prevent stock drift and manual counting errors.', category: 'Core Operations', minPlan: 'starter' },
  { key: 'supplier_management', label: 'Supplier & Procurement', description: 'Vendor directory and purchase orders.', benefit: 'Streamline purchasing and receiving.', category: 'Core Operations', minPlan: 'starter' },
  { key: 'basic_reporting', label: 'Standard Reporting', description: 'Core financial summaries and CSV/PDF exports.', benefit: 'Share accurate statements anytime.', category: 'Finance & Analytics', minPlan: 'starter' },
  { key: 'standard_notifications', label: 'Standard Alerts', description: 'Low-stock, overdue invoice, and system alerts.', benefit: 'Stay ahead of urgent operational issues.', category: 'Automation & Alerts', minPlan: 'starter' },
  { key: 'data_export', label: 'Business Record Export', description: 'Full JSON/CSV export of organization records.', benefit: 'Your business data always remains accessible and portable.', category: 'Security & Enterprise', minPlan: 'starter' },
  { key: 'basic_ai', label: 'Basic AI Assistant', description: 'Ask general business questions and view simple summaries.', benefit: 'Instant clarity from verified database records.', category: 'AI Intelligence', minPlan: 'starter' },
  { key: 'advanced_finance_analytics', label: 'Advanced Financial Analytics', description: 'Deep margin, budget variance, and AR/AP ageing analytics.', benefit: 'Spot profitability shifts before month-end.', category: 'Finance & Analytics', minPlan: 'growth' },
  { key: 'automated_reports', label: 'Automated Management Reports', description: 'Recurring executive snapshots and variance memos.', benefit: 'Save hours of manual reporting preparation.', category: 'Finance & Analytics', minPlan: 'growth' },
  { key: 'advanced_inventory_insights', label: 'Advanced Inventory Insights', description: 'Turnover, valuation spread, and reorder prioritization.', benefit: 'Optimize working capital tied up in stock.', category: 'Core Operations', minPlan: 'growth' },
  { key: 'multi_branch', label: 'Multiple Branch Management', description: 'Manage operations across multiple company locations.', benefit: 'Scale seamlessly across offices or warehouses.', category: 'Core Operations', minPlan: 'growth' },
  { key: 'custom_alerts', label: 'Customizable Business Alerts', description: 'Custom inventory thresholds, revenue, and expense triggers.', benefit: 'Route tailored alerts to the right managers.', category: 'Automation & Alerts', minPlan: 'growth' },
  { key: 'advanced_customer_analytics', label: 'Advanced Customer Analytics', description: 'Repeat purchase tracking and account value segmentation.', benefit: 'Focus retention efforts on top accounts.', category: 'Finance & Analytics', minPlan: 'growth' },
  { key: 'custom_workflows', label: 'Automated Workflows', description: 'Rule-based automation across finance, stock, and projects.', benefit: 'Eliminate repetitive manual follow-ups.', category: 'Automation & Alerts', minPlan: 'growth' },
  { key: 'advanced_ai', label: 'Enhanced AI Copilot', description: 'Deep multi-turn analysis, history, and recommendations.', benefit: 'Higher-depth intelligence across connected modules.', category: 'AI Intelligence', minPlan: 'growth' },
  { key: 'ai_report_generation', label: 'AI Report Generation', description: 'Draft board-ready financial and operational reports.', benefit: 'Turn live data into executive memos in seconds.', category: 'AI Intelligence', minPlan: 'growth' },
  { key: 'ai_document_analysis', label: 'AI Document Analysis', description: 'Summarize contracts, invoices, and policy records.', benefit: 'Extract key dates and terms faster.', category: 'AI Intelligence', minPlan: 'growth' },
  { key: 'advanced_permissions', label: 'Advanced Permissions', description: 'Fine-grained module-level read/write role policies.', benefit: 'Protect sensitive financial and HR modules.', category: 'Security & Enterprise', minPlan: 'growth' },
  { key: 'email_integrations', label: 'Email Notification Integration', description: 'Automated email delivery for alerts and reminders.', benefit: 'Notify teams outside the dashboard automatically.', category: 'Automation & Alerts', minPlan: 'growth' },
  { key: 'specialist_agents', label: 'Specialist AI Workforce', description: 'Dedicated Finance, Sales, Inventory, HR, and Ops agents.', benefit: 'Domain-specific reasoning with tool traces and citations.', category: 'AI Intelligence', minPlan: 'business' },
  { key: 'predictive_analytics', label: 'Predictive Analytics', description: 'Forward-looking cash, sales, and demand projections.', benefit: 'Anticipate operational bottlenecks early.', category: 'Finance & Analytics', minPlan: 'business' },
  { key: 'anomaly_detection', label: 'Financial Anomaly Detection', description: 'Flags unusual expense spikes and overdue concentrations.', benefit: 'Catch billing errors or overspend immediately.', category: 'Finance & Analytics', minPlan: 'business' },
  { key: 'sales_forecasting', label: 'Sales Forecasting', description: 'Weighted pipeline and conversion trend modeling.', benefit: 'Improve revenue predictability each quarter.', category: 'Finance & Analytics', minPlan: 'business' },
  { key: 'inventory_forecasting', label: 'Inventory Demand Forecasting', description: 'Predict reorder windows based on sales velocity.', benefit: 'Reduce stockouts and over-ordering.', category: 'Core Operations', minPlan: 'business' },
  { key: 'custom_approvals', label: 'Custom Approval Systems', description: 'Multi-step human approval queues for critical actions.', benefit: 'Maintain governance as teams grow.', category: 'Automation & Alerts', minPlan: 'business' },
  { key: 'api_integrations', label: 'Advanced API & Integrations', description: 'External connectors and structured integration access.', benefit: 'Connect Meridian BMS with external tools.', category: 'Automation & Alerts', minPlan: 'business' },
  { key: 'expanded_audit_history', label: 'Expanded Audit History', description: 'Extended retention for financial and admin audit logs.', benefit: 'Support formal reviews and internal controls.', category: 'Security & Enterprise', minPlan: 'business' },
  { key: 'multi_agent_architecture', label: 'Configurable Multi-Agent AI', description: 'Tailor specialist orchestration routing and behavior.', benefit: 'Match AI workflows to complex enterprise structures.', category: 'AI Intelligence', minPlan: 'enterprise' },
  { key: 'custom_ai_assistants', label: 'Custom AI Assistants', description: 'Build department-specific internal AI assistants.', benefit: 'Embed company playbooks into daily workflows.', category: 'AI Intelligence', minPlan: 'enterprise' },
  { key: 'custom_ai_providers', label: 'Custom AI Provider Selection', description: 'Choose approved AI providers and deep reasoning models.', benefit: 'Meet internal procurement and governance rules.', category: 'AI Intelligence', minPlan: 'enterprise' },
  { key: 'ai_knowledge_bases', label: 'Custom AI Knowledge Bases', description: 'Ground AI responses in internal policies and SOPs.', benefit: 'Context-aware answers tailored to your business.', category: 'AI Intelligence', minPlan: 'enterprise' },
  { key: 'org_ai_instructions', label: 'Organization AI Instructions', description: 'Global tone, compliance, and reporting instructions.', benefit: 'Consistent executive output across every team.', category: 'AI Intelligence', minPlan: 'enterprise' },
  { key: 'sso_identity', label: 'Single Sign-On (SSO)', description: 'Enterprise identity provider and centralized access.', benefit: 'Simplify user provisioning and offboarding.', category: 'Security & Enterprise', minPlan: 'enterprise' },
  { key: 'custom_roles_enterprise', label: 'Enterprise Role Governance', description: 'Complex organizational hierarchy and custom role policies.', benefit: 'Least-privilege controls at enterprise scale.', category: 'Security & Enterprise', minPlan: 'enterprise' },
  { key: 'configurable_audit_retention', label: 'Configurable Audit Retention', description: 'Custom retention periods up to multi-year archives.', benefit: 'Align record retention with internal policy.', category: 'Security & Enterprise', minPlan: 'enterprise' },
  { key: 'webhook_alerts', label: 'Webhook Alert Routing', description: 'Push critical business events to external endpoints.', benefit: 'Integrate monitoring with SIEM or ops tools.', category: 'Automation & Alerts', minPlan: 'enterprise' },
];

const STARTER_TRUE: FeatureKey[] = [
  'core_dashboard',
  'core_finance',
  'basic_invoicing',
  'customer_management',
  'sales_tracking',
  'basic_inventory',
  'supplier_management',
  'basic_reporting',
  'standard_notifications',
  'data_export',
  'basic_ai',
];

const GROWTH_TRUE: FeatureKey[] = [
  ...STARTER_TRUE,
  'advanced_finance_analytics',
  'automated_reports',
  'advanced_inventory_insights',
  'multi_branch',
  'custom_alerts',
  'advanced_customer_analytics',
  'custom_workflows',
  'advanced_ai',
  'ai_report_generation',
  'ai_document_analysis',
  'advanced_permissions',
  'email_integrations',
];

const BUSINESS_TRUE: FeatureKey[] = [
  ...GROWTH_TRUE,
  'specialist_agents',
  'predictive_analytics',
  'anomaly_detection',
  'sales_forecasting',
  'inventory_forecasting',
  'custom_approvals',
  'api_integrations',
  'expanded_audit_history',
];

const ALL_FEATURE_KEYS = FEATURE_CATALOG.map((f) => f.key);

function buildFeatureMap(enabled: FeatureKey[]): Record<FeatureKey, boolean> {
  const set = new Set(enabled);
  const out = {} as Record<FeatureKey, boolean>;
  for (const key of ALL_FEATURE_KEYS) {
    out[key] = set.has(key);
  }
  return out;
}

export function createDefaultPlans(): SubscriptionPlan[] {
  return [
    {
      id: 'trial',
      name: 'Free Trial',
      tagline: '14-day evaluation',
      description: 'Explore core finance, operations, and enhanced AI Copilot before selecting a commercial plan. No payment card required.',
      sortOrder: 0,
      trialDays: 14,
      cardRequiredForTrial: false,
      pricing: {
        monthly: { USD: 0, UGX: 0, EUR: 0, GBP: 0, KES: 0 },
        annualDiscountPct: 0,
        taxRatePct: 0,
      },
      quotas: {
        maxEmployees: 5,
        maxBranches: 2,
        maxInventoryItems: 250,
        monthlyAiCredits: 150,
        storageGb: 2,
        maxWorkflowRules: 3,
        maxMonthlyWorkflowRuns: 50,
        maxApiCallsMonthly: 500,
        maxDocumentRecords: 100,
        auditRetentionDays: 30,
      },
      features: buildFeatureMap([...STARTER_TRUE, 'advanced_ai', 'custom_workflows', 'custom_alerts']),
      highlights: [
        '14-day full evaluation period',
        'No payment card required',
        '150 trial AI credits included',
        'All records preserved upon expiry',
      ],
      supportTier: 'Standard email support',
    },
    {
      id: 'starter',
      name: 'Starter',
      tagline: 'Entry plan for small businesses',
      description: 'Essential accounting, CRM, inventory, invoicing, and limited AI assistance for lean teams.',
      sortOrder: 1,
      pricing: {
        monthly: { USD: 29, UGX: 109000, EUR: 27, GBP: 23, KES: 3800 },
        annualDiscountPct: 15,
        taxRatePct: 18,
      },
      quotas: {
        maxEmployees: 3,
        maxBranches: 1,
        maxInventoryItems: 500,
        monthlyAiCredits: 200,
        storageGb: 5,
        maxWorkflowRules: 0,
        maxMonthlyWorkflowRuns: 0,
        maxApiCallsMonthly: 0,
        maxDocumentRecords: 200,
        auditRetentionDays: 90,
      },
      features: buildFeatureMap(STARTER_TRUE),
      highlights: [
        'Core finance, invoicing, CRM & inventory',
        'Up to 3 employees & 1 branch',
        '200 monthly AI credits (Basic Assistant)',
        'Standard low-stock & overdue alerts',
      ],
      supportTier: 'Standard support',
    },
    {
      id: 'growth',
      name: 'Growth',
      tagline: 'Intelligent management for expanding teams',
      description: 'Advanced analytics, multi-branch operations, automated workflows, and enhanced AI Copilot.',
      recommended: true,
      sortOrder: 2,
      pricing: {
        monthly: { USD: 79, UGX: 295000, EUR: 72, GBP: 62, KES: 10200 },
        annualDiscountPct: 20,
        taxRatePct: 18,
      },
      quotas: {
        maxEmployees: 10,
        maxBranches: 3,
        maxInventoryItems: 5000,
        monthlyAiCredits: 1000,
        storageGb: 25,
        maxWorkflowRules: 15,
        maxMonthlyWorkflowRuns: 500,
        maxApiCallsMonthly: 5000,
        maxDocumentRecords: 2000,
        auditRetentionDays: 180,
      },
      features: buildFeatureMap(GROWTH_TRUE),
      highlights: [
        'Everything in Starter',
        'Up to 10 employees & 3 branches',
        '1,000 monthly AI credits + report writer',
        'Automated workflows & custom alerts',
      ],
      supportTier: 'Priority business support',
    },
    {
      id: 'business',
      name: 'Business',
      tagline: 'Specialist AI operations & forecasting',
      description: 'Dedicated AI specialist agents, predictive analytics, anomaly detection, and advanced approvals.',
      sortOrder: 3,
      pricing: {
        monthly: { USD: 199, UGX: 745000, EUR: 184, GBP: 158, KES: 25800 },
        annualDiscountPct: 20,
        taxRatePct: 18,
      },
      quotas: {
        maxEmployees: 30,
        maxBranches: 10,
        maxInventoryItems: 25000,
        monthlyAiCredits: 4000,
        storageGb: 100,
        maxWorkflowRules: 60,
        maxMonthlyWorkflowRuns: 5000,
        maxApiCallsMonthly: 50000,
        maxDocumentRecords: 15000,
        auditRetentionDays: 365,
      },
      features: buildFeatureMap(BUSINESS_TRUE),
      highlights: [
        'Everything in Growth',
        'Up to 30 employees & 10 branches',
        '4,000 monthly AI credits (Specialist Agents)',
        'Anomaly detection & forecasting',
      ],
      supportTier: 'Priority support',
    },
    {
      id: 'enterprise',
      name: 'Enterprise',
      tagline: 'Custom contracts & full AI architecture',
      description: 'Configurable multi-agent AI, custom model providers, SSO, advanced governance, and negotiated SLAs.',
      sortOrder: 4,
      pricing: {
        monthly: { USD: 499, UGX: 1850000, EUR: 460, GBP: 395, KES: 64500 },
        annualDiscountPct: 20,
        taxRatePct: 18,
        isCustomContact: true,
      },
      quotas: {
        maxEmployees: 250,
        maxBranches: 50,
        maxInventoryItems: 250000,
        monthlyAiCredits: 20000,
        storageGb: 1000,
        maxWorkflowRules: 250,
        maxMonthlyWorkflowRuns: 50000,
        maxApiCallsMonthly: 500000,
        maxDocumentRecords: 100000,
        auditRetentionDays: 1825,
      },
      features: buildFeatureMap(ALL_FEATURE_KEYS),
      highlights: [
        'Everything in Business',
        '250 employee seats & 50 branches (negotiable)',
        '20,000 monthly AI credits & custom providers',
        'SSO, custom audit retention & SLA',
      ],
      supportTier: 'Dedicated onboarding & SLA',
    },
  ];
}

export function createDefaultAiCreditPacks(): AiCreditPack[] {
  return [
    {
      id: 'pack_500',
      name: '500 AI Credits',
      credits: 500,
      prices: { USD: 12, UGX: 45000, EUR: 11, GBP: 10, KES: 1550 },
      description: 'Top up for additional business queries and document reviews.',
      enabled: true,
    },
    {
      id: 'pack_2000',
      name: '2,000 AI Credits',
      credits: 2000,
      prices: { USD: 39, UGX: 145000, EUR: 36, GBP: 31, KES: 5050 },
      description: 'Recommended pack for growing teams running frequent reports.',
      enabled: true,
    },
    {
      id: 'pack_10000',
      name: '10,000 AI Credits',
      credits: 10000,
      prices: { USD: 149, UGX: 555000, EUR: 138, GBP: 118, KES: 19250 },
      description: 'High-volume credit pack for specialist multi-agent operations.',
      enabled: true,
    },
  ];
}

export function createDefaultAddons(): AddonCatalogItem[] {
  return [
    {
      id: 'addon_seats_5',
      name: 'Extra Employee Seats (5-pack)',
      description: 'Add 5 additional employee profiles to your active plan quota.',
      unitLabel: 'per 5 seats / month',
      monthlyPrices: { USD: 15, UGX: 56000, EUR: 14, GBP: 12, KES: 1950 },
      enabled: true,
    },
    {
      id: 'addon_storage_50',
      name: 'Additional Document Storage (50 GB)',
      description: 'Expand document archive capacity for contracts and receipts.',
      unitLabel: 'per 50 GB / month',
      monthlyPrices: { USD: 10, UGX: 37500, EUR: 9, GBP: 8, KES: 1300 },
      enabled: true,
    },
    {
      id: 'addon_branch',
      name: 'Additional Branch Location',
      description: 'Enable one extra branch or warehouse location.',
      unitLabel: 'per branch / month',
      monthlyPrices: { USD: 19, UGX: 71000, EUR: 17, GBP: 15, KES: 2450 },
      enabled: true,
    },
  ];
}

export function createDefaultProviderConfig(): PaymentProviderConfig {
  return {
    flutterwaveEnabled: true,
    flutterwaveEnvironment: 'sandbox',
    flutterwaveSupportedCurrencies: ['USD', 'UGX', 'EUR', 'GBP', 'KES'],
    ugandaMobileMoneyEnabled: true,
    googlePayEnabled: false, // Mandatory: disabled until verified merchant/processor approval
    googlePayMerchantStatus: 'unverified',
    googlePayNotes:
      'Google Pay is disabled until merchant country eligibility and processor tokenization approval (e.g., Flutterwave Uganda) are verified in production.',
    gracePeriodDays: 7,
    aiCreditPacksEnabled: true,
    updatedAt: new Date().toISOString(),
  };
}

// ---------- Pure Calculation & Entitlement Logic ----------

export const PLAN_RANK: Record<PlanId, number> = {
  trial: 1,
  starter: 1,
  growth: 2,
  business: 3,
  enterprise: 4,
};

export function formatMoney(amount: number, currency: SupportedCurrency): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: currency === 'UGX' ? 0 : 2,
      minimumFractionDigits: currency === 'UGX' ? 0 : 2,
    }).format(safe);
  } catch {
    return `${currency} ${safe.toFixed(currency === 'UGX' ? 0 : 2)}`;
  }
}

export function getPlanPrice(
  plan: SubscriptionPlan,
  currency: SupportedCurrency,
  interval: BillingInterval,
): { unitMonthly: number; billedTotal: number; savingsAmount: number } {
  const monthly = plan.pricing.monthly[currency] ?? plan.pricing.monthly.USD ?? 0;
  if (interval === 'monthly') {
    return { unitMonthly: monthly, billedTotal: monthly, savingsAmount: 0 };
  }
  const fullYear = monthly * 12;
  const discountPct = Math.max(0, Math.min(60, plan.pricing.annualDiscountPct || 0));
  const discountedYear = Math.round(fullYear * (1 - discountPct / 100));
  return {
    unitMonthly: Math.round((discountedYear / 12) * 100) / 100,
    billedTotal: discountedYear,
    savingsAmount: Math.max(0, fullYear - discountedYear),
  };
}

export function calculateCheckoutTotal(params: {
  plan: SubscriptionPlan;
  currency: SupportedCurrency;
  interval: BillingInterval;
  coupon?: CouponRecord | null;
  currentSubscription?: OrganizationSubscription | null;
  currentPlan?: SubscriptionPlan | null;
  now?: Date;
}): {
  subtotal: number;
  discountAmount: number;
  prorationCredit: number;
  taxableAmount: number;
  taxRatePct: number;
  taxAmount: number;
  total: number;
  couponValid: boolean;
  couponReason?: string;
} {
  const { plan, currency, interval, coupon, currentSubscription, currentPlan, now = new Date() } = params;
  const price = getPlanPrice(plan, currency, interval);
  const subtotal = price.billedTotal;

  // Coupon validation
  let discountAmount = 0;
  let couponValid = false;
  let couponReason: string | undefined;
  if (coupon) {
    const today = now.toISOString().slice(0, 10);
    if (!coupon.active) {
      couponReason = 'Coupon is inactive.';
    } else if (today < coupon.validFrom || today > coupon.validUntil) {
      couponReason = 'Coupon is outside its validity period.';
    } else if (coupon.maxRedemptions > 0 && coupon.redemptionsCount >= coupon.maxRedemptions) {
      couponReason = 'Coupon redemption limit has been reached.';
    } else if (coupon.applicablePlans.length > 0 && !coupon.applicablePlans.includes(plan.id)) {
      couponReason = `Coupon does not apply to the ${plan.name} plan.`;
    } else if (coupon.discountType === 'fixed' && coupon.currency && coupon.currency !== currency) {
      couponReason = `Fixed coupon only applies to ${coupon.currency}.`;
    } else {
      couponValid = true;
      discountAmount =
        coupon.discountType === 'percent'
          ? Math.round((subtotal * Math.min(100, Math.max(0, coupon.discountValue))) / 100 * 100) / 100
          : Math.min(subtotal, Math.max(0, coupon.discountValue));
    }
  }

  // Proration credit when upgrading from an active paid plan
  let prorationCredit = 0;
  if (
    currentSubscription &&
    currentPlan &&
    currentSubscription.status === 'active' &&
    currentSubscription.planId !== 'trial' &&
    currentSubscription.currency === currency &&
    PLAN_RANK[plan.id] > PLAN_RANK[currentPlan.id]
  ) {
    const startMs = new Date(currentSubscription.currentPeriodStart).getTime();
    const endMs = new Date(currentSubscription.currentPeriodEnd).getTime();
    const nowMs = now.getTime();
    if (endMs > startMs && endMs > nowMs) {
      const remainingRatio = Math.min(1, Math.max(0, (endMs - nowMs) / (endMs - startMs)));
      const oldPrice = getPlanPrice(currentPlan, currency, currentSubscription.billingInterval).billedTotal;
      prorationCredit = Math.round(oldPrice * remainingRatio * 100) / 100;
      prorationCredit = Math.min(prorationCredit, Math.max(0, subtotal - discountAmount));
    }
  }

  const taxableAmount = Math.max(0, subtotal - discountAmount - prorationCredit);
  const taxRatePct = Math.max(0, Math.min(50, plan.pricing.taxRatePct || 0));
  const taxAmount =
    currency === 'UGX'
      ? Math.round((taxableAmount * taxRatePct) / 100)
      : Math.round(((taxableAmount * taxRatePct) / 100) * 100) / 100;
  const total =
    currency === 'UGX'
      ? Math.round(taxableAmount + taxAmount)
      : Math.round((taxableAmount + taxAmount) * 100) / 100;

  return {
    subtotal,
    discountAmount,
    prorationCredit,
    taxableAmount,
    taxRatePct,
    taxAmount,
    total,
    couponValid,
    couponReason,
  };
}

export function isSubscriptionEntitledForPaidFeatures(
  sub: OrganizationSubscription | null | undefined,
  now: Date = new Date(),
): { entitled: boolean; readOnly: boolean; reason: string } {
  if (!sub) {
    return { entitled: false, readOnly: true, reason: 'No active subscription found for this organization.' };
  }
  const nowMs = now.getTime();
  if (sub.status === 'active') {
    return { entitled: true, readOnly: false, reason: 'Active subscription.' };
  }
  if (sub.status === 'trialing') {
    const endMs = sub.trialEndsAt ? new Date(sub.trialEndsAt).getTime() : new Date(sub.currentPeriodEnd).getTime();
    if (endMs > nowMs) return { entitled: true, readOnly: false, reason: 'Active free trial.' };
    return { entitled: false, readOnly: true, reason: 'Free trial has expired. Your records remain safe and exportable.' };
  }
  if (sub.status === 'past_due') {
    const graceMs = sub.gracePeriodEndsAt ? new Date(sub.gracePeriodEndsAt).getTime() : 0;
    if (graceMs > nowMs) {
      return {
        entitled: true,
        readOnly: false,
        reason: 'Payment past due — workspace active during grace period.',
      };
    }
    return {
      entitled: false,
      readOnly: true,
      reason: 'Grace period ended due to unpaid renewal. Records remain accessible for viewing and export.',
    };
  }
  if (sub.status === 'canceled') {
    const endMs = new Date(sub.currentPeriodEnd).getTime();
    if (sub.cancelAtPeriodEnd && endMs > nowMs) {
      return {
        entitled: true,
        readOnly: false,
        reason: `Canceled — full access continues until ${sub.currentPeriodEnd.slice(0, 10)}.`,
      };
    }
    return {
      entitled: false,
      readOnly: true,
      reason: 'Subscription canceled. Your records remain viewable and exportable.',
    };
  }
  return {
    entitled: false,
    readOnly: true,
    reason: `Subscription is ${sub.status.replace(/_/g, ' ')}. Upgrade or resolve billing to restore paid features.`,
  };
}

export function resolveEffectiveQuotas(
  plan: SubscriptionPlan,
  sub: OrganizationSubscription,
): PlanQuotas {
  return {
    ...plan.quotas,
    ...(sub.customQuotaOverrides || {}),
  };
}

export function getAiCreditBalance(plan: SubscriptionPlan, sub: OrganizationSubscription): {
  monthlyAllowance: number;
  usedThisPeriod: number;
  addonCredits: number;
  remainingTotal: number;
  utilizationPct: number;
} {
  const quotas = resolveEffectiveQuotas(plan, sub);
  const monthlyAllowance = Math.max(0, quotas.monthlyAiCredits);
  const usedThisPeriod = Math.max(0, sub.aiCreditsUsedThisPeriod || 0);
  const addonCredits = Math.max(0, sub.addonCreditsRemaining || 0);
  const monthlyRemaining = Math.max(0, monthlyAllowance - usedThisPeriod);
  const remainingTotal = monthlyRemaining + addonCredits;
  const utilizationPct = monthlyAllowance > 0 ? Math.min(100, Math.round((usedThisPeriod / monthlyAllowance) * 100)) : 100;
  return {
    monthlyAllowance,
    usedThisPeriod,
    addonCredits,
    remainingTotal,
    utilizationPct,
  };
}

export function evaluateFeatureAccess(params: {
  subscription: OrganizationSubscription | null | undefined;
  plan: SubscriptionPlan | null | undefined;
  feature: FeatureKey;
  now?: Date;
}): { allowed: boolean; requiredPlan: PlanId; reason: string; readOnlyDataSafe: boolean } {
  const meta = FEATURE_CATALOG.find((f) => f.key === params.feature);
  const requiredPlan = meta?.minPlan || 'starter';

  // Core data export and basic viewing ALWAYS stay available so customers are never locked out of their data
  if (params.feature === 'data_export' || params.feature === 'core_dashboard') {
    return {
      allowed: true,
      requiredPlan: 'starter',
      reason: 'Always enabled to protect access to your business records.',
      readOnlyDataSafe: true,
    };
  }

  const state = isSubscriptionEntitledForPaidFeatures(params.subscription, params.now);
  if (!state.entitled || !params.subscription || !params.plan) {
    return {
      allowed: false,
      requiredPlan,
      reason: state.reason,
      readOnlyDataSafe: true,
    };
  }

  const override = params.subscription.customFeatureOverrides?.[params.feature];
  const enabled = override !== undefined ? override : Boolean(params.plan.features[params.feature]);
  if (!enabled) {
    return {
      allowed: false,
      requiredPlan,
      reason: `${meta?.label || params.feature} requires the ${requiredPlan.charAt(0).toUpperCase() + requiredPlan.slice(1)} plan or higher.`,
      readOnlyDataSafe: false,
    };
  }

  return {
    allowed: true,
    requiredPlan,
    reason: `Included in ${params.plan.name}.`,
    readOnlyDataSafe: false,
  };
}

export function getAiCreditCost(params: {
  specialist: string;
  mode: 'fast' | 'deep';
}): number {
  const isDeep = params.mode === 'deep';
  const isSpecialist = params.specialist !== 'auto' && params.specialist !== 'executive';
  if (isDeep) return isSpecialist ? 8 : 5;
  return isSpecialist ? 3 : 2;
}

export function computeSaasAnalytics(params: {
  subscriptions: OrganizationSubscription[];
  payments: SubscriptionPayment[];
  plans: SubscriptionPlan[];
  aiTransactions: AiCreditTransaction[];
}) {
  const planMap = new Map(params.plans.map((p) => [p.id, p]));
  const activeSubs = params.subscriptions.filter((s) => s.status === 'active');
  const trialingSubs = params.subscriptions.filter((s) => s.status === 'trialing');
  const canceledSubs = params.subscriptions.filter((s) => s.status === 'canceled' || s.status === 'expired');

  // Normalize recurring revenue in USD-equivalent using plan's USD monthly price for honest cross-currency reporting
  let mrrUsd = 0;
  const revenueByPlan: Record<string, { planName: string; count: number; mrrUsd: number }> = {};
  for (const s of activeSubs) {
    const plan = planMap.get(s.planId);
    if (!plan) continue;
    const price = getPlanPrice(plan, 'USD', s.billingInterval);
    mrrUsd += price.unitMonthly;
    if (!revenueByPlan[s.planId]) {
      revenueByPlan[s.planId] = { planName: plan.name, count: 0, mrrUsd: 0 };
    }
    revenueByPlan[s.planId].count += 1;
    revenueByPlan[s.planId].mrrUsd += price.unitMonthly;
  }

  const arrUsd = Math.round(mrrUsd * 12 * 100) / 100;
  const arpoUsd = activeSubs.length > 0 ? Math.round((mrrUsd / activeSubs.length) * 100) / 100 : 0;
  const churnBase = activeSubs.length + canceledSubs.length;
  const churnRatePct = churnBase > 0 ? Math.round((canceledSubs.length / churnBase) * 1000) / 10 : 0;

  const successfulPayments = params.payments.filter((p) => p.status === 'successful');
  const failedPayments = params.payments.filter((p) => p.status === 'failed');
  const paymentAttemptsTotal = successfulPayments.length + failedPayments.length;
  const paymentSuccessRatePct =
    paymentAttemptsTotal > 0 ? Math.round((successfulPayments.length / paymentAttemptsTotal) * 1000) / 10 : 0;
  const failedPaymentRatePct =
    paymentAttemptsTotal > 0 ? Math.round((failedPayments.length / paymentAttemptsTotal) * 1000) / 10 : 0;

  const totalAiCreditsConsumed = params.aiTransactions
    .filter((t) => t.delta < 0)
    .reduce((sum, t) => sum + Math.abs(t.delta), 0);

  return {
    totalOrganizations: params.subscriptions.length,
    activeSubscriptions: activeSubs.length,
    trialOrganizations: trialingSubs.length,
    canceledOrganizations: canceledSubs.length,
    pastDueOrganizations: params.subscriptions.filter((s) => s.status === 'past_due').length,
    mrrUsd: Math.round(mrrUsd * 100) / 100,
    arrUsd,
    arpoUsd,
    churnRatePct,
    paymentSuccessRatePct,
    failedPaymentRatePct,
    totalSuccessfulPayments: successfulPayments.length,
    totalFailedPayments: failedPayments.length,
    totalAiCreditsConsumed,
    revenueByPlan: Object.values(revenueByPlan),
  };
}

export function getRequiredFeatureForAiRequest(specialist: string, mode: 'fast' | 'deep'): FeatureKey {
  if (mode === 'deep') return 'advanced_ai';
  if (specialist === 'reporting') return 'ai_report_generation';
  if (['finance', 'sales', 'inventory', 'hr', 'operations'].includes(specialist)) {
    return 'specialist_agents';
  }
  return 'basic_ai';
}

export function getMinimumPlanName(planId: PlanId): string {
  return planId.charAt(0).toUpperCase() + planId.slice(1);
}
