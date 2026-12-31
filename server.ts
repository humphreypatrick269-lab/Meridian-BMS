import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { getAiProvider, getConfiguredProviders } from './server/ai/provider.ts';
import { SPECIALISTS } from './server/ai/orchestrator.ts';
import {
  createBillingRouter,
  enforceAndMeterAiRequest,
  isPlatformAdminUser,
  refundAiCreditsForFailure,
  type FirebaseConfigLite,
  type VerifiedServerUser,
} from './server/billing/router.ts';
import { getFlutterwaveRuntimeStatus, isGooglePayEligible } from './server/billing/providers.ts';
import { defaultBillingRepo, loadSaasState } from './server/billing/store.ts';
import { evaluateFeatureAccess } from './src/lib/saas.ts';
import {
  sanitizePublicError,
  securityHeadersMiddleware,
  SlidingWindowRateLimiter,
} from './server/security.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Load public Firebase web config for server-side ID token verification and Firestore membership checks
let firebaseCfg: FirebaseConfigLite = { apiKey: '', projectId: '', databaseId: '' };
try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as {
      apiKey?: string;
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    firebaseCfg = {
      apiKey: cfg.apiKey || '',
      projectId: cfg.projectId || '',
      databaseId: cfg.firestoreDatabaseId || '(default)',
    };
  }
} catch (err) {
  console.error('Failed to read firebase-applet-config.json:', err instanceof Error ? err.message : String(err));
}

async function verifyFirebaseIdToken(
  authHeader: string | undefined,
): Promise<{ user: VerifiedServerUser | null; reason?: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { user: null, reason: 'Missing Authorization Bearer header.' };
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return { user: null, reason: 'Empty Bearer token.' };
  if (!firebaseCfg.apiKey) return { user: null, reason: 'Server Firebase web config missing.' };

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseCfg.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!resp.ok) {
      return { user: null, reason: `Token verification rejected (HTTP ${resp.status}).` };
    }
    const data = (await resp.json()) as { users?: VerifiedServerUser[] };
    const user = data.users?.[0];
    if (!user?.localId) {
      return { user: null, reason: 'No authenticated user matched token.' };
    }
    if (!user.emailVerified) {
      return { user: null, reason: 'Verified email required to call protected endpoints.' };
    }
    return { user };
  } catch (err) {
    console.error('ID token lookup failed:', err instanceof Error ? err.message : String(err));
    return { user: null, reason: 'Unable to verify authentication token right now.' };
  }
}

const AnalyzeSchema = z.object({
  orgId: z.string().min(1).max(128).optional(),
  question: z.string().trim().min(2).max(2000),
  companyContext: z.record(z.string(), z.unknown()),
  provider: z.enum(['gemini', 'openai', 'anthropic', 'openai_compatible']).optional().default('gemini'),
  specialist: z
    .enum(['auto', 'executive', 'finance', 'sales', 'inventory', 'hr', 'operations', 'reporting'])
    .optional()
    .default('auto'),
  mode: z.enum(['fast', 'deep']).optional().default('fast'),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().max(2000),
      }),
    )
    .max(12)
    .optional(),
});

const globalApiLimiter = new SlidingWindowRateLimiter();

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);
  app.use(express.json({ limit: '512kb' }));

  // Global sliding-window rate limiter for /api routes (180 req/min/IP)
  app.use('/api', (req, res, next) => {
    const key = `api_${req.ip || 'unknown'}`;
    if (!globalApiLimiter.allow(key, 180, 60000)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait briefly before retrying.' });
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    const flw = getFlutterwaveRuntimeStatus();
    const state = loadSaasState();
    const gpay = isGooglePayEligible(state.providerConfig);
    const providers = getConfiguredProviders().map((p) => ({
      id: p.id,
      configured: p.configured,
    }));
    res.json({
      ok: true,
      version: '2.0.0',
      aiConfigured: providers.some((p) => p.configured),
      aiProviders: providers,
      authConfigured: Boolean(firebaseCfg.apiKey),
      billing: {
        flutterwaveConfigured: flw.configured,
        flutterwaveEnvironment: flw.configured ? flw.environment : 'simulated_sandbox',
        webhookConfigured: flw.webhookConfigured,
      },
      googlePay: {
        enabled: gpay.enabled,
        status: state.providerConfig.googlePayMerchantStatus,
        reason: gpay.reason,
      },
      storage: defaultBillingRepo.getStatus(),
      models: {
        fast: 'gemini-3.5-flash-lite',
        deep: 'gemini-helium',
      },
    });
  });

  // Public structured API reference (no secrets exposed)
  app.get('/api/docs', (_req, res) => {
    res.json({
      name: 'Meridian BMS REST API',
      version: '2.0.0',
      authentication: 'Bearer Firebase ID Token (verified email required for protected endpoints)',
      errorFormat: { error: 'string', requiredPlan: 'optional string', feature: 'optional string' },
      rateLimits: {
        globalApi: '180 requests / minute / IP',
        checkout: '30 requests / minute / IP',
        webhooks: '120 requests / minute / IP',
        supportRequests: '20 requests / minute / IP',
      },
      endpoints: [
        { method: 'GET', path: '/api/health', auth: 'public', description: 'Service, storage, AI provider, and payment readiness check.' },
        { method: 'GET', path: '/api/docs', auth: 'public', description: 'Structured API documentation.' },
        { method: 'GET', path: '/api/billing/catalog', auth: 'public', description: 'Subscription plans, feature matrix, add-ons, credit packs, and payment readiness.' },
        { method: 'GET', path: '/api/billing/subscription/:orgId', auth: 'org_member', description: 'Subscription status, quotas, AI credit balance, feature access, invoices, and payments.' },
        { method: 'POST', path: '/api/billing/organizations/init-trial', auth: 'org_admin', description: 'Initialize 14-day Free Trial with no payment card required.' },
        { method: 'POST', path: '/api/billing/quote', auth: 'org_member', description: 'Server-side pricing quote with coupon, tax, and upgrade proration.' },
        { method: 'POST', path: '/api/billing/checkout/initiate', auth: 'org_admin', description: 'Initiate Flutterwave checkout for plan upgrades or AI credit packs.' },
        { method: 'POST', path: '/api/billing/payments/verify', auth: 'org_admin', description: 'Verify payment server-side and atomically activate entitlement.' },
        { method: 'POST', path: '/api/billing/webhooks/flutterwave', auth: 'verif-hash', description: 'Signature-verified, idempotent Flutterwave webhook receiver.' },
        { method: 'POST', path: '/api/billing/subscription/downgrade', auth: 'org_admin', description: 'Schedule end-of-period or immediate plan downgrade.' },
        { method: 'POST', path: '/api/billing/subscription/cancel', auth: 'org_admin', description: 'Cancel auto-renewal immediately or at period end while preserving records.' },
        { method: 'PUT', path: '/api/billing/profile', auth: 'org_admin', description: 'Update billing profile and preferred currency.' },
        { method: 'POST', path: '/api/billing/alerts', auth: 'org_admin', description: 'Create subscription-gated operational alert rule.' },
        { method: 'GET', path: '/api/billing/support-requests/:orgId', auth: 'org_member', description: 'List organization support, add-on, export, and deletion requests.' },
        { method: 'POST', path: '/api/billing/support-requests', auth: 'org_member', description: 'Submit support, add-on inquiry, enterprise quote, data export, or account deletion request.' },
        { method: 'GET', path: '/api/ai/providers', auth: 'verified_user', description: 'Live AI provider configuration status and specialist registry.' },
        { method: 'POST', path: '/api/ai/analyze', auth: 'org_member', description: 'Entitlement-checked, credit-metered AI analysis with deterministic analytics & confidence scoring.' },
        { method: 'GET', path: '/api/ai/org-config/:orgId', auth: 'org_member', description: 'Read organization AI governance settings.' },
        { method: 'PUT', path: '/api/ai/org-config/:orgId', auth: 'org_admin (Enterprise)', description: 'Save organization custom AI instructions and preferred provider.' },
        { method: 'GET', path: '/api/admin/saas/overview', auth: 'platform_admin', description: 'Commercial SaaS analytics, subscriptions, webhooks, backups, and audit logs.' },
        { method: 'GET', path: '/api/admin/saas/health', auth: 'platform_admin', description: 'Detailed storage backend, AI providers, and payment readiness diagnostics.' },
        { method: 'GET', path: '/api/admin/saas/backups', auth: 'platform_admin', description: 'List SHA-256 checksummed billing state backups.' },
        { method: 'POST', path: '/api/admin/saas/backups', auth: 'platform_admin', description: 'Create an immediate SHA-256 checksummed billing backup.' },
        { method: 'POST', path: '/api/admin/saas/backups/restore', auth: 'platform_admin', description: 'Verify checksum and restore a recorded billing backup.' },
        { method: 'GET', path: '/api/admin/saas/support-requests', auth: 'platform_admin', description: 'View cross-tenant support and data rights queue.' },
        { method: 'PATCH', path: '/api/admin/saas/support-requests/:id', auth: 'platform_admin', description: 'Update status of a support or data rights request.' },
      ],
    });
  });

  // Mount SaaS Subscription, Checkout, Webhook, AI Credit Metering & Super Admin routes
  app.use('/api', createBillingRouter(verifyFirebaseIdToken, firebaseCfg));

  app.get('/api/ai/providers', async (req, res) => {
    const { user, reason } = await verifyFirebaseIdToken(req.headers.authorization);
    if (!user) {
      res.status(401).json({ error: reason || 'Authentication required.' });
      return;
    }
    res.json({
      providers: getConfiguredProviders(),
      specialists: Object.values(SPECIALISTS),
    });
  });

  app.post('/api/ai/analyze', async (req, res) => {
    const authHeader = req.headers.authorization;
    const { user, reason } = await verifyFirebaseIdToken(authHeader);
    if (!user || !authHeader) {
      res.status(401).json({ error: reason || 'Please sign in with a verified account to use the AI Assistant.' });
      return;
    }

    const parsed = AnalyzeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid analysis request payload.' });
      return;
    }

    // Server-side entitlement & AI credit enforcement when orgId is provided
    const idToken = authHeader.slice(7).trim();
    const orgId =
      parsed.data.orgId ||
      (typeof (parsed.data.companyContext as { organizationId?: unknown }).organizationId === 'string'
        ? String((parsed.data.companyContext as { organizationId?: string }).organizationId)
        : undefined);

    let metering: { creditCost: number; creditsRemaining: number; planId: string } | undefined;
    let deductedFromMonthly = 0;
    let deductedFromAddon = 0;
    let orgCustomInstructions: string | undefined;

    if (orgId) {
      let gate;
      try {
        gate = await enforceAndMeterAiRequest({
          orgId,
          user,
          idToken,
          cfg: firebaseCfg,
          specialist: parsed.data.specialist,
          mode: parsed.data.mode,
        });
      } catch (gateErr) {
        console.error('AI entitlement check error:', gateErr instanceof Error ? gateErr.message : String(gateErr));
        res.status(500).json({ error: 'Unable to validate subscription entitlement right now.' });
        return;
      }
      if (!gate.allowed) {
        res.status(gate.status).json({
          error: gate.error,
          requiredPlan: gate.requiredPlan,
          feature: gate.feature,
        });
        return;
      }

      // Enforce custom_ai_providers entitlement when explicitly picking a non-default provider
      const state = loadSaasState();
      const sub = state.subscriptions[orgId] || null;
      const plan = sub ? state.plans.find((p) => p.id === sub.planId) || null : null;
      if (parsed.data.provider !== 'gemini' && !isPlatformAdminUser(user)) {
        const providerAccess = evaluateFeatureAccess({
          subscription: sub,
          plan,
          feature: 'custom_ai_providers',
        });
        if (!providerAccess.allowed) {
          refundAiCreditsForFailure({
            orgId,
            user,
            deductedFromMonthly: gate.deductedFromMonthly,
            deductedFromAddon: gate.deductedFromAddon,
            reason: 'Provider requires higher subscription tier',
          });
          res.status(403).json({
            error: providerAccess.reason,
            requiredPlan: providerAccess.requiredPlan,
            feature: 'custom_ai_providers',
          });
          return;
        }
      }

      // Load Enterprise custom AI governance instructions when entitled
      const customInstrAccess = evaluateFeatureAccess({
        subscription: sub,
        plan,
        feature: 'org_ai_instructions',
      });
      if (customInstrAccess.allowed || isPlatformAdminUser(user)) {
        const cfg = state.orgAiConfigs[orgId];
        if (cfg?.customInstructions) {
          orgCustomInstructions = cfg.customInstructions;
        }
      }

      deductedFromMonthly = gate.deductedFromMonthly;
      deductedFromAddon = gate.deductedFromAddon;
      metering = {
        creditCost: gate.creditCost,
        creditsRemaining: gate.creditsRemaining,
        planId: gate.planId,
      };
    }

    try {
      const adapter = getAiProvider(parsed.data.provider, parsed.data.mode);
      const result = await adapter.analyze({
        question: parsed.data.question,
        companyContext: parsed.data.companyContext,
        history: parsed.data.history,
        provider: parsed.data.provider,
        specialist: parsed.data.specialist,
        mode: parsed.data.mode,
        orgCustomInstructions,
      });
      res.json({
        ...result,
        ...(metering ? { metering } : {}),
      });
    } catch (err) {
      if (orgId && (deductedFromMonthly > 0 || deductedFromAddon > 0)) {
        try {
          refundAiCreditsForFailure({
            orgId,
            user,
            deductedFromMonthly,
            deductedFromAddon,
            reason: err instanceof Error ? err.message : 'AI analysis failed',
          });
        } catch (refundErr) {
          console.error('Failed to refund AI credits after error:', refundErr instanceof Error ? refundErr.message : String(refundErr));
        }
      }
      const message = sanitizePublicError(err, 'AI analysis failed.');
      console.error(`AI analyze error (${parsed.data.provider}/${parsed.data.mode}/${parsed.data.specialist}):`, message);
      const status =
        message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID')
          ? 403
          : message.includes('RESOURCE_EXHAUSTED') || message.includes('429')
            ? 429
            : message.includes('not configured')
              ? 503
              : 500;
      res.status(status).json({ error: message });
    }
  });

  // Global JSON error handler for API routes
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const isJsonSyntaxError =
      err instanceof SyntaxError && 'status' in err && Number((err as { status?: number }).status) === 400;
    if (isJsonSyntaxError) {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    console.error('Unhandled server error:', req.method, req.originalUrl, err instanceof Error ? err.message : String(err));
    if (req.originalUrl.startsWith('/api')) {
      res.status(500).json({ error: 'An unexpected server error occurred. Please try again.' });
      return;
    }
    next(err);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian BMS server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
