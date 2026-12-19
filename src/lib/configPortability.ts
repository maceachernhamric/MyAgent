import {
  AgentCategory,
  AgentConfig,
  AgentDraftInput,
  AgentModel,
  EvalCase,
  EvalSuite,
  EvalSuiteDraftInput,
  ThinkingLevel,
  ToolId,
  WorkflowConfig,
  WorkflowDraftInput,
  WorkflowEdge,
  WorkflowEdgeConditionType,
  WorkflowStep,
} from '../types/agent';
import { LIMITS } from './toolsCatalog';

export const EXPORT_SCHEMA_VERSION = 1;

const ALLOWED_CATEGORIES = new Set<AgentCategory>([
  'research',
  'engineering',
  'product',
  'writing',
  'data',
  'custom',
]);
const ALLOWED_MODELS = new Set<AgentModel>(['gemini-helium', 'gemini-3.5-flash-lite']);
const ALLOWED_THINKING = new Set<ThinkingLevel>(['minimal', 'low', 'medium', 'high']);
const ALLOWED_TOOLS = new Set<ToolId>([
  'google_search',
  'url_context',
  'calculate_expression',
  'get_current_datetime',
  'analyze_text_stats',
  'format_json_schema',
]);

export interface ExportedWorkflowStep {
  label: string;
  agentName: string;
  instructionTemplate: string;
  x?: number;
  y?: number;
}

export interface ExportedWorkflowEdge {
  fromStepIndex: number;
  toStepIndex: number;
  conditionType: WorkflowEdgeConditionType;
  conditionValue: string;
  label?: string;
}

export interface ExportedWorkflow {
  name: string;
  description: string;
  steps: ExportedWorkflowStep[];
  edges?: ExportedWorkflowEdge[];
}

export interface AgentsExportBundle {
  schemaVersion: number;
  kind: 'lingshu_agents';
  exportedAt: string;
  agents: AgentDraftInput[];
}

export interface WorkflowsExportBundle {
  schemaVersion: number;
  kind: 'lingshu_workflows';
  exportedAt: string;
  workflows: ExportedWorkflow[];
}

export interface EvalSuitesExportBundle {
  schemaVersion: number;
  kind: 'lingshu_eval_suites';
  exportedAt: string;
  suites: EvalSuiteDraftInput[];
}

export function downloadJsonFile(filename: string, payload: unknown): void {
  const safeName = filename.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5.]+/g, '-').slice(0, 80);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName.endsWith('.json') ? safeName : `${safeName}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildAgentsExport(agents: AgentConfig[]): AgentsExportBundle {
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    kind: 'lingshu_agents',
    exportedAt: new Date().toISOString(),
    agents: agents.map((a) => ({
      name: a.name,
      description: a.description,
      category: a.category,
      avatarKey: a.avatarKey,
      model: a.model,
      thinkingLevel: a.thinkingLevel,
      systemInstruction: a.systemInstruction,
      enabledTools: [...a.enabledTools],
      customToolIds: [],
      knowledgeIds: [],
      starterPrompts: [...a.starterPrompts],
    })),
  };
}

export function buildWorkflowsExport(
  workflows: WorkflowConfig[],
  agents: AgentConfig[]
): WorkflowsExportBundle {
  const agentNameById = new Map(agents.map((a) => [a.id, a.name]));
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    kind: 'lingshu_workflows',
    exportedAt: new Date().toISOString(),
    workflows: workflows.map((wf) => {
      const idxByStepId = new Map(wf.steps.map((s, idx) => [s.id, idx]));
      const exportedEdges: ExportedWorkflowEdge[] = (wf.edges || [])
        .map((e) => {
          const fromStepIndex = idxByStepId.get(e.fromStepId);
          const toStepIndex = idxByStepId.get(e.toStepId);
          if (fromStepIndex === undefined || toStepIndex === undefined) return null;
          return {
            fromStepIndex,
            toStepIndex,
            conditionType: e.conditionType,
            conditionValue: e.conditionValue || '',
            ...(e.label ? { label: e.label } : {}),
          };
        })
        .filter((item): item is ExportedWorkflowEdge => item !== null);
      return {
        name: wf.name,
        description: wf.description,
        steps: wf.steps.map((s) => ({
          label: s.label,
          agentName: agentNameById.get(s.agentId) || '',
          instructionTemplate: s.instructionTemplate,
          ...(typeof s.x === 'number' ? { x: Math.round(s.x) } : {}),
          ...(typeof s.y === 'number' ? { y: Math.round(s.y) } : {}),
        })),
        ...(wf.edges !== undefined ? { edges: exportedEdges } : {}),
      };
    }),
  };
}

export function buildEvalSuitesExport(suites: EvalSuite[]): EvalSuitesExportBundle {
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    kind: 'lingshu_eval_suites',
    exportedAt: new Date().toISOString(),
    suites: suites.map((s) => ({
      name: s.name,
      description: s.description,
      cases: s.cases.map((c) => ({
        id: c.id,
        prompt: c.prompt,
        expectedKeywords: [...c.expectedKeywords],
        judgeCriteria: c.judgeCriteria,
      })),
    })),
  };
}

function asString(v: unknown, maxLen: number): string {
  return typeof v === 'string' ? v.trim().slice(0, maxLen) : '';
}

function makeImportId(prefix: string, idx: number): string {
  return `${prefix}_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
}

export function parseAgentsImport(rawText: string): {
  items: AgentDraftInput[];
  error?: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { items: [], error: 'JSON 格式无效，请检查文件内容。' };
  }

  let list: unknown[] = [];
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.agents)) list = obj.agents;
    else if (typeof obj.name === 'string' && typeof obj.systemInstruction === 'string') {
      list = [obj];
    }
  }

  if (list.length === 0) {
    return { items: [], error: '未在文件中找到有效的 Agent 配置。' };
  }

  const items: AgentDraftInput[] = [];
  for (const entry of list.slice(0, 30)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const name = asString(obj.name, LIMITS.AGENT_NAME);
    if (!name) continue;

    const categoryRaw = asString(obj.category, 32) as AgentCategory;
    const modelRaw = asString(obj.model, 40) as AgentModel;
    const thinkingRaw = asString(obj.thinkingLevel, 16) as ThinkingLevel;

    const model: AgentModel = ALLOWED_MODELS.has(modelRaw) ? modelRaw : 'gemini-helium';
    const thinkingLevel: ThinkingLevel =
      model === 'gemini-3.5-flash-lite'
        ? 'minimal'
        : ALLOWED_THINKING.has(thinkingRaw)
          ? thinkingRaw
          : 'medium';

    const enabledTools = Array.isArray(obj.enabledTools)
      ? Array.from(
          new Set(
            obj.enabledTools
              .map((t) => (typeof t === 'string' ? (t as ToolId) : null))
              .filter((t): t is ToolId => t !== null && ALLOWED_TOOLS.has(t))
          )
        ).slice(0, 10)
      : [];

    const starterPrompts = Array.isArray(obj.starterPrompts)
      ? obj.starterPrompts
          .map((p) => asString(p, 200))
          .filter(Boolean)
          .slice(0, 6)
      : [];

    items.push({
      name,
      description: asString(obj.description, LIMITS.AGENT_DESC),
      category: ALLOWED_CATEGORIES.has(categoryRaw) ? categoryRaw : 'custom',
      avatarKey: asString(obj.avatarKey, 200) || 'research',
      model,
      thinkingLevel,
      systemInstruction: asString(obj.systemInstruction, LIMITS.SYSTEM_INSTRUCTION),
      enabledTools,
      customToolIds: [],
      knowledgeIds: [],
      starterPrompts,
    });
  }

  if (items.length === 0) {
    return { items: [], error: '所有条目的名称均为空，无法导入。' };
  }
  return { items };
}

export function parseWorkflowsImport(
  rawText: string,
  agents: AgentConfig[]
): {
  items: WorkflowDraftInput[];
  unmatchedCount: number;
  error?: string;
} {
  if (agents.length === 0) {
    return { items: [], unmatchedCount: 0, error: '导入工作流前请至少先创建一个 Agent。' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { items: [], unmatchedCount: 0, error: 'JSON 格式无效，请检查文件内容。' };
  }

  let list: unknown[] = [];
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.workflows)) list = obj.workflows;
    else if (typeof obj.name === 'string' && Array.isArray(obj.steps)) list = [obj];
  }

  if (list.length === 0) {
    return { items: [], unmatchedCount: 0, error: '未在文件中找到有效的工作流配置。' };
  }

  const agentIdByName = new Map(agents.map((a) => [a.name.trim().toLowerCase(), a.id]));
  const fallbackAgentId = agents[0].id;
  let unmatchedCount = 0;

  const items: WorkflowDraftInput[] = [];
  for (const entry of list.slice(0, 20)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const name = asString(obj.name, LIMITS.WORKFLOW_NAME);
    const rawSteps = Array.isArray(obj.steps) ? obj.steps.slice(0, 8) : [];
    if (!name || rawSteps.length === 0) continue;

    const steps: WorkflowStep[] = [];
    for (let i = 0; i < rawSteps.length; i++) {
      const s = (rawSteps[i] || {}) as Record<string, unknown>;
      const targetName = asString(s.agentName, LIMITS.AGENT_NAME).toLowerCase();
      const matchedId = targetName ? agentIdByName.get(targetName) : undefined;
      if (!matchedId) unmatchedCount += 1;

      steps.push({
        id: makeImportId('step', i),
        agentId: matchedId || fallbackAgentId,
        label: asString(s.label, 60) || `步骤 ${i + 1}`,
        instructionTemplate:
          asString(s.instructionTemplate, 4000) || (i === 0 ? '{{input}}' : '{{prev}}'),
        ...(typeof s.x === 'number' && Number.isFinite(s.x) ? { x: Math.max(0, Math.round(s.x)) } : {}),
        ...(typeof s.y === 'number' && Number.isFinite(s.y) ? { y: Math.max(0, Math.round(s.y)) } : {}),
      });
    }

    let importedEdges: WorkflowEdge[] | undefined;
    if (Array.isArray(obj.edges)) {
      importedEdges = [];
      obj.edges.slice(0, 24).forEach((rawEdge, eIdx) => {
        if (!rawEdge || typeof rawEdge !== 'object') return;
        const e = rawEdge as Record<string, unknown>;
        const fromIdx = typeof e.fromStepIndex === 'number' ? e.fromStepIndex : -1;
        const toIdx = typeof e.toStepIndex === 'number' ? e.toStepIndex : -1;
        if (
          !Number.isInteger(fromIdx) ||
          !Number.isInteger(toIdx) ||
          fromIdx < 0 ||
          toIdx < 0 ||
          fromIdx >= steps.length ||
          toIdx >= steps.length ||
          fromIdx === toIdx
        ) {
          return;
        }
        const condRaw = asString(e.conditionType, 24);
        const conditionType: WorkflowEdgeConditionType =
          condRaw === 'contains' || condRaw === 'not_contains' || condRaw === 'ai_condition'
            ? condRaw
            : 'always';
        importedEdges!.push({
          id: makeImportId('edge', eIdx),
          fromStepId: steps[fromIdx].id,
          toStepId: steps[toIdx].id,
          conditionType,
          conditionValue: asString(e.conditionValue, 200),
          ...(typeof e.label === 'string' && e.label.trim()
            ? { label: asString(e.label, 40) }
            : {}),
        });
      });
    }

    items.push({
      name,
      description: asString(obj.description, LIMITS.WORKFLOW_DESC),
      steps,
      ...(importedEdges !== undefined ? { edges: importedEdges } : {}),
    });
  }

  if (items.length === 0) {
    return { items: [], unmatchedCount: 0, error: '所有工作流均缺少名称或执行步骤，无法导入。' };
  }
  return { items, unmatchedCount };
}

export function parseEvalSuitesImport(rawText: string): {
  items: EvalSuiteDraftInput[];
  error?: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { items: [], error: 'JSON 格式无效，请检查文件内容。' };
  }

  let list: unknown[] = [];
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.suites)) list = obj.suites;
    else if (typeof obj.name === 'string' && Array.isArray(obj.cases)) list = [obj];
  }

  if (list.length === 0) {
    return { items: [], error: '未在文件中找到有效的评测集配置。' };
  }

  const items: EvalSuiteDraftInput[] = [];
  for (const entry of list.slice(0, 20)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const name = asString(obj.name, LIMITS.EVAL_NAME);
    const rawCases = Array.isArray(obj.cases) ? obj.cases.slice(0, 25) : [];
    if (!name || rawCases.length === 0) continue;

    const cases: EvalCase[] = [];
    for (let i = 0; i < rawCases.length; i++) {
      const c = (rawCases[i] || {}) as Record<string, unknown>;
      const prompt = asString(c.prompt, 4000);
      if (!prompt) continue;
      const expectedKeywords = Array.isArray(c.expectedKeywords)
        ? c.expectedKeywords
            .map((k) => asString(k, 80))
            .filter(Boolean)
            .slice(0, 12)
        : [];
      cases.push({
        id: makeImportId('case', i),
        prompt,
        expectedKeywords,
        judgeCriteria: asString(c.judgeCriteria, 1000),
      });
    }

    if (cases.length === 0) continue;
    items.push({
      name,
      description: asString(obj.description, LIMITS.EVAL_DESC),
      cases,
    });
  }

  if (items.length === 0) {
    return { items: [], error: '所有评测集均缺少名称或有效用例，无法导入。' };
  }
  return { items };
}
