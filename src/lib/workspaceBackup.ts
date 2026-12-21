import type {
  AgentConfig,
  AgentDraftInput,
  CustomTool,
  CustomToolDraftInput,
  EvalSuite,
  EvalSuiteDraftInput,
  KnowledgeDoc,
  WorkflowConfig,
  WorkflowDraftInput,
} from '../types/agent';
import {
  EXPORT_SCHEMA_VERSION,
  ExportedWorkflow,
  buildAgentsExport,
  buildEvalSuitesExport,
  buildWorkflowsExport,
  parseAgentsImport,
  parseEvalSuitesImport,
  parseWorkflowsImport,
} from './configPortability';
import type { WorkspaceSettings } from './workspaceSettings';
import { type AgentHarnessConfig, normalizeHarnessConfig } from './agentHarness';
import { type PromptTemplate, loadCustomPromptTemplates } from './promptTemplates';

const HARNESS_PREFIX = 'lingshu-agent-harness-';

export function collectSavedHarnesses(): Record<string, AgentHarnessConfig> {
  const map: Record<string, AgentHarnessConfig> = {};
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(HARNESS_PREFIX)) continue;
      const agentId = key.slice(HARNESS_PREFIX.length).trim();
      if (!agentId) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<AgentHarnessConfig>;
      map[agentId] = normalizeHarnessConfig(parsed);
    }
  } catch {
    // ignore storage read issues
  }
  return map;
}

export interface ExportedKnowledgeDoc {
  title: string;
  category: string;
  content: string;
}

export interface WorkspaceBackupBundle {
  schemaVersion: number;
  kind: 'lingshu_workspace_backup';
  exportedAt: string;
  appName: string;
  agents: AgentDraftInput[];
  workflows: ExportedWorkflow[];
  knowledgeDocs: ExportedKnowledgeDoc[];
  evalSuites: EvalSuiteDraftInput[];
  customTools: CustomToolDraftInput[];
  settings?: Partial<WorkspaceSettings>;
  harnesses?: Record<string, AgentHarnessConfig>;
  promptTemplates?: PromptTemplate[];
}

export interface ParsedWorkspaceBackup {
  bundle: WorkspaceBackupBundle | null;
  agents: AgentDraftInput[];
  workflowsRaw: ExportedWorkflow[];
  knowledgeDocs: ExportedKnowledgeDoc[];
  evalSuites: EvalSuiteDraftInput[];
  customTools: CustomToolDraftInput[];
  settings?: Partial<WorkspaceSettings>;
  harnesses?: Record<string, AgentHarnessConfig>;
  promptTemplates?: PromptTemplate[];
  error?: string;
}

export function buildWorkspaceBackup(params: {
  agents: AgentConfig[];
  workflows: WorkflowConfig[];
  knowledgeDocs: KnowledgeDoc[];
  evalSuites: EvalSuite[];
  customTools: CustomTool[];
  settings?: WorkspaceSettings;
}): WorkspaceBackupBundle {
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    kind: 'lingshu_workspace_backup',
    exportedAt: new Date().toISOString(),
    appName: '灵枢 Agent',
    agents: buildAgentsExport(params.agents).agents,
    workflows: buildWorkflowsExport(params.workflows, params.agents).workflows,
    knowledgeDocs: params.knowledgeDocs.map((d) => ({
      title: d.title,
      category: d.category,
      content: d.content,
    })),
    evalSuites: buildEvalSuitesExport(params.evalSuites).suites,
    customTools: params.customTools.map((t) => ({
      name: t.name,
      slug: t.slug,
      description: t.description,
      method: t.method,
      url: t.url,
      headers: t.headers.map((h) => ({ key: h.key, value: h.value })),
      parameters: t.parameters.map((p) => ({
        name: p.name,
        type: p.type,
        description: p.description,
        required: p.required,
      })),
    })),
    ...(params.settings ? { settings: params.settings } : {}),
    harnesses: collectSavedHarnesses(),
    promptTemplates: loadCustomPromptTemplates(),
  };
}

export function parseWorkspaceBackup(rawText: string): ParsedWorkspaceBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      bundle: null,
      agents: [],
      workflowsRaw: [],
      knowledgeDocs: [],
      evalSuites: [],
      customTools: [],
      error: 'JSON 文件格式无效，请确认是有效的全量备份文件。',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      bundle: null,
      agents: [],
      workflowsRaw: [],
      knowledgeDocs: [],
      evalSuites: [],
      customTools: [],
      error: '备份文件内容结构不符合要求。',
    };
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.kind && obj.kind !== 'lingshu_workspace_backup') {
    return {
      bundle: null,
      agents: [],
      workflowsRaw: [],
      knowledgeDocs: [],
      evalSuites: [],
      customTools: [],
      error: '该文件不是灵枢 Agent 全量备份文件（请选择正确的导出 JSON）。',
    };
  }

  const agentsRes = Array.isArray(obj.agents) && obj.agents.length > 0
    ? parseAgentsImport(JSON.stringify({ agents: obj.agents }))
    : { items: [] };

  const evalsRes = Array.isArray(obj.evalSuites) && obj.evalSuites.length > 0
    ? parseEvalSuitesImport(JSON.stringify({ suites: obj.evalSuites }))
    : { items: [] };

  const knowledgeDocs: ExportedKnowledgeDoc[] = Array.isArray(obj.knowledgeDocs)
    ? obj.knowledgeDocs
        .map((d) => {
          if (!d || typeof d !== 'object') return null;
          const rec = d as Record<string, unknown>;
          const title = typeof rec.title === 'string' ? rec.title.trim().slice(0, 120) : '';
          const content = typeof rec.content === 'string' ? rec.content.trim().slice(0, 120000) : '';
          const category =
            typeof rec.category === 'string' && rec.category.trim()
              ? rec.category.trim().slice(0, 40)
              : '产品规范';
          if (!title || !content) return null;
          return { title, category, content };
        })
        .filter((d): d is ExportedKnowledgeDoc => d !== null)
        .slice(0, 40)
    : [];

  const customTools: CustomToolDraftInput[] = Array.isArray(obj.customTools)
    ? obj.customTools
        .map((t): CustomToolDraftInput | null => {
          if (!t || typeof t !== 'object') return null;
          const rec = t as Record<string, unknown>;
          const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 60) : '';
          const slug = typeof rec.slug === 'string' ? rec.slug.trim().slice(0, 60) : '';
          const url = typeof rec.url === 'string' ? rec.url.trim().slice(0, 500) : '';
          if (!name || !slug || !url) return null;
          const method =
            rec.method === 'GET' || rec.method === 'PUT' || rec.method === 'POST'
              ? rec.method
              : 'POST';
          const headers = Array.isArray(rec.headers)
            ? rec.headers
                .map((h) => {
                  if (!h || typeof h !== 'object') return null;
                  const hr = h as Record<string, unknown>;
                  const key = typeof hr.key === 'string' ? hr.key.trim().slice(0, 80) : '';
                  const value = typeof hr.value === 'string' ? hr.value.trim().slice(0, 400) : '';
                  return key ? { key, value } : null;
                })
                .filter((h): h is { key: string; value: string } => h !== null)
                .slice(0, 10)
            : [];
          const parameters: CustomToolDraftInput['parameters'] = Array.isArray(rec.parameters)
            ? rec.parameters
                .map((p): CustomToolDraftInput['parameters'][number] | null => {
                  if (!p || typeof p !== 'object') return null;
                  const pr = p as Record<string, unknown>;
                  const pName = typeof pr.name === 'string' ? pr.name.trim().slice(0, 50) : '';
                  if (!pName) return null;
                  const pType: 'string' | 'number' | 'boolean' =
                    pr.type === 'number' || pr.type === 'boolean' || pr.type === 'string'
                      ? pr.type
                      : 'string';
                  return {
                    name: pName,
                    type: pType,
                    description:
                      typeof pr.description === 'string' ? pr.description.trim().slice(0, 200) : '',
                    required: Boolean(pr.required),
                  };
                })
                .filter((p): p is CustomToolDraftInput['parameters'][number] => p !== null)
                .slice(0, 12)
            : [];
          return {
            name,
            slug,
            description:
              typeof rec.description === 'string' ? rec.description.trim().slice(0, 300) : '',
            method,
            url,
            headers,
            parameters,
          };
        })
        .filter((t): t is CustomToolDraftInput => t !== null)
        .slice(0, 30)
    : [];

  const workflowsRaw = Array.isArray(obj.workflows)
    ? (obj.workflows as ExportedWorkflow[]).slice(0, 30)
    : [];

  const settings =
    obj.settings && typeof obj.settings === 'object'
      ? (obj.settings as Partial<WorkspaceSettings>)
      : undefined;

  const harnesses: Record<string, AgentHarnessConfig> = {};
  if (obj.harnesses && typeof obj.harnesses === 'object' && !Array.isArray(obj.harnesses)) {
    for (const [k, v] of Object.entries(obj.harnesses as Record<string, unknown>)) {
      const id = k.trim().slice(0, 120);
      if (!id || !v || typeof v !== 'object') continue;
      harnesses[id] = normalizeHarnessConfig(v as Partial<AgentHarnessConfig>);
    }
  }
  const harnessCount = Object.keys(harnesses).length;

  const promptTemplates: PromptTemplate[] = Array.isArray(obj.promptTemplates)
    ? obj.promptTemplates
        .map((item): PromptTemplate | null => {
          if (!item || typeof item !== 'object') return null;
          const r = item as Record<string, unknown>;
          const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 80) : '';
          const name = typeof r.name === 'string' ? r.name.trim().slice(0, 40) : '';
          const content = typeof r.content === 'string' ? r.content.trim().slice(0, 4000) : '';
          const category =
            typeof r.category === 'string' && r.category.trim()
              ? r.category.trim().slice(0, 20)
              : '自定义';
          if (!id || !name || !content) return null;
          return { id, name, category, content, isBuiltIn: false };
        })
        .filter((t): t is PromptTemplate => t !== null)
        .slice(0, 100)
    : [];

  const totalCount =
    agentsRes.items.length +
    workflowsRaw.length +
    knowledgeDocs.length +
    evalsRes.items.length +
    customTools.length +
    harnessCount +
    promptTemplates.length;

  if (totalCount === 0 && !settings) {
    return {
      bundle: null,
      agents: [],
      workflowsRaw: [],
      knowledgeDocs: [],
      evalSuites: [],
      customTools: [],
      error: '备份文件中未检测到可恢复的数据。',
    };
  }

  return {
    bundle: {
      schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : EXPORT_SCHEMA_VERSION,
      kind: 'lingshu_workspace_backup',
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : '',
      appName: '灵枢 Agent',
      agents: agentsRes.items,
      workflows: workflowsRaw,
      knowledgeDocs,
      evalSuites: evalsRes.items,
      customTools,
      settings,
      ...(harnessCount > 0 ? { harnesses } : {}),
      ...(promptTemplates.length > 0 ? { promptTemplates } : {}),
    },
    agents: agentsRes.items,
    workflowsRaw,
    knowledgeDocs,
    evalSuites: evalsRes.items,
    customTools,
    settings,
    ...(harnessCount > 0 ? { harnesses } : {}),
    ...(promptTemplates.length > 0 ? { promptTemplates } : {}),
  };
}

export function resolveBackupWorkflows(
  workflowsRaw: ExportedWorkflow[],
  availableAgents: AgentConfig[]
): { items: WorkflowDraftInput[]; unmatchedCount: number; error?: string } {
  if (workflowsRaw.length === 0) return { items: [], unmatchedCount: 0 };
  return parseWorkflowsImport(JSON.stringify({ workflows: workflowsRaw }), availableAgents);
}
