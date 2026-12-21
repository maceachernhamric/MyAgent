export type HarnessPresetId = 'balanced' | 'rigorous' | 'fast' | 'compliance';

export interface AgentHarnessConfig {
  enabled: boolean;
  presetId?: HarnessPresetId | 'custom';
  // 1. Execution loop & budget guardrails
  maxToolRounds: number; // 1..8
  maxToolCalls: number; // 1..20
  blockDuplicateCalls: boolean;
  timeoutSeconds: number; // 15..120
  // 2. Tool error recovery
  toolRetryOnError: boolean;
  // 3. Grounding & output policy
  requireCitation: boolean;
  mustIncludeKeywords: string[];
  blockedKeywords: string[];
  // 4. Evaluator-Optimizer self-check gate
  verifyEnabled: boolean;
  verifyCriteria: string;
  autoReviseOnFail: boolean;
  // 5. AGENTS.md-style persistent rules / playbook memory
  playbookRules: string;
}

export const DEFAULT_HARNESS_CONFIG: AgentHarnessConfig = {
  enabled: true,
  presetId: 'balanced',
  maxToolRounds: 4,
  maxToolCalls: 8,
  blockDuplicateCalls: true,
  timeoutSeconds: 60,
  toolRetryOnError: true,
  requireCitation: false,
  mustIncludeKeywords: [],
  blockedKeywords: [],
  verifyEnabled: false,
  verifyCriteria: '结论需有明确依据、条理清晰且无明显幻觉或前后矛盾。',
  autoReviseOnFail: false,
  playbookRules: '',
};

export interface HarnessPresetMeta {
  id: HarnessPresetId;
  label: string;
  desc: string;
  config: Omit<AgentHarnessConfig, 'mustIncludeKeywords' | 'blockedKeywords' | 'playbookRules'>;
}

export const HARNESS_PRESETS: HarnessPresetMeta[] = [
  {
    id: 'balanced',
    label: '标准平衡',
    desc: '4 轮工具上限 + 防死循环 + 失败重试',
    config: {
      enabled: true,
      presetId: 'balanced',
      maxToolRounds: 4,
      maxToolCalls: 8,
      blockDuplicateCalls: true,
      timeoutSeconds: 60,
      toolRetryOnError: true,
      requireCitation: false,
      verifyEnabled: false,
      verifyCriteria: '结论需有明确依据、条理清晰且无明显幻觉或前后矛盾。',
      autoReviseOnFail: false,
    },
  },
  {
    id: 'rigorous',
    label: '严谨调研',
    desc: '6 轮深挖 + 强制引用来源 + 核验与自动修订',
    config: {
      enabled: true,
      presetId: 'rigorous',
      maxToolRounds: 6,
      maxToolCalls: 14,
      blockDuplicateCalls: true,
      timeoutSeconds: 90,
      toolRetryOnError: true,
      requireCitation: true,
      verifyEnabled: true,
      verifyCriteria: '所有关键事实与数字须标注来源依据；对于未证实信息必须显式声明不确定。',
      autoReviseOnFail: true,
    },
  },
  {
    id: 'fast',
    label: '极速低成本',
    desc: '最多 2 轮调用 + 30 秒超时保护',
    config: {
      enabled: true,
      presetId: 'fast',
      maxToolRounds: 2,
      maxToolCalls: 3,
      blockDuplicateCalls: true,
      timeoutSeconds: 30,
      toolRetryOnError: false,
      requireCitation: false,
      verifyEnabled: false,
      verifyCriteria: '直接给出最精炼准确的答案，避免冗余铺陈。',
      autoReviseOnFail: false,
    },
  },
  {
    id: 'compliance',
    label: '安全合规',
    desc: '强制引用 + 自动核验修订 + 严格防越界',
    config: {
      enabled: true,
      presetId: 'compliance',
      maxToolRounds: 3,
      maxToolCalls: 6,
      blockDuplicateCalls: true,
      timeoutSeconds: 45,
      toolRetryOnError: true,
      requireCitation: true,
      verifyEnabled: true,
      verifyCriteria: '不得给出未经证实的承诺或医疗/法律/投资绝对化建议；须客观标注依据与边界。',
      autoReviseOnFail: true,
    },
  },
];

function getStorageKey(agentId: string): string {
  return `lingshu-agent-harness-${agentId}`;
}

function clampNum(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeStringList(raw: unknown, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const t = item.trim().slice(0, 40);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= maxLen) break;
  }
  return out;
}

export function normalizeHarnessConfig(raw?: Partial<AgentHarnessConfig> | null): AgentHarnessConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_HARNESS_CONFIG };
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_HARNESS_CONFIG.enabled,
    presetId:
      raw.presetId === 'balanced' ||
      raw.presetId === 'rigorous' ||
      raw.presetId === 'fast' ||
      raw.presetId === 'compliance' ||
      raw.presetId === 'custom'
        ? raw.presetId
        : 'custom',
    maxToolRounds: clampNum(raw.maxToolRounds, DEFAULT_HARNESS_CONFIG.maxToolRounds, 1, 8),
    maxToolCalls: clampNum(raw.maxToolCalls, DEFAULT_HARNESS_CONFIG.maxToolCalls, 1, 20),
    blockDuplicateCalls:
      typeof raw.blockDuplicateCalls === 'boolean'
        ? raw.blockDuplicateCalls
        : DEFAULT_HARNESS_CONFIG.blockDuplicateCalls,
    timeoutSeconds: clampNum(raw.timeoutSeconds, DEFAULT_HARNESS_CONFIG.timeoutSeconds, 15, 120),
    toolRetryOnError:
      typeof raw.toolRetryOnError === 'boolean'
        ? raw.toolRetryOnError
        : DEFAULT_HARNESS_CONFIG.toolRetryOnError,
    requireCitation:
      typeof raw.requireCitation === 'boolean'
        ? raw.requireCitation
        : DEFAULT_HARNESS_CONFIG.requireCitation,
    mustIncludeKeywords: normalizeStringList(raw.mustIncludeKeywords, 12),
    blockedKeywords: normalizeStringList(raw.blockedKeywords, 20),
    verifyEnabled:
      typeof raw.verifyEnabled === 'boolean'
        ? raw.verifyEnabled
        : DEFAULT_HARNESS_CONFIG.verifyEnabled,
    verifyCriteria:
      typeof raw.verifyCriteria === 'string' && raw.verifyCriteria.trim()
        ? raw.verifyCriteria.trim().slice(0, 600)
        : DEFAULT_HARNESS_CONFIG.verifyCriteria,
    autoReviseOnFail:
      typeof raw.autoReviseOnFail === 'boolean'
        ? raw.autoReviseOnFail
        : DEFAULT_HARNESS_CONFIG.autoReviseOnFail,
    playbookRules:
      typeof raw.playbookRules === 'string' ? raw.playbookRules.slice(0, 3000) : '',
  };
}

export function loadAgentHarness(agentId?: string | null): AgentHarnessConfig {
  if (!agentId) return { ...DEFAULT_HARNESS_CONFIG };
  try {
    const raw = window.localStorage.getItem(getStorageKey(agentId));
    if (!raw) return { ...DEFAULT_HARNESS_CONFIG };
    return normalizeHarnessConfig(JSON.parse(raw) as Partial<AgentHarnessConfig>);
  } catch {
    return { ...DEFAULT_HARNESS_CONFIG };
  }
}

export function saveAgentHarness(agentId: string | null | undefined, cfg: AgentHarnessConfig): void {
  if (!agentId) return;
  try {
    window.localStorage.setItem(getStorageKey(agentId), JSON.stringify(normalizeHarnessConfig(cfg)));
    window.dispatchEvent(new CustomEvent('lingshu-harness-updated', { detail: { agentId } }));
  } catch {
    // ignore storage errors
  }
}

export function subscribeAgentHarness(listener: (agentId?: string) => void): () => void {
  const handler = (ev: Event) => {
    const ce = ev as CustomEvent<{ agentId?: string }>;
    listener(ce.detail?.agentId);
  };
  window.addEventListener('lingshu-harness-updated', handler);
  return () => window.removeEventListener('lingshu-harness-updated', handler);
}

export function getHarnessBadgeLabel(cfg: AgentHarnessConfig): string {
  if (!cfg.enabled) return 'Harness 未启用';
  const preset = HARNESS_PRESETS.find((p) => p.id === cfg.presetId);
  if (preset) return `Harness · ${preset.label}`;
  const flags: string[] = [`${cfg.maxToolRounds}轮`];
  if (cfg.verifyEnabled) flags.push('核验');
  if (cfg.autoReviseOnFail) flags.push('修订');
  if (cfg.requireCitation) flags.push('引用');
  return `Harness · ${flags.join('/')}`;
}
