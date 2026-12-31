import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { useSubscription } from '../context/SubscriptionContext';
import { UpgradeGate } from '../components/UpgradeGate';
import { Button, PageHeader, StatusText } from '../components/ui';
import type { ModuleKey } from '../lib/types';

interface HealthStatus {
  ok: boolean;
  version?: string;
  aiConfigured: boolean;
  aiProviders?: { id: string; configured: boolean }[];
  authConfigured: boolean;
  billing?: {
    flutterwaveConfigured: boolean;
    flutterwaveEnvironment: string;
    webhookConfigured: boolean;
  };
  googlePay?: {
    enabled: boolean;
    status: string;
    reason: string;
  };
  storage?: {
    activeBackend: string;
    schemaVersion: number;
    durableMultiInstance: boolean;
    firestoreAdminReady: boolean;
    notes: string;
    backupCount: number;
  };
  models?: { fast: string; deep: string };
}

export function IntegrationsView({ onNavigate }: { onNavigate?: (mod: ModuleKey) => void }) {
  const { hasFeature, providerStatus } = useSubscription();
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [checking, setChecking] = useState(false);

  const checkRuntime = async () => {
    setChecking(true);
    try {
      const resp = await fetch('/api/health');
      if (resp.ok) {
        setHealth((await resp.json()) as HealthStatus);
      } else {
        setHealth(null);
      }
    } catch {
      setHealth(null);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void checkRuntime();
  }, []);

  const flwConfigured = health?.billing?.flutterwaveConfigured ?? false;
  const flwEnv = health?.billing?.flutterwaveEnvironment || providerStatus?.flutterwaveEnvironment || 'simulated_sandbox';
  const apiEntitled = hasFeature('api_integrations');

  const isAiConfigured = (id: string) =>
    health?.aiProviders?.find((p) => p.id === id)?.configured ?? false;

  const services = [
    {
      name: 'Gemini AI Intelligence',
      category: 'AI Provider',
      status: health?.aiConfigured && isAiConfigured('gemini') ? 'active' : 'inactive',
      detail: isAiConfigured('gemini')
        ? `Server-side adapter ready (${health?.models?.fast || 'gemini-3.5-flash-lite'} & ${health?.models?.deep || 'gemini-helium'}) with deterministic analytics & schema output.`
        : 'Server GEMINI_API_KEY is not configured in environment secrets.',
    },
    {
      name: 'OpenAI (GPT-4o / Mini)',
      category: 'Multi-Provider AI',
      status: isAiConfigured('openai') ? 'active' : 'draft',
      detail: isAiConfigured('openai')
        ? 'Server OPENAI_API_KEY detected. Ready for Enterprise multi-provider routing.'
        : 'Adapter implemented in server/ai/provider.ts. Inactive until OPENAI_API_KEY is added to server secrets.',
    },
    {
      name: 'Anthropic (Claude 3.5)',
      category: 'Multi-Provider AI',
      status: isAiConfigured('anthropic') ? 'active' : 'draft',
      detail: isAiConfigured('anthropic')
        ? 'Server ANTHROPIC_API_KEY detected. Ready for Enterprise multi-provider routing.'
        : 'Adapter implemented in server/ai/provider.ts. Inactive until ANTHROPIC_API_KEY is added to server secrets.',
    },
    {
      name: 'Firebase Authentication & Firestore',
      category: 'Core Database & Auth',
      status: health?.authConfigured ? 'active' : 'inactive',
      detail: health?.authConfigured
        ? 'Live multi-tenant Firestore persistence, security rules, and verified Google Sign-In active.'
        : 'Firebase configuration missing on server.',
    },
    {
      name: 'SaaS Billing Storage Engine',
      category: 'Billing Durability',
      status: health?.storage?.durableMultiInstance ? 'active' : 'draft',
      detail: health?.storage
        ? `Backend: ${health.storage.activeBackend} (schema v${health.storage.schemaVersion}, ${health.storage.backupCount} SHA-256 backups). ${health.storage.notes}`
        : 'Mutex-serialized atomic local JSON store with SHA-256 backups.',
    },
    {
      name: 'Flutterwave Billing Gateway',
      category: 'SaaS Payments (UGX & Global)',
      status: flwConfigured ? 'active' : 'draft',
      detail: flwConfigured
        ? `Server keys configured (${flwEnv}). Webhook hash verification ${health?.billing?.webhookConfigured ? 'enabled' : 'pending FLW_SECRET_HASH'}.`
        : 'Server credentials not yet set (FLW_SECRET_KEY / FLW_SECRET_HASH). Running in clearly labeled simulated sandbox mode.',
    },
    {
      name: 'Google Pay Wallet',
      category: 'Digital Wallet Readiness',
      status: health?.googlePay?.enabled || providerStatus?.googlePayEnabled ? 'active' : 'inactive',
      detail: health?.googlePay?.reason || providerStatus?.googlePayReason || 'Disabled (google_pay_enabled = false) pending Uganda merchant eligibility and processor tokenization approval.',
    },
    {
      name: 'Email / SMTP Notifications',
      category: 'Communications',
      status: 'draft',
      detail: 'Not connected. Requires external SMTP or transactional email server credentials.',
    },
    {
      name: 'External Object Storage (S3 / Cloud Storage)',
      category: 'Document Storage',
      status: 'draft',
      detail: 'Documents module stores controlled metadata and verified external HTTPS links.',
    },
  ];

  return (
    <div>
      <PageHeader
        title="Integrations & Runtime Status"
        subtitle="Honest live status of configured services, multi-provider AI slots, storage durability, and API reference"
        actions={
          <div className="flex items-center gap-2">
            <a
              href="/api/docs"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-ink bg-surface border border-line-strong rounded-md hover:bg-secondary transition-colors"
            >
              API Docs
              <ExternalLink className="w-3 h-3" />
            </a>
            <Button variant="secondary" size="sm" onClick={() => void checkRuntime()} disabled={checking}>
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              Check status
            </Button>
          </div>
        }
      />

      {!apiEntitled && (
        <div className="mb-5">
          <UpgradeGate
            compact
            featureKey="api_integrations"
            onUpgrade={() => onNavigate?.('billing')}
          />
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-4">
        {services.map((svc) => (
          <div key={svc.name} className="bg-surface border border-line rounded-lg p-5 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[14px] font-semibold text-ink">{svc.name}</h2>
                <p className="text-[11px] font-medium uppercase tracking-[0.05em] text-ink-muted mt-0.5">{svc.category}</p>
              </div>
              <StatusText status={svc.status === 'active' ? 'active' : svc.status === 'inactive' ? 'inactive' : 'draft'} />
            </div>
            <p className="text-xs text-ink-secondary leading-relaxed">{svc.detail}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
