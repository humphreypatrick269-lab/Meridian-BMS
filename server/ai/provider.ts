import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  classifySpecialist,
  runAuthorizedTools,
  SPECIALISTS,
  type RecordReference,
  type ResolvedSpecialist,
  type SpecialistId,
  type ToolTraceEntry,
} from './orchestrator.ts';

export interface AiAnalysisRequest {
  question: string;
  companyContext: Record<string, unknown>;
  history?: { role: 'user' | 'assistant'; text: string }[];
  provider?: 'gemini' | 'openai_compatible';
  specialist?: SpecialistId;
  mode?: 'fast' | 'deep';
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
}

export interface AiProviderAdapter {
  id: string;
  model: string;
  analyze(req: AiAnalysisRequest): Promise<AiAnalysisResponse>;
}

const BaseSystemInstruction = `You are Meridian BMS Enterprise Intelligence — a disciplined business intelligence analyst operating inside a multi-tenant ERP platform.
Analyze ONLY the authorized company data and deterministic tool findings provided in JSON.

STRICT RULES:
1. NEVER invent, fabricate, or guess revenue, expense, inventory, headcount, customer, or payroll figures. If a module has 0 records or is absent from context, state that explicitly.
2. Separate VERIFIED FIGURES (exact numbers computed from the database) from ESTIMATES, FORECASTS, or RECOMMENDATIONS.
3. Respect caller role permissions strictly. Never speculate about hidden payroll or financial records.
4. Keep "executiveSummary" concise, crisp, and directly responsive to the user's question (2-5 sentences max unless asked for a report).
5. Any consequential operational or financial action MUST be returned in "proposedActions" so a human administrator or manager can approve it first.`;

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

class GeminiProvider implements AiProviderAdapter {
  id = 'gemini';
  model: string;

  constructor(mode: 'fast' | 'deep' = 'fast') {
    // gemini-3.5-flash-lite is ~3x faster than gemini-helium low and ~7x faster than default high thinking
    this.model = mode === 'deep' ? 'gemini-helium' : 'gemini-3.5-flash-lite';
  }

  async analyze(req: AiAnalysisRequest): Promise<AiAnalysisResponse> {
    const startedAt = Date.now();
    const specialist = classifySpecialist(req.question, req.specialist || 'auto');
    const spec = SPECIALISTS[specialist];
    const toolOut = runAuthorizedTools(specialist, req.companyContext);

    const ai = getGeminiClient();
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
      historyText ? `\nRECENT CONVERSATION:\n${historyText}` : '',
      `\nUSER QUESTION:\n${req.question}`,
    ].join('\n');

    const systemInstruction = `${BaseSystemInstruction}\n\nSPECIALIST MANDATE (${spec.label}): ${spec.focusPrompt}`;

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
    if (!raw) {
      throw new Error('The AI provider returned an empty response. Please try again.');
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(stripJsonFences(raw));
    } catch {
      // Fallback: if model returned plain text without JSON wrapper, wrap cleanly while preserving honesty
      parsedJson = {
        executiveSummary: raw.slice(0, 2500),
        verifiedFigures: toolOut.verifiedFigures,
        insightsAndRecommendations: [],
        caveatsAndEstimates: ['Model response arrived as plain text; verified figures were attached from deterministic tools.'],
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

    // Merge deterministic verified figures first so exact DB numbers always lead
    const seenLabels = new Set(toolOut.verifiedFigures.map((f) => f.label.toLowerCase()));
    const mergedFigures = [
      ...toolOut.verifiedFigures,
      ...data.verifiedFigures.filter((f) => !seenLabels.has(f.label.toLowerCase())),
    ].slice(0, 12);

    return {
      provider: this.id,
      model: this.model,
      specialist,
      specialistLabel: spec.label,
      actionTier: toolOut.actionTier,
      durationMs: Date.now() - startedAt,
      executiveSummary: data.executiveSummary,
      verifiedFigures: mergedFigures,
      insightsAndRecommendations: data.insightsAndRecommendations.slice(0, 10),
      caveatsAndEstimates: data.caveatsAndEstimates.slice(0, 8),
      proposedActions: data.proposedActions.slice(0, 4).map((p) => ({
        ...p,
        actionTier: 'PREPARE' as const,
      })),
      toolTrace: toolOut.toolTrace,
      references: toolOut.references,
    };
  }
}

export function getAiProvider(
  preferred: string = 'gemini',
  mode: 'fast' | 'deep' = 'fast',
): AiProviderAdapter {
  if (preferred === 'openai_compatible') {
    throw new Error(
      'OpenAI-compatible provider slot is not configured on this server. Select the active Gemini provider.',
    );
  }
  return new GeminiProvider(mode);
}
