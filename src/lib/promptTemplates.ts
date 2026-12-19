export interface PromptTemplate {
  id: string;
  name: string;
  category: string;
  content: string;
  isBuiltIn?: boolean;
}

export interface TemplateVariableDef {
  name: string;
  defaultValue: string;
}

const STORAGE_KEY = 'lingshu-prompt-templates-v1';

export const BUILT_IN_TEMPLATES: PromptTemplate[] = [
  {
    id: 'builtin-competitor',
    name: '竞品分析简报',
    category: '调研分析',
    isBuiltIn: true,
    content:
      '请围绕「{{产品名}}」与主要竞品「{{竞品列表:飞书、Notion}}」做一份结构化对比分析，重点维度包括：{{关注维度:定价策略、核心差异化、目标客群}}，最后给出面向「{{受众:产品负责人}}」的 3 条可落地建议。',
  },
  {
    id: 'builtin-code-review',
    name: '代码评审清单',
    category: '工程研发',
    isBuiltIn: true,
    content:
      '请从性能、安全性、可维护性和边界条件四个维度审查以下 {{语言:TypeScript}} 代码：\n\n代码片段：\n{{代码内容}}\n\n重点关注：{{重点关注:并发安全与错误处理}}。',
  },
  {
    id: 'builtin-prd',
    name: 'PRD 需求拆解',
    category: '产品规划',
    isBuiltIn: true,
    content:
      '请为「{{功能名称}}」撰写精简 PRD，包含背景与目标、核心用户故事、异常流程和上线验收指标。\n目标用户：{{目标用户}}\n预期上线周期：{{周期:2 周}}\n核心约束：{{约束条件:兼容移动端与深色模式}}',
  },
  {
    id: 'builtin-meeting',
    name: '会议纪要提炼',
    category: '内容写作',
    isBuiltIn: true,
    content:
      '请将以下「{{会议主题:周度同步会}}」的原始记录整理为：1) 核心结论（不超过 5 条）；2) 待办行动项表格（含负责人与截止时间）；3) 遗留风险。\n\n原始记录：\n{{会议记录}}',
  },
];

export function loadCustomPromptTemplates(): PromptTemplate[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item): PromptTemplate | null => {
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : '';
        const name = typeof r.name === 'string' ? r.name.trim().slice(0, 40) : '';
        const content = typeof r.content === 'string' ? r.content.trim().slice(0, 4000) : '';
        const category =
          typeof r.category === 'string' && r.category.trim() ? r.category.trim().slice(0, 20) : '自定义';
        if (!id || !name || !content) return null;
        return { id, name, category, content, isBuiltIn: false };
      })
      .filter((t): t is PromptTemplate => t !== null);
  } catch {
    return [];
  }
}

export function saveCustomPromptTemplates(items: PromptTemplate[]): void {
  try {
    const customOnly = items.filter((t) => !t.isBuiltIn);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(customOnly));
  } catch {
    // ignore storage write failures
  }
}

export function extractTemplateVars(content: string): TemplateVariableDef[] {
  const regex = /\{\{\s*([^}:]+?)(?::([^}]*))?\s*\}\}/g;
  const seen = new Set<string>();
  const vars: TemplateVariableDef[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const name = match[1].trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    vars.push({
      name,
      defaultValue: (match[2] ?? '').trim(),
    });
  }
  return vars;
}

export function renderPromptTemplate(
  content: string,
  values: Record<string, string>
): string {
  return content.replace(
    /\{\{\s*([^}:]+?)(?::([^}]*))?\s*\}\}/g,
    (_, rawName: string, rawDefault?: string) => {
      const name = rawName.trim();
      const val = values[name];
      if (typeof val === 'string' && val.trim().length > 0) return val;
      if (typeof rawDefault === 'string' && rawDefault.trim().length > 0) return rawDefault.trim();
      return `{{${name}}}`;
    }
  );
}
