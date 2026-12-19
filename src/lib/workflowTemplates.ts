import type { AgentConfig, WorkflowEdge, WorkflowStep } from '../types/agent';
import { autoLayoutWorkflow, makeEdgeId, makeStepId } from './workflowGraph';

export type WorkflowTemplateCategory = 'serial' | 'parallel' | 'ai_routing' | 'conditional';

export interface WorkflowTemplateBuildResult {
  steps: WorkflowStep[];
  edges: WorkflowEdge[];
  selectNodeId?: string;
  selectEdgeId?: string;
  zoom: number;
  notice: string;
}

export interface WorkflowTopologyTemplate {
  id: string;
  name: string;
  category: WorkflowTemplateCategory;
  badge: string;
  description: string;
  nodeCount: number;
  edgeCount: number;
  preview: {
    nodes: Array<{ x: number; y: number; tone?: 'default' | 'ai' | 'cond' | 'parallel' }>;
    edges: Array<{ from: number; to: number; style?: 'solid' | 'ai' | 'cond' }>;
  };
  build: (agents: AgentConfig[]) => WorkflowTemplateBuildResult;
}

export const TEMPLATE_CATEGORY_LABELS: Record<'all' | WorkflowTemplateCategory, string> = {
  all: '全部',
  serial: '串行',
  parallel: '并行',
  ai_routing: 'AI 路由',
  conditional: '条件分支',
};

function pickAgentId(agents: AgentConfig[], index: number): string {
  if (agents.length === 0) return '';
  return agents[index % agents.length]?.id || agents[0]?.id || '';
}

export const WORKFLOW_TOPOLOGY_TEMPLATES: WorkflowTopologyTemplate[] = [
  {
    id: 'serial-pipeline',
    name: '标准串行流水线',
    category: 'serial',
    badge: '串行',
    description: '需求拆解 → 内容撰写 → 审校定稿，适合稳定逐步交付。',
    nodeCount: 3,
    edgeCount: 2,
    preview: {
      nodes: [
        { x: 18, y: 30 },
        { x: 70, y: 30 },
        { x: 122, y: 30 },
      ],
      edges: [
        { from: 0, to: 1 },
        { from: 1, to: 2 },
      ],
    },
    build: (agents) => {
      const s1 = makeStepId();
      const s2 = makeStepId();
      const s3 = makeStepId();
      const steps: WorkflowStep[] = [
        {
          id: s1,
          agentId: pickAgentId(agents, 0),
          label: '需求拆解与提纲',
          instructionTemplate:
            '请分析以下任务目标、目标受众与关键交付要素，输出结构化提纲：\n\n{{input}}',
        },
        {
          id: s2,
          agentId: pickAgentId(agents, 1),
          label: '核心方案撰写',
          instructionTemplate:
            '原始任务：\n{{input}}\n\n基于提纲：\n{{prev}}\n\n请撰写完整、具体、可执行的正文内容。',
        },
        {
          id: s3,
          agentId: pickAgentId(agents, 2),
          label: '审校润色与定稿',
          instructionTemplate:
            '原始任务：\n{{input}}\n\n初稿内容：\n{{prev}}\n\n请核查事实一致性、逻辑漏洞与表达清晰度，输出最终定稿。',
        },
      ];
      const edges: WorkflowEdge[] = [
        { id: makeEdgeId(), fromStepId: s1, toStepId: s2, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: s2, toStepId: s3, conditionType: 'always', conditionValue: '' },
      ];
      return {
        steps: autoLayoutWorkflow(steps, edges),
        edges,
        selectNodeId: s1,
        zoom: 0.92,
        notice: '已加载「标准串行流水线」模板，点击「保存拓扑」即可生效。',
      };
    },
  },
  {
    id: 'parallel-diamond',
    name: '并行菱形汇总',
    category: 'parallel',
    badge: '并行 ×2',
    description: '先拆解后双路并行分析机会与风险，最后统一汇总决策。',
    nodeCount: 4,
    edgeCount: 4,
    preview: {
      nodes: [
        { x: 18, y: 30 },
        { x: 70, y: 14, tone: 'parallel' },
        { x: 70, y: 46, tone: 'parallel' },
        { x: 122, y: 30 },
      ],
      edges: [
        { from: 0, to: 1 },
        { from: 0, to: 2 },
        { from: 1, to: 3 },
        { from: 2, to: 3 },
      ],
    },
    build: (agents) => {
      const sStart = makeStepId();
      const sBranchA = makeStepId();
      const sBranchB = makeStepId();
      const sMerge = makeStepId();
      const steps: WorkflowStep[] = [
        {
          id: sStart,
          agentId: pickAgentId(agents, 0),
          label: '任务拆解与规划',
          instructionTemplate:
            '请围绕以下目标拆解核心维度、关键假设与信息缺口：\n\n{{input}}',
        },
        {
          id: sBranchA,
          agentId: pickAgentId(agents, 1),
          label: '并行分析 A（机会与方案）',
          instructionTemplate:
            '原始任务：\n{{input}}\n\n前置拆解：\n{{prev}}\n\n请聚焦可行方案、核心优势与落地路径，给出结构化建议。',
        },
        {
          id: sBranchB,
          agentId: pickAgentId(agents, 2),
          label: '并行分析 B（风险与边界）',
          instructionTemplate:
            '原始任务：\n{{input}}\n\n前置拆解：\n{{prev}}\n\n请聚焦潜在风险、约束条件、成本与反例，提出缓解措施。',
        },
        {
          id: sMerge,
          agentId: pickAgentId(agents, 3),
          label: '汇总成稿与决策建议',
          instructionTemplate:
            '原始任务：\n{{input}}\n\n以下为两个并行分支的分析结果：\n{{prev}}\n\n请整合优势与风险，输出可执行的最终结论与行动清单。',
        },
      ];
      const edges: WorkflowEdge[] = [
        { id: makeEdgeId(), fromStepId: sStart, toStepId: sBranchA, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: sStart, toStepId: sBranchB, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: sBranchA, toStepId: sMerge, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: sBranchB, toStepId: sMerge, conditionType: 'always', conditionValue: '' },
      ];
      return {
        steps: autoLayoutWorkflow(steps, edges),
        edges,
        selectNodeId: sStart,
        zoom: 0.84,
        notice: '已加载「并行菱形汇总」模板，点击「保存拓扑」即可生效。',
      };
    },
  },
  {
    id: 'ai-triage-routing',
    name: 'AI 语义风控分流',
    category: 'ai_routing',
    badge: 'AI 语义路由',
    description: '由模型按自然语言条件判断风险等级，分流至深度审查或快速通道。',
    nodeCount: 4,
    edgeCount: 4,
    preview: {
      nodes: [
        { x: 18, y: 30 },
        { x: 70, y: 14, tone: 'ai' },
        { x: 70, y: 46, tone: 'ai' },
        { x: 122, y: 30 },
      ],
      edges: [
        { from: 0, to: 1, style: 'ai' },
        { from: 0, to: 2, style: 'ai' },
        { from: 1, to: 3 },
        { from: 2, to: 3 },
      ],
    },
    build: (agents) => {
      const sTriage = makeStepId();
      const sRisk = makeStepId();
      const sFast = makeStepId();
      const sFinal = makeStepId();
      const steps: WorkflowStep[] = [
        {
          id: sTriage,
          agentId: pickAgentId(agents, 0),
          label: '需求初审与风险评估',
          instructionTemplate:
            '请分析以下任务的需求复杂度、合规/安全风险等级及关键前置条件：\n\n{{input}}\n\n请在结尾明确说明该需求是否属于高风险或需深度审查的事项。',
        },
        {
          id: sRisk,
          agentId: pickAgentId(agents, 1),
          label: '深度风控与审查方案',
          instructionTemplate:
            '原始任务：\n{{input}}\n\n初审结论：\n{{prev}}\n\n该事项被 AI 路由判定为存在风险或高复杂度，请给出详细的风险缓解方案与验收清单。',
        },
        {
          id: sFast,
          agentId: pickAgentId(agents, 2),
          label: '常规快速执行方案',
          instructionTemplate:
            '原始任务：\n{{input}}\n\n初审结论：\n{{prev}}\n\n该事项风险可控，请直接输出精简可落地的执行步骤与排期建议。',
        },
        {
          id: sFinal,
          agentId: pickAgentId(agents, 3),
          label: '汇总决策结论',
          instructionTemplate:
            '原始任务：\n{{input}}\n\n上游处理输出：\n{{prev}}\n\n请整理最终交付摘要与下一步行动项。',
        },
      ];
      const edges: WorkflowEdge[] = [
        {
          id: makeEdgeId(),
          fromStepId: sTriage,
          toStepId: sRisk,
          conditionType: 'ai_condition',
          conditionValue: '上游输出认为该任务存在较高风险、安全合规问题或需要深度审查',
          label: 'AI: 高风险分支',
        },
        {
          id: makeEdgeId(),
          fromStepId: sTriage,
          toStepId: sFast,
          conditionType: 'ai_condition',
          conditionValue: '上游输出认为该任务风险较低、常规可控且可直接推进',
          label: 'AI: 快速通道',
        },
        { id: makeEdgeId(), fromStepId: sRisk, toStepId: sFinal, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: sFast, toStepId: sFinal, conditionType: 'always', conditionValue: '' },
      ];
      return {
        steps: autoLayoutWorkflow(steps, edges),
        edges,
        selectEdgeId: edges[0].id,
        zoom: 0.84,
        notice: '已加载「AI 语义风控分流」模板，点击「保存拓扑」即可运行智能分流。',
      };
    },
  },
  {
    id: 'expert-panel',
    name: '多专家并行会诊',
    category: 'parallel',
    badge: '并行 ×3',
    description: '技术、商业、合规三位专家同步并行评审，主持人汇总拍板。',
    nodeCount: 5,
    edgeCount: 6,
    preview: {
      nodes: [
        { x: 18, y: 30 },
        { x: 70, y: 10, tone: 'parallel' },
        { x: 70, y: 30, tone: 'parallel' },
        { x: 70, y: 50, tone: 'parallel' },
        { x: 122, y: 30 },
      ],
      edges: [
        { from: 0, to: 1 },
        { from: 0, to: 2 },
        { from: 0, to: 3 },
        { from: 1, to: 4 },
        { from: 2, to: 4 },
        { from: 3, to: 4 },
      ],
    },
    build: (agents) => {
      const sBrief = makeStepId();
      const sTech = makeStepId();
      const sBiz = makeStepId();
      const sSec = makeStepId();
      const sMod = makeStepId();
      const steps: WorkflowStep[] = [
        {
          id: sBrief,
          agentId: pickAgentId(agents, 0),
          label: '议题背景梳理',
          instructionTemplate:
            '请提炼以下评审议题的核心背景、目标指标与待决策事项，供各领域专家同步评估：\n\n{{input}}',
        },
        {
          id: sTech,
          agentId: pickAgentId(agents, 1),
          label: '技术可行性评估',
          instructionTemplate:
            '议题背景：\n{{prev}}\n\n请从架构复杂度、性能瓶颈、研发周期与依赖风险角度给出评审意见。',
        },
        {
          id: sBiz,
          agentId: pickAgentId(agents, 2),
          label: '商业价值分析',
          instructionTemplate:
            '议题背景：\n{{prev}}\n\n请从用户收益、ROI、市场窗口期与增长潜力角度给出评审意见。',
        },
        {
          id: sSec,
          agentId: pickAgentId(agents, 3),
          label: '安全与合规审查',
          instructionTemplate:
            '议题背景：\n{{prev}}\n\n请从数据安全、权限隔离、隐私合规与故障预案角度给出评审意见。',
        },
        {
          id: sMod,
          agentId: pickAgentId(agents, 4),
          label: '综合评审结论',
          instructionTemplate:
            '原始议题：\n{{input}}\n\n各领域专家评审汇总：\n{{prev}}\n\n请平衡三方观点，输出「通过 / 有条件通过 / 暂缓」结论及关键前提与行动项。',
        },
      ];
      const edges: WorkflowEdge[] = [
        { id: makeEdgeId(), fromStepId: sBrief, toStepId: sTech, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: sBrief, toStepId: sBiz, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: sBrief, toStepId: sSec, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: sTech, toStepId: sMod, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: sBiz, toStepId: sMod, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: sSec, toStepId: sMod, conditionType: 'always', conditionValue: '' },
      ];
      return {
        steps: autoLayoutWorkflow(steps, edges),
        edges,
        selectNodeId: sBrief,
        zoom: 0.78,
        notice: '已加载「多专家并行会诊」模板，点击「保存拓扑」即可生效。',
      };
    },
  },
  {
    id: 'critic-refine',
    name: '生成—评审—条件修订',
    category: 'conditional',
    badge: '条件分支',
    description: '先生成初稿并做质检评审，按关键词自动走「修订优化」或「直接交付」。',
    nodeCount: 4,
    edgeCount: 3,
    preview: {
      nodes: [
        { x: 16, y: 30 },
        { x: 60, y: 30 },
        { x: 118, y: 14, tone: 'cond' },
        { x: 118, y: 46, tone: 'cond' },
      ],
      edges: [
        { from: 0, to: 1 },
        { from: 1, to: 2, style: 'cond' },
        { from: 1, to: 3, style: 'cond' },
      ],
    },
    build: (agents) => {
      const sDraft = makeStepId();
      const sReview = makeStepId();
      const sRevise = makeStepId();
      const sPass = makeStepId();
      const steps: WorkflowStep[] = [
        {
          id: sDraft,
          agentId: pickAgentId(agents, 0),
          label: '初稿生成',
          instructionTemplate: '请围绕以下需求生成高质量初稿：\n\n{{input}}',
        },
        {
          id: sReview,
          agentId: pickAgentId(agents, 1),
          label: '质量评审与质检',
          instructionTemplate:
            '原始需求：\n{{input}}\n\n待检初稿：\n{{prev}}\n\n请逐项审查完整性、逻辑与表达。若存在明显不足请明确包含「需修改」及具体问题；若已达标请直接给出「质检通过」。',
        },
        {
          id: sRevise,
          agentId: pickAgentId(agents, 2),
          label: '定向修订优化',
          instructionTemplate:
            '原始需求：\n{{input}}\n\n评审意见：\n{{prev}}\n\n请依据评审指出的问题完成修订并输出完善后的终稿。',
        },
        {
          id: sPass,
          agentId: pickAgentId(agents, 3),
          label: '快速摘要交付',
          instructionTemplate:
            '原始需求：\n{{input}}\n\n评审结果：\n{{prev}}\n\n初稿已通过质检，请整理精简交付摘要与发布建议。',
        },
      ];
      const edges: WorkflowEdge[] = [
        { id: makeEdgeId(), fromStepId: sDraft, toStepId: sReview, conditionType: 'always', conditionValue: '' },
        {
          id: makeEdgeId(),
          fromStepId: sReview,
          toStepId: sRevise,
          conditionType: 'contains',
          conditionValue: '需修改,问题,不足,补充',
          label: '命中问题→修订',
        },
        {
          id: makeEdgeId(),
          fromStepId: sReview,
          toStepId: sPass,
          conditionType: 'not_contains',
          conditionValue: '需修改,问题,不足,补充',
          label: '质检通过→交付',
        },
      ];
      return {
        steps: autoLayoutWorkflow(steps, edges),
        edges,
        selectEdgeId: edges[1].id,
        zoom: 0.84,
        notice: '已加载「生成—评审—条件修订」模板，点击「保存拓扑」即可生效。',
      };
    },
  },
  {
    id: 'ai-multi-intent',
    name: '三路 AI 意图分发',
    category: 'ai_routing',
    badge: 'AI 语义路由',
    description: '识别任务意图后智能分发给研发排查、产品规划或内容创作专家。',
    nodeCount: 5,
    edgeCount: 6,
    preview: {
      nodes: [
        { x: 18, y: 30 },
        { x: 70, y: 10, tone: 'ai' },
        { x: 70, y: 30, tone: 'ai' },
        { x: 70, y: 50, tone: 'ai' },
        { x: 122, y: 30 },
      ],
      edges: [
        { from: 0, to: 1, style: 'ai' },
        { from: 0, to: 2, style: 'ai' },
        { from: 0, to: 3, style: 'ai' },
        { from: 1, to: 4 },
        { from: 2, to: 4 },
        { from: 3, to: 4 },
      ],
    },
    build: (agents) => {
      const sRouter = makeStepId();
      const sEng = makeStepId();
      const sProd = makeStepId();
      const sWrite = makeStepId();
      const sFormat = makeStepId();
      const steps: WorkflowStep[] = [
        {
          id: sRouter,
          agentId: pickAgentId(agents, 0),
          label: '意图识别与分类',
          instructionTemplate:
            '请判断以下请求的核心领域类型（研发排查/架构、产品规划/分析、或内容创作/润色），并简述核心诉求：\n\n{{input}}',
        },
        {
          id: sEng,
          agentId: pickAgentId(agents, 1),
          label: '技术研发与排查',
          instructionTemplate:
            '原始需求：\n{{input}}\n\n分类结果：\n{{prev}}\n\n请给出技术方案、关键代码/架构建议及排查步骤。',
        },
        {
          id: sProd,
          agentId: pickAgentId(agents, 2),
          label: '产品规划与分析',
          instructionTemplate:
            '原始需求：\n{{input}}\n\n分类结果：\n{{prev}}\n\n请输出用户价值、需求范围、里程碑及验收指标。',
        },
        {
          id: sWrite,
          agentId: pickAgentId(agents, 3),
          label: '内容创作与润色',
          instructionTemplate:
            '原始需求：\n{{input}}\n\n分类结果：\n{{prev}}\n\n请输出结构清晰、语调贴合受众的高质量文案。',
        },
        {
          id: sFormat,
          agentId: pickAgentId(agents, 4),
          label: '统一交付汇总',
          instructionTemplate:
            '原始需求：\n{{input}}\n\n专业节点输出：\n{{prev}}\n\n请统一排版、提炼 3 条关键结论并给出下一步行动建议。',
        },
      ];
      const edges: WorkflowEdge[] = [
        {
          id: makeEdgeId(),
          fromStepId: sRouter,
          toStepId: sEng,
          conditionType: 'ai_condition',
          conditionValue: '上游认为请求主要涉及代码开发、架构设计、Bug排查或系统运维等技术研发事务',
          label: 'AI: 研发技术',
        },
        {
          id: makeEdgeId(),
          fromStepId: sRouter,
          toStepId: sProd,
          conditionType: 'ai_condition',
          conditionValue: '上游认为请求主要涉及产品需求、商业分析、竞品调研或项目规划事务',
          label: 'AI: 产品分析',
        },
        {
          id: makeEdgeId(),
          fromStepId: sRouter,
          toStepId: sWrite,
          conditionType: 'ai_condition',
          conditionValue: '上游认为请求主要涉及文案撰写、营销传播、报告润色或内容编辑事务',
          label: 'AI: 内容创作',
        },
        { id: makeEdgeId(), fromStepId: sEng, toStepId: sFormat, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: sProd, toStepId: sFormat, conditionType: 'always', conditionValue: '' },
        { id: makeEdgeId(), fromStepId: sWrite, toStepId: sFormat, conditionType: 'always', conditionValue: '' },
      ];
      return {
        steps: autoLayoutWorkflow(steps, edges),
        edges,
        selectEdgeId: edges[0].id,
        zoom: 0.78,
        notice: '已加载「三路 AI 意图分发」模板，点击「保存拓扑」即可生效。',
      };
    },
  },
];
