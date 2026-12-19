import { AgentCategory, AgentDraftInput, ToolId } from '../types/agent';

export const HERO_IMAGE = '/src/assets/images/hero_agent_studio_1797677654035.jpg';

export const AVATAR_PRESETS = [
  {
    key: 'research',
    label: '光学透镜',
    src: '/src/assets/images/agent_avatar_research_1797677705726.jpg',
  },
  {
    key: 'code',
    label: '精工矩阵',
    src: '/src/assets/images/agent_avatar_code_1797677653538.jpg',
  },
  {
    key: 'strategy',
    label: '阶梯架构',
    src: '/src/assets/images/agent_avatar_strategy_1797677698591.jpg',
  },
] as const;

export function resolveAvatarSrc(avatarKey: string): string | null {
  const match = AVATAR_PRESETS.find((item) => item.key === avatarKey);
  if (match) return match.src;
  if (avatarKey.startsWith('/src/assets/images/')) return avatarKey;
  return null;
}

export const CATEGORY_LABELS: Record<AgentCategory, string> = {
  research: '调研分析',
  engineering: '工程研发',
  product: '产品规划',
  writing: '内容写作',
  data: '数据洞察',
  custom: '自定义',
};

export const MODEL_OPTIONS = [
  {
    value: 'gemini-helium' as const,
    label: 'Gemini Helium',
    description: '均衡推理与速度，适合多步工具调用与复杂分析',
  },
  {
    value: 'gemini-3.5-flash-lite' as const,
    label: 'Gemini 3.5 Flash Lite',
    description: '极速低延迟响应，适合轻量分类、问答与文本处理',
  },
];

export const THINKING_OPTIONS = [
  { value: 'minimal' as const, label: '极速 (Minimal)' },
  { value: 'low' as const, label: '轻量 (Low)' },
  { value: 'medium' as const, label: '均衡 (Medium)' },
  { value: 'high' as const, label: '深度 (High)' },
];

export interface ToolCatalogItem {
  id: ToolId;
  name: string;
  kind: '内置能力' | '服务端函数';
  description: string;
  schemaSummary: string;
  testable: boolean;
  defaultArgs?: Record<string, string>;
  fields?: Array<{
    key: string;
    label: string;
    placeholder: string;
    multiline?: boolean;
  }>;
}

export const TOOLS_CATALOG: ToolCatalogItem[] = [
  {
    id: 'google_search',
    name: 'Google 实时搜索',
    kind: '内置能力',
    description: '检索最新网页信息与事实依据，并在回复末尾自动附加可点击的来源引用链接。',
    schemaSummary: '由 Interactions API 原生托管，无需手动传递参数',
    testable: false,
  },
  {
    id: 'url_context',
    name: '网页链接解读',
    kind: '内置能力',
    description: '当提问包含公开 URL 时，自动读取网页正文并结合上下文完成摘要、对比或提取。',
    schemaSummary: '自动识别提示词中的 HTTP/HTTPS URL（最多 20 个）',
    testable: false,
  },
  {
    id: 'calculate_expression',
    name: '精确表达式计算',
    kind: '服务端函数',
    description: '执行安全可靠的数学运算，避免大模型心算偏差，支持四则运算、幂次及常用科学函数。',
    schemaSummary: '{ expression: string }',
    testable: true,
    defaultArgs: { expression: '(1280 * 1.13 + 350) / 12' },
    fields: [
      {
        key: 'expression',
        label: '数学表达式',
        placeholder: '例如 (1280 * 1.13) / 12 或 sqrt(144) + round(pi, 2)',
      },
    ],
  },
  {
    id: 'get_current_datetime',
    name: '当前时间与时区',
    kind: '服务端函数',
    description: '获取服务器实时日期、完整星期格式及 Unix 时间戳，支持任意 IANA 时区转换。',
    schemaSummary: '{ timezone?: string }',
    testable: true,
    defaultArgs: { timezone: 'Asia/Shanghai' },
    fields: [
      {
        key: 'timezone',
        label: 'IANA 时区标识',
        placeholder: 'Asia/Shanghai、UTC 或 America/New_York',
      },
    ],
  },
  {
    id: 'analyze_text_stats',
    name: '文本统计与词频',
    kind: '服务端函数',
    description: '实时分析输入文本的中文字数、英文词数、段落结构、预估阅读时长及高频词分布。',
    schemaSummary: '{ text: string }',
    testable: true,
    defaultArgs: {
      text: '灵枢 Agent 平台帮助研发与产品团队快速编排 AI 工作流。\n\n通过将系统指令、知识库文档和实时工具组合起来，每个团队都可以打造可靠、可追踪的专属智能体。',
    },
    fields: [
      {
        key: 'text',
        label: '待分析文本',
        placeholder: '粘贴任意中文或英文文本...',
        multiline: true,
      },
    ],
  },
  {
    id: 'format_json_schema',
    name: 'JSON 校验与结构推断',
    kind: '服务端函数',
    description: '检查 JSON 语法有效性、输出格式化结果并递归推断对象字段类型结构。',
    schemaSummary: '{ jsonString: string }',
    testable: true,
    defaultArgs: {
      jsonString: '{"agent":"灵枢研究助手","version":1,"tools":["google_search","calculate_expression"],"enabled":true}',
    },
    fields: [
      {
        key: 'jsonString',
        label: 'JSON 内容',
        placeholder: '{"key": "value"}',
        multiline: true,
      },
    ],
  },
];

export const TOOL_NAME_MAP: Record<string, string> = Object.fromEntries(
  TOOLS_CATALOG.map((t) => [t.id, t.name])
);

export const STARTER_AGENT_TEMPLATES: AgentDraftInput[] = [
  {
    name: '行业研究分析师',
    description: '结合实时联网搜索与网页解读，输出结构化竞品对比与趋势洞察。',
    category: 'research',
    avatarKey: 'research',
    model: 'gemini-helium',
    thinkingLevel: 'medium',
    systemInstruction:
      '你是一名严谨的行业研究分析师。请先识别用户问题中的关键维度，必要时使用 Google 搜索或网页读取工具获取最新事实。输出请使用清晰的结构：核心结论、关键数据与事实、不同视角对比、待验证风险。禁止编造未证实的数字。',
    enabledTools: ['google_search', 'url_context', 'get_current_datetime'],
    knowledgeIds: [],
    starterPrompts: [
      '总结近半年企业级 AI Agent 平台的主要演进方向',
      '对比多智能体编排框架在工作流可靠性上的差异',
    ],
  },
  {
    name: '代码架构审查员',
    description: '聚焦接口设计、边界安全、性能瓶颈与 JSON 数据契约校验。',
    category: 'engineering',
    avatarKey: 'code',
    model: 'gemini-helium',
    thinkingLevel: 'high',
    systemInstruction:
      '你是一名资深软件架构师。评审代码、接口结构或技术方案时，请按「风险等级（高/中/低） -> 问题定位 -> 具体改进建议 -> 最小改动示例」的格式回复。如果涉及 JSON 结构检查，请调用 format_json_schema 工具验证。',
    enabledTools: ['format_json_schema', 'calculate_expression'],
    knowledgeIds: [],
    starterPrompts: [
      '校验并评审以下 API 响应结构是否合理',
      '设计一个支持重试与幂等性的任务队列方案',
    ],
  },
  {
    name: '产品需求规划师',
    description: '协助梳理 PRD 目标、拆解里程碑，并用计算工具估算工时与指标。',
    category: 'product',
    avatarKey: 'strategy',
    model: 'gemini-helium',
    thinkingLevel: 'medium',
    systemInstruction:
      '你是一名注重落地的产品经理。请围绕用户目标拆解出：背景与核心痛点、目标用户与场景、最小可行范围（MVP）、验收标准与潜在风险。遇到 ROI、留存率、工时或预算测算时，务必调用 calculate_expression 工具确保数字精确。',
    enabledTools: ['calculate_expression', 'get_current_datetime', 'analyze_text_stats'],
    knowledgeIds: [],
    starterPrompts: [
      '为团队知识库助手写一份 MVP 需求清单',
      '测算 5 万月活、转化率 3.2%、客单价 199 元的季度营收',
    ],
  },
];

export const KNOWLEDGE_PRESET_CATEGORIES = [
  '产品规范',
  '研发文档',
  '运营手册',
  '客户问答',
  '调研纪要',
];

// Blueprint-synced limits
export const LIMITS = {
  AGENT_NAME: 80,
  AGENT_DESC: 300,
  SYSTEM_INSTRUCTION: 8000,
  VERSION_NOTE: 200,
  WORKFLOW_NAME: 80,
  WORKFLOW_DESC: 300,
  EVAL_NAME: 80,
  EVAL_DESC: 300,
  KB_TITLE: 120,
  KB_CATEGORY: 40,
  KB_CONTENT: 20000,
  CONVERSATION_TITLE: 120,
  MESSAGE_CONTENT: 30000,
  PROMPT_PREVIEW: 300,
  OUTPUT_PREVIEW: 500,
  ERROR_PREVIEW: 500,
  CUSTOM_TOOL_NAME: 60,
  CUSTOM_TOOL_SLUG: 48,
  CUSTOM_TOOL_DESC: 300,
  CUSTOM_TOOL_URL: 500,
};
