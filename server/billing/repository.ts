import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AddonCatalogItem,
  AiCreditPack,
  AiCreditTransaction,
  AlertRuleConfig,
  BillingProfile,
  CouponRecord,
  OrganizationSubscription,
  PaymentAttempt,
  PaymentProviderConfig,
  PaymentWebhookEvent,
  RefundRecord,
  SubscriptionAuditLog,
  SubscriptionInvoice,
  SubscriptionPayment,
  SubscriptionPlan,
} from '../../src/lib/saas.ts';
import {
  createDefaultAddons,
  createDefaultAiCreditPacks,
  createDefaultPlans,
  createDefaultProviderConfig,
} from '../../src/lib/saas.ts';

export interface OrgAiGovernanceConfig {
  orgId: string;
  customInstructions: string;
  preferredProvider: 'gemini' | 'openai' | 'anthropic';
  defaultMode: 'fast' | 'deep';
  updatedByEmail: string;
  updatedAt: string;
}

export interface SupportOrDataRequest {
  id: string;
  orgId: string;
  orgName: string;
  userEmail: string;
  userUid: string;
  type: 'support' | 'addon_inquiry' | 'data_export' | 'account_deletion' | 'enterprise_quote';
  subject: string;
  details: string;
  status: 'open' | 'in_review' | 'resolved';
  createdAt: string;
  updatedAt: string;
}

export interface BackupRecordMeta {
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
}

export interface SaasDatabaseStateV2 {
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
  orgAiConfigs: Record<string, OrgAiGovernanceConfig>;
  supportRequests: SupportOrDataRequest[];
  backupsMeta: BackupRecordMeta[];
  lastMigratedAt?: string;
}

export const CURRENT_SCHEMA_VERSION = 2;

export function createInitialSaasState(): SaasDatabaseStateV2 {
  return {
    version: CURRENT_SCHEMA_VERSION,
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
    orgAiConfigs: {},
    supportRequests: [],
    backupsMeta: [],
    lastMigratedAt: new Date().toISOString(),
  };
}

/**
 * Idempotent forward migration from v1 (or partial JSON payloads) to v2.
 * Preserves all existing commercial records, audit trails, subscriptions, and webhooks.
 */
export function migrateSaasState(raw: unknown): { state: SaasDatabaseStateV2; migrated: boolean; fromVersion: number } {
  const base = createInitialSaasState();
  const parsed = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Partial<SaasDatabaseStateV2>) : {};
  const fromVersion = typeof parsed.version === 'number' && Number.isFinite(parsed.version) ? parsed.version : 0;
  const migrated = fromVersion < CURRENT_SCHEMA_VERSION;

  const state: SaasDatabaseStateV2 = {
    version: CURRENT_SCHEMA_VERSION,
    plans: Array.isArray(parsed.plans) && parsed.plans.length > 0 ? parsed.plans : base.plans,
    aiCreditPacks:
      Array.isArray(parsed.aiCreditPacks) && parsed.aiCreditPacks.length > 0
        ? parsed.aiCreditPacks
        : base.aiCreditPacks,
    addons: Array.isArray(parsed.addons) && parsed.addons.length > 0 ? parsed.addons : base.addons,
    providerConfig: parsed.providerConfig
      ? { ...base.providerConfig, ...parsed.providerConfig }
      : base.providerConfig,
    subscriptions: parsed.subscriptions && typeof parsed.subscriptions === 'object' ? parsed.subscriptions : {},
    billingProfiles: parsed.billingProfiles && typeof parsed.billingProfiles === 'object' ? parsed.billingProfiles : {},
    invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
    payments: Array.isArray(parsed.payments) ? parsed.payments : [],
    paymentAttempts: Array.isArray(parsed.paymentAttempts) ? parsed.paymentAttempts : [],
    webhookEvents: Array.isArray(parsed.webhookEvents) ? parsed.webhookEvents : [],
    aiCreditTransactions: Array.isArray(parsed.aiCreditTransactions) ? parsed.aiCreditTransactions : [],
    coupons: Array.isArray(parsed.coupons) ? parsed.coupons : [],
    alertRules: Array.isArray(parsed.alertRules) ? parsed.alertRules : [],
    refunds: Array.isArray(parsed.refunds) ? parsed.refunds : [],
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    orgAiConfigs: parsed.orgAiConfigs && typeof parsed.orgAiConfigs === 'object' ? parsed.orgAiConfigs : {},
    supportRequests: Array.isArray(parsed.supportRequests) ? parsed.supportRequests : [],
    backupsMeta: Array.isArray(parsed.backupsMeta) ? parsed.backupsMeta : [],
    lastMigratedAt: migrated ? new Date().toISOString() : parsed.lastMigratedAt || new Date().toISOString(),
  };

  return { state, migrated, fromVersion };
}

export interface StorageBackendStatus {
  activeBackend: 'file_transactional';
  requestedBackend: string;
  schemaVersion: number;
  durableMultiInstance: boolean;
  firestoreAdminReady: boolean;
  notes: string;
  backupCount: number;
  lastBackupAt?: string;
}

/**
 * Serialized atomic transaction repository for SaaS billing state.
 * Uses an in-process async mutex + atomic write-rename + SHA-256 checksummed backups.
 *
 * NOTE: On Google-hosted (Starter Tier) Firebase projects, server-side Firestore writes
 * via firebase-admin require IAM roles not available until upgraded to a standard GCP project.
 */
export class TransactionalBillingRepository {
  private readonly dataDir: string;
  private readonly dbFile: string;
  private readonly backupDir: string;
  private cached: SaasDatabaseStateV2 | null = null;
  private mutex: Promise<void> = Promise.resolve();

  constructor(baseDir: string = path.resolve(process.cwd(), 'data')) {
    this.dataDir = path.resolve(baseDir);
    this.dbFile = path.join(this.dataDir, 'saas-billing.json');
    this.backupDir = path.join(this.dataDir, 'backups');
  }

  private ensureDirs(): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }
  }

  private atomicWrite(filePath: string, content: string): void {
    const tmpFile = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`;
    fs.writeFileSync(tmpFile, content, 'utf-8');
    fs.renameSync(tmpFile, filePath);
  }

  load(): SaasDatabaseStateV2 {
    if (this.cached) return this.cached;
    this.ensureDirs();
    try {
      if (fs.existsSync(this.dbFile)) {
        const raw = JSON.parse(fs.readFileSync(this.dbFile, 'utf-8'));
        const { state, migrated } = migrateSaasState(raw);
        this.cached = state;
        if (migrated) {
          this.persist(state);
        }
        return state;
      }
    } catch (err) {
      console.error('Failed to read billing store, initializing fresh v2 store:', err instanceof Error ? err.message : String(err));
    }
    const fresh = createInitialSaasState();
    this.cached = fresh;
    this.persist(fresh);
    return fresh;
  }

  persist(state: SaasDatabaseStateV2): void {
    this.cached = state;
    try {
      this.ensureDirs();
      this.atomicWrite(this.dbFile, JSON.stringify(state, null, 2));
    } catch (err) {
      console.error('Failed to persist billing store:', err instanceof Error ? err.message : String(err));
      throw new Error('Unable to persist billing state atomically.');
    }
  }

  /**
   * Executes a read-modify-write callback strictly serialized through an async mutex.
   * Rolls back in-memory cache if the callback throws before commit.
   */
  async withTransaction<T>(fn: (state: SaasDatabaseStateV2) => T | Promise<T>, options?: { commit?: boolean }): Promise<T> {
    const commit = options?.commit !== false;
    let release!: () => void;
    const prev = this.mutex;
    this.mutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      const current = this.load();
      const snapshot = structuredClone(current);
      try {
        const result = await fn(current);
        if (commit) {
          this.persist(current);
        }
        return result;
      } catch (err) {
        this.cached = snapshot;
        throw err;
      }
    } finally {
      release();
    }
  }

  /**
   * Creates a checksummed snapshot backup under data/backups/ and retains the most recent 10 files.
   */
  createBackup(createdBy: string): BackupRecordMeta {
    this.ensureDirs();
    const state = this.load();
    const serialized = JSON.stringify(state, null, 2);
    const sha256 = crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const id = `bkp_${crypto.randomBytes(5).toString('hex')}`;
    const filename = `saas-billing-${stamp}-${id}.json`;
    const targetPath = path.resolve(this.backupDir, filename);

    // Path confinement check
    if (!targetPath.startsWith(this.backupDir + path.sep)) {
      throw new Error('Invalid backup target path.');
    }

    this.atomicWrite(targetPath, serialized);
    const meta: BackupRecordMeta = {
      id,
      filename,
      sha256,
      sizeBytes: Buffer.byteLength(serialized, 'utf8'),
      schemaVersion: state.version,
      subscriptionCount: Object.keys(state.subscriptions).length,
      invoiceCount: state.invoices.length,
      paymentCount: state.payments.length,
      createdAt: new Date().toISOString(),
      createdBy,
    };

    state.backupsMeta.unshift(meta);
    if (state.backupsMeta.length > 10) {
      const evicted = state.backupsMeta.splice(10);
      for (const old of evicted) {
        const oldPath = path.resolve(this.backupDir, path.basename(old.filename));
        if (oldPath.startsWith(this.backupDir + path.sep) && fs.existsSync(oldPath)) {
          fs.unlinkSync(oldPath);
        }
      }
    }
    this.persist(state);
    return meta;
  }

  /**
   * Restores billing state from a previously recorded backup after verifying its SHA-256 checksum.
   */
  restoreBackup(filename: string): SaasDatabaseStateV2 {
    this.ensureDirs();
    const safeName = path.basename(filename);
    const state = this.load();
    const recorded = state.backupsMeta.find((b) => b.filename === safeName);
    if (!recorded) {
      throw new Error('Backup record not found in registry.');
    }
    const targetPath = path.resolve(this.backupDir, safeName);
    if (!targetPath.startsWith(this.backupDir + path.sep) || !fs.existsSync(targetPath)) {
      throw new Error('Backup file is missing or invalid.');
    }
    const rawText = fs.readFileSync(targetPath, 'utf-8');
    const actualHash = crypto.createHash('sha256').update(rawText, 'utf8').digest('hex');
    if (actualHash !== recorded.sha256) {
      throw new Error('Backup integrity check failed (SHA-256 mismatch). Restore aborted.');
    }
    const { state: restored } = migrateSaasState(JSON.parse(rawText));
    restored.backupsMeta = state.backupsMeta;
    this.persist(restored);
    return restored;
  }

  getStatus(): StorageBackendStatus {
    const state = this.load();
    const requested = (process.env.BILLING_STORAGE_BACKEND || 'file_transactional').trim().toLowerCase();
    return {
      activeBackend: 'file_transactional',
      requestedBackend: requested,
      schemaVersion: state.version,
      durableMultiInstance: false,
      firestoreAdminReady: false,
      notes:
        'Using mutex-serialized atomic local JSON storage with SHA-256 backups. For multi-instance cloud durability via Firebase Admin SDK, upgrade the GCP project from Starter Tier and attach roles/datastore.user.',
      backupCount: state.backupsMeta.length,
      lastBackupAt: state.backupsMeta[0]?.createdAt,
    };
  }
}

export const defaultBillingRepo = new TransactionalBillingRepository();
