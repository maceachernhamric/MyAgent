import type { AgentModel, ThinkingLevel } from '../types/agent';
import {
  CostCurrency,
  DEFAULT_PRICING,
  TokenPricingConfig,
  loadPricingConfig,
  savePricingConfig,
} from './tokenCost';

export interface WorkspaceSettings {
  defaultModel: AgentModel;
  defaultThinkingLevel: ThinkingLevel;
  currency: CostCurrency;
  dailyBudgetUsd: number;
  monthlyBudgetUsd: number;
  kbChunkSize: number;
  kbChunkOverlap: number;
  kbTopK: number;
  pricing: TokenPricingConfig;
}

export const SETTINGS_STORAGE_KEY = 'lingshu-workspace-settings-v1';
export const CURRENCY_STORAGE_KEY = 'lingshu-cost-currency';
const SETTINGS_EVENT = 'lingshu-settings-updated';

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  defaultModel: 'gemini-helium',
  defaultThinkingLevel: 'medium',
  currency: 'USD',
  dailyBudgetUsd: 1,
  monthlyBudgetUsd: 20,
  kbChunkSize: 520,
  kbChunkOverlap: 60,
  kbTopK: 6,
  pricing: DEFAULT_PRICING,
};

function clampNumber(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.min(max, Math.max(min, n));
}

export function loadWorkspaceSettings(): WorkspaceSettings {
  const pricing = loadPricingConfig();
  let currency: CostCurrency = 'USD';
  try {
    const savedCur = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
    if (savedCur === 'CNY' || savedCur === 'USD') currency = savedCur;
  } catch {
    // ignore storage access issues
  }

  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_WORKSPACE_SETTINGS, currency, pricing };
    }
    const parsed = JSON.parse(raw) as Partial<WorkspaceSettings>;
    const defaultModel: AgentModel =
      parsed.defaultModel === 'gemini-3.5-flash-lite' ? 'gemini-3.5-flash-lite' : 'gemini-helium';
    const allowedThinking: ThinkingLevel[] = ['minimal', 'low', 'medium', 'high'];
    const defaultThinkingLevel: ThinkingLevel =
      defaultModel === 'gemini-3.5-flash-lite'
        ? 'minimal'
        : allowedThinking.includes(parsed.defaultThinkingLevel as ThinkingLevel)
          ? (parsed.defaultThinkingLevel as ThinkingLevel)
          : DEFAULT_WORKSPACE_SETTINGS.defaultThinkingLevel;
    const nextCurrency: CostCurrency =
      parsed.currency === 'CNY' || parsed.currency === 'USD' ? parsed.currency : currency;

    return {
      defaultModel,
      defaultThinkingLevel,
      currency: nextCurrency,
      dailyBudgetUsd: clampNumber(parsed.dailyBudgetUsd, DEFAULT_WORKSPACE_SETTINGS.dailyBudgetUsd, 0, 10000),
      monthlyBudgetUsd: clampNumber(parsed.monthlyBudgetUsd, DEFAULT_WORKSPACE_SETTINGS.monthlyBudgetUsd, 0, 100000),
      kbChunkSize: Math.round(clampNumber(parsed.kbChunkSize, DEFAULT_WORKSPACE_SETTINGS.kbChunkSize, 200, 1500)),
      kbChunkOverlap: Math.round(clampNumber(parsed.kbChunkOverlap, DEFAULT_WORKSPACE_SETTINGS.kbChunkOverlap, 0, 300)),
      kbTopK: Math.round(clampNumber(parsed.kbTopK, DEFAULT_WORKSPACE_SETTINGS.kbTopK, 2, 12)),
      pricing,
    };
  } catch {
    return { ...DEFAULT_WORKSPACE_SETTINGS, currency, pricing };
  }
}

export function saveWorkspaceSettings(next: WorkspaceSettings): void {
  const safeOverlap = Math.min(next.kbChunkOverlap, Math.max(0, next.kbChunkSize - 80));
  const sanitized: WorkspaceSettings = {
    defaultModel: next.defaultModel,
    defaultThinkingLevel:
      next.defaultModel === 'gemini-3.5-flash-lite' ? 'minimal' : next.defaultThinkingLevel,
    currency: next.currency,
    dailyBudgetUsd: Math.max(0, Number(next.dailyBudgetUsd) || 0),
    monthlyBudgetUsd: Math.max(0, Number(next.monthlyBudgetUsd) || 0),
    kbChunkSize: Math.round(clampNumber(next.kbChunkSize, 520, 200, 1500)),
    kbChunkOverlap: Math.round(clampNumber(safeOverlap, 60, 0, 300)),
    kbTopK: Math.round(clampNumber(next.kbTopK, 6, 2, 12)),
    pricing: next.pricing,
  };

  try {
    window.localStorage.setItem(CURRENCY_STORAGE_KEY, sanitized.currency);
    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        defaultModel: sanitized.defaultModel,
        defaultThinkingLevel: sanitized.defaultThinkingLevel,
        currency: sanitized.currency,
        dailyBudgetUsd: sanitized.dailyBudgetUsd,
        monthlyBudgetUsd: sanitized.monthlyBudgetUsd,
        kbChunkSize: sanitized.kbChunkSize,
        kbChunkOverlap: sanitized.kbChunkOverlap,
        kbTopK: sanitized.kbTopK,
      })
    );
  } catch {
    // ignore storage write failures
  }

  savePricingConfig(sanitized.pricing);
  window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: sanitized }));
}

export function subscribeWorkspaceSettings(
  listener: (settings: WorkspaceSettings) => void
): () => void {
  const handler = () => listener(loadWorkspaceSettings());
  window.addEventListener(SETTINGS_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(SETTINGS_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}
