import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { getAiProvider } from './server/ai/provider.ts';
import { SPECIALISTS } from './server/ai/orchestrator.ts';
import {
  createBillingRouter,
  enforceAndMeterAiRequest,
  refundAiCreditsForFailure,
  type FirebaseConfigLite,
  type VerifiedServerUser,
} from './server/billing/router.ts';
import { getFlutterwaveRuntimeStatus } from './server/billing/providers.ts';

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
  provider: z.enum(['gemini', 'openai_compatible']).optional().default('gemini'),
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

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', (_req, res) => {
    const flw = getFlutterwaveRuntimeStatus();
    res.json({
      ok: true,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
      authConfigured: Boolean(firebaseCfg.apiKey),
      billing: {
        flutterwaveConfigured: flw.configured,
        flutterwaveEnvironment: flw.configured ? flw.environment : 'simulated_sandbox',
        webhookConfigured: flw.webhookConfigured,
      },
      models: {
        fast: 'gemini-3.5-flash-lite',
        deep: 'gemini-helium',
      },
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
      providers: [
        {
          id: 'gemini',
          label: 'Gemini Business Intelligence',
          models: [
            { id: 'fast', model: 'gemini-3.5-flash-lite', label: 'Fast Analyst' },
            { id: 'deep', model: 'gemini-helium', label: 'Deep Reasoning (Low Thinking)' },
          ],
          configured: Boolean(process.env.GEMINI_API_KEY),
        },
        {
          id: 'openai_compatible',
          label: 'OpenAI-Compatible Adapter',
          models: [],
          configured: false,
        },
      ],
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

    // Server-side 6-step entitlement & AI credit enforcement when orgId is provided
    const idToken = authHeader.slice(7).trim();
    const orgId =
      parsed.data.orgId ||
      (typeof (parsed.data.companyContext as { organizationId?: unknown }).organizationId === 'string'
        ? String((parsed.data.companyContext as { organizationId?: string }).organizationId)
        : undefined);

    let metering: { creditCost: number; creditsRemaining: number; planId: string } | undefined;
    let deductedFromMonthly = 0;
    let deductedFromAddon = 0;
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
      const message = err instanceof Error ? err.message : 'AI analysis failed.';
      console.error(`AI analyze error (${parsed.data.mode}/${parsed.data.specialist}):`, message);
      const status =
        message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID')
          ? 403
          : message.includes('RESOURCE_EXHAUSTED') || message.includes('429')
            ? 429
            : 500;
      res.status(status).json({ error: message });
    }
  });

  // Global JSON error handler for API routes (prevents HTML error pages on malformed JSON or unhandled rejections)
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
