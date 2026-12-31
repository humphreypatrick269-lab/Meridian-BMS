import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useSubscription } from '../context/SubscriptionContext';
import { UpgradeGate } from '../components/UpgradeGate';
import { Button, PageHeader, StatusText } from '../components/ui';
import type { ModuleKey } from '../lib/types';

interface HealthStatus {
  ok: boolean;
  aiConfigured: boolean;
  authConfigured: boolean;
  billing?: {
    flutterwaveConfigured: boolean;
    flutterwaveEnvironment: string;
    webhookConfigured: boolean;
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

  const services = [
    {
      name: 'Gemini AI Intelligence',
      category: 'AI Provider',
      status: health?.aiConfigured ? 'active' : 'inactive',
      detail: health?.aiConfigured
        ? `Server-side adapter ready (${health.models?.fast || 'gemini-3.5-flash-lite'} & ${health.models?.deep || 'gemini-helium'}).`
        : 'Server GEMINI_API_KEY is not configured in environment secrets.',
    },
    {
      name: 'Firebase Authentication & Firestore',
      category: 'Core Database & Auth',
      status: health?.authConfigured ? 'active' : 'inactive',
      detail: health?.authConfigured
        ? 'Live multi-tenant Firestore persistence and verified Google Sign-In active.'
        : 'Firebase configuration missing on server.',
    },
    {
      name: 'Flutterwave Billing Gateway',
      category: 'SaaS Payments (UGX & Global)',
      status: flwConfigured ? 'active' : 'draft',
      detail: flwConfigured
        ? `Server keys configured (${flwEnv}). Webhook hash verification ${health?.billing?.webhookConfigured ? 'enabled' : 'pending FLW_SECRET_HASH'}.`
        : 'Server credentials not yet set in environment variables (FLW_SECRET_KEY / FLW_SECRET_HASH). Running in clearly labeled simulated sandbox mode.',
    },
    {
      name: 'Google Pay Wallet',
      category: 'Digital Wallet Readiness',
      status: providerStatus?.googlePayEnabled ? 'active' : 'inactive',
      detail: providerStatus?.googlePayReason || 'Disabled (google_pay_enabled = false) pending Uganda merchant eligibility and processor tokenization approval.',
    },
    {
      name: 'OpenAI-Compatible AI Adapter',
      category: 'AI Provider Slot',
      status: 'draft',
      detail: 'Extension interface exists in server/ai/provider.ts. Not configured until server credentials are provided.',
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
        subtitle="Honest live status of configured services and extension slots — no simulated connections"
        actions={
          <Button variant="secondary" size="sm" onClick={() => void checkRuntime()} disabled={checking}>
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            Check status
          </Button>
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
