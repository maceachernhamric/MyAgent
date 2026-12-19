import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Bot,
  CornerDownLeft,
  FlaskConical,
  GitBranch,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Settings2,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AgentConfig,
  CustomTool,
  EvalSuite,
  KnowledgeDoc,
  NavSection,
  WorkflowConfig,
} from '../types/agent';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  isDark: boolean;
  agents: AgentConfig[];
  workflows: WorkflowConfig[];
  knowledgeDocs: KnowledgeDoc[];
  evalSuites: EvalSuite[];
  customTools: CustomTool[];
  onNavigate: (section: NavSection) => void;
  onNewAgent: () => void;
  onToggleTheme: () => void;
  onChatWithAgent: (agent: AgentConfig) => void;
  onEditAgent: (agent: AgentConfig) => void;
  onOpenSettings?: () => void;
}

type CommandGroup = '快捷操作' | '页面导航' | 'Agent' | '协作工作流' | '评测集' | '知识库' | '自定义工具';

interface CommandItem {
  id: string;
  group: CommandGroup;
  title: string;
  subtitle?: string;
  keywords: string;
  icon: typeof Bot;
  action: () => void;
}

const NAV_ENTRIES: Array<{ id: NavSection; title: string; subtitle: string; icon: typeof Bot }> = [
  { id: 'agents', title: '我的 Agent', subtitle: '管理、克隆、置顶与导入导出 Agent', icon: Bot },
  { id: 'workflows', title: '协作工作流', subtitle: '可视化多 Agent DAG 编排画布', icon: GitBranch },
  { id: 'playground', title: '对话调试', subtitle: '多轮流式对话、多模态与语音调试', icon: MessageSquare },
  { id: 'evals', title: '评测集', subtitle: '批量回归评测与 AI 语义自动打分', icon: FlaskConical },
  { id: 'knowledge', title: '知识库', subtitle: '上传并检索私域文档片段', icon: BookOpen },
  { id: 'tools', title: '工具中心', subtitle: '内置工具与自定义 Webhook', icon: Wrench },
  { id: 'runs', title: '运行记录', subtitle: '可观测性图表与 CSV 报表导出', icon: Activity },
];

export function CommandPalette({
  open,
  onClose,
  isDark,
  agents,
  workflows,
  knowledgeDocs,
  evalSuites,
  customTools,
  onNavigate,
  onNewAgent,
  onToggleTheme,
  onChatWithAgent,
  onEditAgent,
  onOpenSettings,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  const allItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      {
        id: 'action-new-agent',
        group: '快捷操作',
        title: '新建 Agent',
        subtitle: '打开编辑器创建一个新的自定义 Agent',
        keywords: 'new create agent 新建 创建 助手',
        icon: Plus,
        action: () => {
          onClose();
          onNewAgent();
        },
      },
      {
        id: 'action-toggle-theme',
        group: '快捷操作',
        title: isDark ? '切换为浅色模式' : '切换为深色模式',
        subtitle: isDark ? '恢复清爽明亮工作台' : '开启低眩光深色主题',
        keywords: 'theme dark light 主题 深色 浅色 暗黑',
        icon: isDark ? Sun : Moon,
        action: () => {
          onToggleTheme();
          onClose();
        },
      },
      ...(onOpenSettings
        ? [
            {
              id: 'action-open-settings',
              group: '快捷操作' as const,
              title: '打开工作区设置与备份',
              subtitle: '默认参数、计费预算告警与全量 JSON 备份恢复',
              keywords: 'settings backup restore budget 设置 备份 恢复 预算 汇率 单价',
              icon: Settings2,
              action: () => {
                onClose();
                onOpenSettings();
              },
            },
          ]
        : []),
    ];

    for (const nav of NAV_ENTRIES) {
      items.push({
        id: `nav-${nav.id}`,
        group: '页面导航',
        title: nav.title,
        subtitle: nav.subtitle,
        keywords: `${nav.id} ${nav.title} ${nav.subtitle} 跳转 页面`,
        icon: nav.icon,
        action: () => {
          onNavigate(nav.id);
          onClose();
        },
      });
    }

    for (const agent of agents) {
      items.push({
        id: `agent-chat-${agent.id}`,
        group: 'Agent',
        title: agent.name,
        subtitle: `对话调试 · ${agent.model}`,
        keywords: `${agent.name} ${agent.description} ${agent.model} agent 对话`,
        icon: MessageSquare,
        action: () => {
          onChatWithAgent(agent);
          onClose();
        },
      });
      items.push({
        id: `agent-edit-${agent.id}`,
        group: 'Agent',
        title: `编辑「${agent.name}」`,
        subtitle: '修改提示词、工具与知识库绑定',
        keywords: `${agent.name} edit config 编辑 配置 提示词`,
        icon: Settings2,
        action: () => {
          onClose();
          onEditAgent(agent);
        },
      });
    }

    for (const wf of workflows) {
      items.push({
        id: `wf-${wf.id}`,
        group: '协作工作流',
        title: wf.name,
        subtitle: wf.description || `${wf.steps.length} 个执行节点`,
        keywords: `${wf.name} ${wf.description} workflow 工作流`,
        icon: GitBranch,
        action: () => {
          onNavigate('workflows');
          onClose();
        },
      });
    }

    for (const suite of evalSuites) {
      items.push({
        id: `eval-${suite.id}`,
        group: '评测集',
        title: suite.name,
        subtitle: `${suite.cases.length} 条测试用例`,
        keywords: `${suite.name} ${suite.description} eval 评测 回归`,
        icon: FlaskConical,
        action: () => {
          onNavigate('evals');
          onClose();
        },
      });
    }

    for (const doc of knowledgeDocs) {
      items.push({
        id: `kb-${doc.id}`,
        group: '知识库',
        title: doc.title,
        subtitle: doc.category || `${doc.charCount} 字`,
        keywords: `${doc.title} ${doc.category} knowledge 知识库 文档`,
        icon: BookOpen,
        action: () => {
          onNavigate('knowledge');
          onClose();
        },
      });
    }

    for (const tool of customTools) {
      items.push({
        id: `tool-${tool.id}`,
        group: '自定义工具',
        title: tool.name,
        subtitle: tool.description || tool.url,
        keywords: `${tool.name} ${tool.description} ${tool.url} tool webhook 工具`,
        icon: Wrench,
        action: () => {
          onNavigate('tools');
          onClose();
        },
      });
    }

    return items;
  }, [
    isDark,
    agents,
    workflows,
    evalSuites,
    knowledgeDocs,
    customTools,
    onClose,
    onNewAgent,
    onToggleTheme,
    onNavigate,
    onChatWithAgent,
    onEditAgent,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show concise defaults when empty: actions, nav, and top workspace items
      return allItems.filter((item) => !item.id.startsWith('agent-edit-')).slice(0, 18);
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    return allItems
      .filter((item) => {
        const hay = `${item.title} ${item.subtitle || ''} ${item.group} ${item.keywords}`.toLowerCase();
        return tokens.every((tok) => hay.includes(tok));
      })
      .slice(0, 24);
  }, [allItems, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector(`[data-cmd-index="${activeIndex}"]`);
    if (activeEl instanceof HTMLElement) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, open]);

  if (!open) return null;

  const grouped: Array<{ group: CommandGroup; items: Array<{ item: CommandItem; flatIdx: number }> }> = [];
  const groupMap = new Map<CommandGroup, Array<{ item: CommandItem; flatIdx: number }>>();
  filtered.forEach((item, flatIdx) => {
    let arr = groupMap.get(item.group);
    if (!arr) {
      arr = [];
      groupMap.set(item.group, arr);
      grouped.push({ group: item.group, items: arr });
    }
    arr.push({ item, flatIdx });
  });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = filtered[activeIndex];
      if (chosen) chosen.action();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4"
      role="dialog"
      aria-modal="true"
      aria-label="全局快速搜索"
    >
      <div
        className="fixed inset-0 bg-slate-900/40 dark:bg-black/65 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[70vh]">
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="搜索页面、Agent、工作流、评测集、知识库或快捷操作..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清空搜索"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-1.5 py-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded hover:text-slate-800 dark:hover:text-slate-200"
          >
            ESC
          </button>
        </div>

        <div ref={listRef} className="flex-1 overflow-y-auto py-2 px-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              未找到与「{query}」匹配的内容
            </div>
          ) : (
            <div className="space-y-3">
              {grouped.map(({ group, items }) => (
                <div key={group}>
                  <div className="px-2.5 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    {group}
                  </div>
                  <div className="space-y-0.5">
                    {items.map(({ item, flatIdx }) => {
                      const Icon = item.icon;
                      const isActive = flatIdx === activeIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-cmd-index={flatIdx}
                          onMouseEnter={() => setActiveIndex(flatIdx)}
                          onClick={item.action}
                          className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left transition-colors ${
                            isActive
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-200'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <div
                            className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 border ${
                              isActive
                                ? 'bg-blue-100 dark:bg-blue-900/60 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                                : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium truncate">{item.title}</div>
                            {item.subtitle && (
                              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                {item.subtitle}
                              </div>
                            )}
                          </div>
                          {isActive && (
                            <CornerDownLeft className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span>↑↓ 选择</span>
            <span>Enter 跳转</span>
            <span>Esc 关闭</span>
          </div>
          <span className="font-mono">⌘K / Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
