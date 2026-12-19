import type { RunLog } from '../types/agent';

export type CostCurrency = 'USD' | 'CNY';

export interface ModelPriceRate {
  /** USD per 1M input tokens */
  inputPer1M: number;
  /** USD per 1M output tokens */
  outputPer1M: number;
  label: string;
}

export interface TokenPricingConfig {
  usdToCny: number;
  models: Record<string, ModelPriceRate>;
}

export interface RunTokenEstimate {
  inputTokens: number;
  outputTokens: number;
  overheadTokens: number;
  totalTokens: number;
  costUsd: number;
  modelKey: string;
}

export const PRICING_STORAGE_KEY = 'lingshu-token-pricing-v1';

export const DEFAULT_PRICING: TokenPricingConfig = {
  usdToCny: 7.2,
  models: {
    'gemini-helium': {
      inputPer1M: 0.35,
      outputPer1M: 1.4,
      label: 'gemini-helium',
    },
    'gemini-3.5-flash-lite': {
      inputPer1M: 0.1,
      outputPer1M: 0.4,
      label: 'gemini-3.5-flash-lite',
    },
    'multi-agent': {
      inputPer1M: 0.35,
      outputPer1M: 1.4,
      label: '多 Agent 工作流（参考均值）',
    },
  },
};

export function loadPricingConfig(): TokenPricingConfig {
  try {
    const raw = window.localStorage.getItem(PRICING_STORAGE_KEY);
    if (!raw) return DEFAULT_PRICING;
    const parsed = JSON.parse(raw) as Partial<TokenPricingConfig>;
    const usdToCny =
      typeof parsed.usdToCny === 'number' && parsed.usdToCny > 0 && parsed.usdToCny < 50
        ? parsed.usdToCny
        : DEFAULT_PRICING.usdToCny;

    const mergedModels: Record<string, ModelPriceRate> = { ...DEFAULT_PRICING.models };
    if (parsed.models && typeof parsed.models === 'object') {
      for (const [k, def] of Object.entries(DEFAULT_PRICING.models)) {
        const candidate = (parsed.models as Record<string, Partial<ModelPriceRate>>)[k];
        if (candidate) {
          mergedModels[k] = {
            label: def.label,
            inputPer1M:
              typeof candidate.inputPer1M === 'number' && candidate.inputPer1M >= 0
                ? candidate.inputPer1M
                : def.inputPer1M,
            outputPer1M:
              typeof candidate.outputPer1M === 'number' && candidate.outputPer1M >= 0
                ? candidate.outputPer1M
                : def.outputPer1M,
          };
        }
      }
    }
    return { usdToCny, models: mergedModels };
  } catch {
    return DEFAULT_PRICING;
  }
}

export function savePricingConfig(config: TokenPricingConfig): void {
  try {
    window.localStorage.setItem(PRICING_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage write failures
  }
}

/**
 * Bilingual CJK/Latin token estimator.
 * - CJK characters typically average ~1.4 tokens per character in Gemini tokenizers.
 * - Non-CJK ASCII text averages ~0.28 tokens per character (~1 token per 3.6 chars).
 */
export function estimateTextTokens(text: string): number {
  const s = String(text || '').trim();
  if (!s) return 0;
  let cjkCount = 0;
  let otherCount = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount++;
    } else {
      otherCount++;
    }
  }
  return Math.max(1, Math.round(cjkCount * 1.4 + otherCount * 0.28));
}

function resolveModelKey(model: string): string {
  const lower = String(model || '').toLowerCase();
  if (lower.includes('flash-lite') || lower.includes('lite')) return 'gemini-3.5-flash-lite';
  if (lower.includes('multi-agent')) return 'multi-agent';
  return 'gemini-helium';
}

/**
 * Estimate input/output tokens and USD cost for a historical RunLog.
 * Accounts for:
 * - truncated promptPreview/outputPreview (system instruction + full body overhead)
 * - multi-step tool call rounds & citation context chunks
 */
export function estimateRunTokens(
  run: RunLog,
  pricing: TokenPricingConfig = DEFAULT_PRICING
): RunTokenEstimate {
  const modelKey = resolveModelKey(run.model);
  const rate = pricing.models[modelKey] || DEFAULT_PRICING.models['gemini-helium'];

  const promptBase = estimateTextTokens(run.promptPreview);
  const outputBase = run.status === 'success' ? estimateTextTokens(run.outputPreview) : 0;

  // RunLog stores truncated previews (<=300 chars prompt, <=500 chars output).
  // Account modestly for system instruction / multi-turn history and full output length.
  const isPromptLikelyTruncated = (run.promptPreview || '').length >= 280;
  const isOutputLikelyTruncated = (run.outputPreview || '').length >= 460;

  const systemPromptBaseline = modelKey === 'multi-agent' ? 420 : 180;
  const toolOverhead = Math.max(0, run.toolCallCount || 0) * 260;
  const citationOverhead = Math.max(0, run.citationCount || 0) * 190;
  const overheadTokens = systemPromptBaseline + toolOverhead + citationOverhead;

  const estimatedPrompt = isPromptLikelyTruncated ? Math.round(promptBase * 1.6) : promptBase;
  const estimatedOutput =
    run.status === 'success'
      ? isOutputLikelyTruncated
        ? Math.round(outputBase * 1.8)
        : outputBase
      : 0;

  const inputTokens = estimatedPrompt + overheadTokens;
  const outputTokens =
    modelKey === 'multi-agent' ? Math.round(estimatedOutput * 1.6) : estimatedOutput;
  const totalTokens = inputTokens + outputTokens;

  const costUsd =
    (inputTokens / 1_000_000) * rate.inputPer1M +
    (outputTokens / 1_000_000) * rate.outputPer1M;

  return {
    inputTokens,
    outputTokens,
    overheadTokens,
    totalTokens,
    costUsd,
    modelKey,
  };
}

export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 10_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return tokens.toLocaleString('zh-CN');
}

export function formatCost(costUsd: number, currency: CostCurrency, usdToCny: number): string {
  const val = currency === 'CNY' ? costUsd * usdToCny : costUsd;
  const symbol = currency === 'CNY' ? '¥' : '$';
  if (val === 0) return `${symbol}0.0000`;
  if (val < 0.01) return `${symbol}${val.toFixed(4)}`;
  if (val < 1) return `${symbol}${val.toFixed(3)}`;
  return `${symbol}${val.toFixed(2)}`;
}
