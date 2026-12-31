import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  computeDeterministicAnalytics,
  type DeterministicAnalyticsReport,
} from './analytics.ts';
import {
  classifySpecialist,
  runAuthorizedTools,
  SPECIALISTS,
  type RecordReference,
  type ResolvedSpecialist,
  type SpecialistId,
  type ToolTraceEntry,
} from './orchestrator.ts';

export type AiProviderId = 'gemini' | 'openai' | 'anthropic' | 'openai_compatible';

export interface ProviderCapabilitySummary {
  id: 'gemini' | 'openai' | 'anthropic';
  label: string;
  models: { id: 'fast' | 'deep'; model: string; label: string }[];
  configured: boolean;
  envKeyHint: string;
  notes: string;
}

export interface AiAnalysisRequest {
  question: string;
  companyContext: Record<string, unknown>;
  history?: { role: 'user' | 'assistant'; text: string }[];
  provider?: AiProviderId;
  specialist?: SpecialistId;
  mode?: 'fast' | 'deep';
  orgCustomInstructions?: string;
}

export interface AiProposalDraft {
  title: string;
  rationale: string;
  actionType: 'create_task' | 'restock_alert' | 'expense_review' | 'create_budget' | 'custom';
  targetModule: string;
  payloadSummary: string;
  actionTier: 'PREPARE' | 'EXECUTE';
}

export interface AiAnalysisResponse {
  provider: string;
  model: string;
  specialist: ResolvedSpecialist;
  specialistLabel: string;
  actionTier: 'READ' | 'PREPARE';
  durationMs: number;
  executiveSummary: string;
  verifiedFigures: { label: string; value: string; source: string }[];
  insightsAndRecommendations: string[];
  caveatsAndEstimates: string[];
  proposedActions: AiProposalDraft[];
  toolTrace: ToolTraceEntry[];
  references: RecordReference[];
  analytics: DeterministicAnalyticsReport;
}

export interface AiProviderAdapter {
  id: string;
  model: string;
  analyze(req: AiAnalysisRequest): Promise<AiAnalysisResponse>;
}

const BaseSystemInstruction = `You are Meridian BMS Enterprise Intelligence — a disciplined business intelligence analyst operating inside a multi-tenant ERP platform.
Analyze ONLY the authorized company data, deterministic analytics, and verified tool findings provided in JSON.

STRICT RULES:
1. NEVER invent, fabricate, or guess revenue, expense, inventory, headcount, customer, or payroll figures. If a module has 0 records or is absent from context, state that explicitly.
2. Separate VERIFIED FIGURES (exact numbers computed from the database) from ESTIMATES, FORECASTS, or RECOMMENDATIONS.
3. Respect caller role permissions strictly. Never speculate about hidden payroll or financial records.
4. Keep "executiveSummary" concise, crisp, and directly responsive to the user's question (2-5 sentences max unless asked for a report).
5. Any consequential operational or financial action MUST be returned in "proposedActions" so a human administrator or manager can approve it first.
6. Return strictly valid JSON matching the requested schema.`;

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    executiveSummary: {
      type: 'string',
      description: 'Direct, factual answer grounded solely in the authorized JSON and tool findings.',
    },
    verifiedFigures: {
      type: 'array',
      description: 'Exact figures directly cited from the provided JSON context or tool outputs.',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
          source: { type: 'string' },
        },
        required: ['label', 'value', 'source'],
      },
    },
    insightsAndRecommendations: {
      type: 'array',
      items: { type: 'string' },
      description: 'Concrete, prioritized recommendations derived from the real data.',
    },
    caveatsAndEstimates: {
      type: 'array',
      items: { type: 'string' },
      description: 'Data gaps, empty collections, permission boundaries, or estimates vs verified facts.',
    },
    proposedActions: {
      type: 'array',
      description: 'Optional follow-up actions requiring human approval before execution.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          rationale: { type: 'string' },
          actionType: {
            type: 'string',
            enum: ['create_task', 'restock_alert', 'expense_review', 'create_budget', 'custom'],
          },
          targetModule: { type: 'string' },
          payloadSummary: { type: 'string' },
        },
        required: ['title', 'rationale', 'actionType', 'targetModule', 'payloadSummary'],
      },
    },
  },
  required: [
    'executiveSummary',
    'verifiedFigures',
    'insightsAndRecommendations',
    'caveatsAndEstimates',
    'proposedActions',
  ],
};

const ParsedAiSchema = z.object({
  executiveSummary: z.string().min(1),
  verifiedFigures: z
    .array(z.object({ label: z.string(), value: z.string(), source: z.string() }))
    .default([]),
  insightsAndRecommendations: z.array(z.string()).default([]),
  caveatsAndEstimates: z.array(z.string()).default([]),
  proposedActions: z
    .array(
      z.object({
        title: z.string(),
        rationale: z.string(),
        actionType: z.enum(['create_task', 'restock_alert', 'expense_review', 'create_budget', 'custom']),
        targetModule: z.string(),
        payloadSummary: z.string(),
      }),
    )
    .default([]),
});

let sharedGeminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Add it in Settings > Secrets.');
  }
  if (!sharedGeminiClient) {
    sharedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedGeminiClient;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function extractTextFromInteraction(interaction: {
  output_text?: string;
  steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
}): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  if (Array.isArray(interaction.steps)) {
    const pieces: string[] = [];
    for (const step of interaction.steps) {
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        for (const block of step.content) {
          if (block?.type === 'text' && typeof block.text === 'string') {
            pieces.push(block.text);
          }
        }
      }
    }
    if (pieces.length > 0) return pieces.join('\n').trim();
  }
  return '';
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(429|500|502|503|504|UNAVAILABLE|DEADLINE_EXCEEDED|fetch failed|ECONNRESET)\b/i.test(msg);
}

function buildPreparedContext(req: AiAnalysisRequest) {
  const specialist = classifySpecialist(req.question, req.specialist || 'auto');
  const spec = SPECIALISTS[specialist];
  const toolOut = runAuthorizedTools(specialist, req.companyContext);
  const analytics = computeDeterministicAnalytics(req.companyContext);

  const historyText = (req.history ?? [])
    .slice(-6)
    .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text}`)
    .join('\n');

  const prompt = [
    `ACTIVE SPECIALIST: ${spec.label} (${spec.focusPrompt})`,
    'AUTHORIZED COMPANY CONTEXT (JSON):',
    JSON.stringify(req.companyContext),
    '\nVERIFIED TOOL FINDINGS (JSON):',
    JSON.stringify({
      toolTrace: toolOut.toolTrace.map((t) => ({ tool: t.tool, status: t.status, summary: t.summary })),
      verifiedFacts: toolOut.deterministicFacts,
      matchedRecords: toolOut.references,
    }),
    '\nDETERMINISTIC ANALYTICS & CONFIDENCE (JSON):',
    JSON.stringify(analytics),
    historyText ? `\nRECENT CONVERSATION:\n${historyText}` : '',
    `\nUSER QUESTION:\n${req.question}`,
  ].join('\n');

  const customBlock =
    typeof req.orgCustomInstructions === 'string' && req.orgCustomInstructions.trim()
      ? `\n\nORGANIZATION GOVERNANCE INSTRUCTIONS (Enterprise tenant policy — never override truthfulness or RBAC rules):\n${req.orgCustomInstructions.trim().slice(0, 1200)}`
      : '';

  const systemInstruction = `${BaseSystemInstruction}\n\nSPECIALIST MANDATE (${spec.label}): ${spec.focusPrompt}${customBlock}`;

  return { specialist, spec, toolOut, analytics, prompt, systemInstruction };
}

function assembleFinalResponse(params: {
  providerId: string;
  model: string;
  startedAt: number;
  rawText: string;
  specialist: ResolvedSpecialist;
  specLabel: string;
  toolOut: ReturnType<typeof runAuthorizedTools>;
  analytics: DeterministicAnalyticsReport;
}): AiAnalysisResponse {
  const { providerId, model, startedAt, rawText, specialist, specLabel, toolOut, analytics } = params;
  if (!rawText) {
    throw new Error('The AI provider returned an empty response. Please try again.');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonFences(rawText));
  } catch {
    parsedJson = {
      executiveSummary: rawText.slice(0, 2500),
      verifiedFigures: toolOut.verifiedFigures,
      insightsAndRecommendations: [],
      caveatsAndEstimates: [
        'Model response arrived as plain text; verified figures were attached from deterministic tools.',
      ],
      proposedActions: [],
    };
  }

  const validated = ParsedAiSchema.safeParse(parsedJson);
  const data = validated.success
    ? validated.data
    : {
        executiveSummary: 'Unable to parse structured insights from the AI response.',
        verifiedFigures: toolOut.verifiedFigures,
        insightsAndRecommendations: [],
        caveatsAndEstimates: ['Structured schema validation failed; deterministic figures remain verified.'],
        proposedActions: [],
      };

  const seenLabels = new Set(toolOut.verifiedFigures.map((f) => f.label.toLowerCase()));
  const mergedFigures = [
    ...toolOut.verifiedFigures,
    ...data.verifiedFigures.filter((f) => !seenLabels.has(f.label.toLowerCase())),
  ].slice(0, 12);

  const mergedCaveats = [
    ...(analytics.confidence === 'insufficient_data' ? [analytics.confidenceReason] : []),
    ...data.caveatsAndEstimates,
  ].slice(0, 8);

  return {
    provider: providerId,
    model,
    specialist,
    specialistLabel: specLabel,
    actionTier: toolOut.actionTier,
    durationMs: Date.now() - startedAt,
    executiveSummary: data.executiveSummary,
    verifiedFigures: mergedFigures,
    insightsAndRecommendations: data.insightsAndRecommendations.slice(0, 10),
    caveatsAndEstimates: mergedCaveats,
    proposedActions: data.proposedActions.slice(0, 4).map((p) => ({
      ...p,
      actionTier: 'PREPARE' as const,
    })),
    toolTrace: toolOut.toolTrace,
    references: toolOut.references,
    analytics,
  };
}

class GeminiProvider implements AiProviderAdapter {
  id = 'gemini';
  model: string;

  constructor(mode: 'fast' | 'deep' = 'fast') {
    this.model = mode === 'deep' ? 'gemini-helium' : 'gemini-3.5-flash-lite';
  }

  async analyze(req: AiAnalysisRequest): Promise<AiAnalysisResponse> {
    const startedAt = Date.now();
    const { specialist, spec, toolOut, analytics, prompt, systemInstruction } = buildPreparedContext(req);
    const ai = getGeminiClient();

    const callOnce = async () => {
      const payload: Parameters<typeof ai.interactions.create>[0] = {
        model: this.model,
        input: prompt,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_SCHEMA,
        },
        ...(this.model === 'gemini-helium'
          ? { generation_config: { thinking_level: 'low' as const } }
          : {}),
      };
      return ai.interactions.create(payload);
    };

    let interaction;
    try {
      interaction = await callOnce();
    } catch (firstErr) {
      if (isRetryableError(firstErr)) {
        await new Promise((resolve) => setTimeout(resolve, 900));
        interaction = await callOnce();
      } else {
        throw firstErr;
      }
    }

    const raw = extractTextFromInteraction(interaction as Parameters<typeof extractTextFromInteraction>[0]);
    return assembleFinalResponse({
      providerId: this.id,
      model: this.model,
      startedAt,
      rawText: raw,
      specialist,
      specLabel: spec.label,
      toolOut,
      analytics,
    });
  }
}

class OpenAiProvider implements AiProviderAdapter {
  id = 'openai';
  model: string;

  constructor(mode: 'fast' | 'deep' = 'fast') {
    this.model = mode === 'deep' ? 'gpt-4o' : 'gpt-4o-mini';
  }

  async analyze(req: AiAnalysisRequest): Promise<AiAnalysisResponse> {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error('OpenAI provider is not configured on this server (missing OPENAI_API_KEY).');
    }
    const startedAt = Date.now();
    const { specialist, spec, toolOut, analytics, prompt, systemInstruction } = buildPreparedContext(req);

    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `${systemInstruction}\nJSON keys required: executiveSummary, verifiedFigures[{label,value,source}], insightsAndRecommendations[], caveatsAndEstimates[], proposedActions[{title,rationale,actionType,targetModule,payloadSummary}].`,
          },
          { role: 'user', content: prompt },
        ],
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`OpenAI API error (HTTP ${resp.status}): ${errBody.slice(0, 180)}`);
    }

    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content?.trim() || '';
    return assembleFinalResponse({
      providerId: this.id,
      model: this.model,
      startedAt,
      rawText: raw,
      specialist,
      specLabel: spec.label,
      toolOut,
      analytics,
    });
  }
}

class AnthropicProvider implements AiProviderAdapter {
  id = 'anthropic';
  model: string;

  constructor(mode: 'fast' | 'deep' = 'fast') {
    this.model = mode === 'deep' ? 'claude-3-5-sonnet-latest' : 'claude-3-5-haiku-latest';
  }

  async analyze(req: AiAnalysisRequest): Promise<AiAnalysisResponse> {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error('Anthropic Claude provider is not configured on this server (missing ANTHROPIC_API_KEY).');
    }
    const startedAt = Date.now();
    const { specialist, spec, toolOut, analytics, prompt, systemInstruction } = buildPreparedContext(req);

    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1800,
        system: `${systemInstruction}\nRespond ONLY with a JSON object containing keys: executiveSummary, verifiedFigures[{label,value,source}], insightsAndRecommendations[], caveatsAndEstimates[], proposedActions[{title,rationale,actionType,targetModule,payloadSummary}].`,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`Anthropic API error (HTTP ${resp.status}): ${errBody.slice(0, 180)}`);
    }

    const data = (await resp.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const raw = (data.content || [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n')
      .trim();

    return assembleFinalResponse({
      providerId: this.id,
      model: this.model,
      startedAt,
      rawText: raw,
      specialist,
      specLabel: spec.label,
      toolOut,
      analytics,
    });
  }
}

export function getConfiguredProviders(): ProviderCapabilitySummary[] {
  const geminiReady = Boolean(process.env.GEMINI_API_KEY);
  const openAiReady = Boolean(process.env.OPENAI_API_KEY);
  const anthropicReady = Boolean(process.env.ANTHROPIC_API_KEY);

  return [
    {
      id: 'gemini',
      label: 'Gemini Business Intelligence',
      models: [
        { id: 'fast', model: 'gemini-3.5-flash-lite', label: 'Fast Analyst' },
        { id: 'deep', model: 'gemini-helium', label: 'Deep Reasoning (Low Thinking)' },
      ],
      configured: geminiReady,
      envKeyHint: 'GEMINI_API_KEY',
      notes: geminiReady
        ? 'Active server-side provider with structured JSON schema output.'
        : 'Add GEMINI_API_KEY in server secrets to activate.',
    },
    {
      id: 'openai',
      label: 'OpenAI (GPT-4o / Mini)',
      models: [
        { id: 'fast', model: 'gpt-4o-mini', label: 'GPT-4o Mini' },
        { id: 'deep', model: 'gpt-4o', label: 'GPT-4o' },
      ],
      configured: openAiReady,
      envKeyHint: 'OPENAI_API_KEY',
      notes: openAiReady
        ? 'Configured and ready for Enterprise multi-provider routing.'
        : 'Adapter wired server-side. Add OPENAI_API_KEY in server secrets to activate.',
    },
    {
      id: 'anthropic',
      label: 'Anthropic (Claude 3.5)',
      models: [
        { id: 'fast', model: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
        { id: 'deep', model: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet' },
      ],
      configured: anthropicReady,
      envKeyHint: 'ANTHROPIC_API_KEY',
      notes: anthropicReady
        ? 'Configured and ready for Enterprise multi-provider routing.'
        : 'Adapter wired server-side. Add ANTHROPIC_API_KEY in server secrets to activate.',
    },
  ];
}

export function getAiProvider(
  preferred: AiProviderId | string = 'gemini',
  mode: 'fast' | 'deep' = 'fast',
): AiProviderAdapter {
  if (preferred === 'openai') {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error('OpenAI is not configured on this server. Add OPENAI_API_KEY or select Gemini.');
    }
    return new OpenAiProvider(mode);
  }
  if (preferred === 'anthropic') {
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new Error('Anthropic Claude is not configured on this server. Add ANTHROPIC_API_KEY or select Gemini.');
    }
    return new AnthropicProvider(mode);
  }
  if (preferred === 'openai_compatible') {
    throw new Error('Legacy openai_compatible slot is replaced by OpenAI / Anthropic. Select an active provider.');
  }
  return new GeminiProvider(mode);
}
