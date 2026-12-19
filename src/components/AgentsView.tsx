import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  FileJson,
  LayoutGrid,
  List,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { AgentCategory, AgentConfig, RunLog } from '../types/agent';
import { CATEGORY_LABELS, TOOL_NAME_MAP } from '../lib/toolsCatalog';
import {
  estimateRunTokens,
  formatCost,
  formatTokenCount,
} from '../lib/tokenCost';
import { loadWorkspaceSettings, subscribeWorkspaceSettings } from '../lib/workspaceSettings';
import { AgentAvatar } from './AgentAvatar';

interface AgentsViewProps {
  agents: AgentConfig[];
  runs?: RunLog[];
  loading: boolean;
  importing: boolean;
  onCreateNew: () => void;
  onEdit: (agent: AgentConfig) => void;
  onDuplicate: (agent: AgentConfig) => void;
  onTogglePin: (agent: AgentConfig) => void;
  onDelete: (agentId: string) => void;
  onChat: (agent: AgentConfig) => void;
  onImportTemplates: () => void;
  onExportAgents: () => void;
  onImportAgents: (rawJson: string) => Promise<void>;
}

const FILTER_TABS: Array<{ value: 'all' | AgentCategory; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'research', label: '调研分析' },
  { value: 'engineering', label: '工程研发' },
  { value: 'product', label: '产品规划' },
  { value: 'writing', label: '内容写作' },
  { value: 'data', label: '数据洞察' },
  { value: 'custom', label: '自定义' },
];

export function AgentsView({
  agents,
  runs = [],
  loading,
  importing,
  onCreateNew,
  onEdit,
  onDuplicate,
  onTogglePin,
  onDelete,
  onChat,
  onImportTemplates,
  onExportAgents,
  onImportAgents,
}: AgentsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | AgentCategory>('all');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [density, setDensity] = useState<'comfortable' | 'compact'>(() => {
    try {
      return window.localStorage.getItem('lingshu-agents-density') === 'compact'
        ? 'compact'
        : 'comfortable';
    } catch {
      return 'comfortable';
    }
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const toggleDensity = (next: 'comfortable' | 'compact') => {
    setDensity(next);
    try {
      window.localStorage.setItem('lingshu-agents-density', next);
    } catch {
      // ignore storage issues
    }
  };

  const [wsSettings, setWsSettings] = useState(() => loadWorkspaceSettings());
  useEffect(() => {
    return subscribeWorkspaceSettings((next) => setWsSettings(next));
  }, []);
  const pricing = wsSettings.pricing;
  const costCurrency = wsSettings.currency;

  const agentUsageMap = useMemo(() => {
    const map = new Map<string, { count: number; tokens: number; costUsd: number }>();
    for (const run of runs) {
      if (!run.agentId) continue;
      const est = estimateRunTokens(run, pricing);
      const prev = map.get(run.agentId) || { count: 0, tokens: 0, costUsd: 0 };
      prev.count += 1;
      prev.tokens += est.totalTokens;
      prev.costUsd += est.costUsd;
      map.set(run.agentId, prev);
    }
    return map;
  }, [runs, pricing]);

  const handleJsonFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    await onImportAgents(text);
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return agents.filter((agent) => {
      if (categoryFilter !== 'all' && agent.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        agent.name.toLowerCase().includes(q) ||
        agent.description.toLowerCase().includes(q) ||
        agent.systemInstruction.toLowerCase().includes(q)
      );
    });
  }, [agents, searchQuery, categoryFilter]);

  return (
    <div className="p-6 lg:p-8 max-w-7xl mx-auto w-full">
      {/* Toolbar: Search + Category Filter Tabs + Quick Template Import */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto max-w-full">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setCategoryFilter(tab.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                categoryFilter === tab.value
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:w-56 sm:flex-none">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索 Agent 名称或指令..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleJsonFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>导入 JSON</span>
          </button>
          {agents.length > 0 && (
            <>
              <button
                type="button"
                onClick={onExportAgents}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <FileJson className="w-3.5 h-3.5" />
                <span>导出 JSON</span>
              </button>
              <button
                type="button"
                onClick={onImportTemplates}
                disabled={importing}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{importing ? '导入中...' : '导入模板'}</span>
              </button>
              <div
                className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
                role="group"
                aria-label="视图密度切换"
              >
                <button
                  type="button"
                  title="舒适卡片视图"
                  aria-label="舒适卡片视图"
                  onClick={() => toggleDensity('comfortable')}
                  className={`p-1.5 rounded-md transition-colors ${
                    density === 'comfortable'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="紧凑列表视图"
                  aria-label="紧凑列表视图"
                  onClick={() => toggleDensity('compact')}
                  className={`p-1.5 rounded-md transition-colors ${
                    density === 'compact'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Loading Skeleton */}
      {loading ? (
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 h-52 animate-pulse flex flex-col justify-between"
            >
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-lg bg-slate-200 dark:bg-slate-800" />
                <div className="space-y-2 flex-1">
                  <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-1/2" />
                  <div className="h-3 bg-slate-100 dark:bg-slate-800 rounded w-2/3" />
                </div>
              </div>
              <div className="space-y-2">
                <div className="h-3 bg-slate-100 dark:bg-slate-800 rounded w-full" />
                <div className="h-3 bg-slate-100 dark:bg-slate-800 rounded w-4/5" />
              </div>
              <div className="h-8 bg-slate-100 dark:bg-slate-800 rounded w-full" />
            </div>
          ))}
        </div>
      ) : agents.length === 0 ? (
        /* Empty State */
        <div className="mt-10 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center max-w-2xl mx-auto">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            还没有创建任何 Agent
          </h3>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            你可以从零配置一个专属智能体，也可以一键导入 3 个预置模板（行业研究分析师、代码架构审查员、产品需求规划师）快速体验完整工具调用流程。
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onImportTemplates}
              disabled={importing}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>{importing ? '正在导入模板...' : '一键导入 3 个示例模板'}</span>
            </button>
            <button
              type="button"
              onClick={onCreateNew}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>从空白新建 Agent</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              <span>导入 JSON 配置</span>
            </button>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="mt-10 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            没有找到匹配的 Agent，请调整搜索词或分类筛选。
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setCategoryFilter('all');
            }}
            className="mt-3 text-sm font-medium text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
          >
            重置筛选条件
          </button>
        </div>
      ) : density === 'compact' ? (
        <div className="mt-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 font-medium">
                  <th className="text-left px-3.5 py-2 whitespace-nowrap">Agent</th>
                  <th className="text-left px-3 py-2 whitespace-nowrap">分类</th>
                  <th className="text-left px-3 py-2 whitespace-nowrap">模型</th>
                  <th className="text-right px-3 py-2 whitespace-nowrap">工具 / 文档</th>
                  <th className="text-right px-3 py-2 whitespace-nowrap hidden lg:table-cell">调用 / 预估费用</th>
                  <th className="text-right px-3.5 py-2 whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((agent) => {
                  const usage = agentUsageMap.get(agent.id);
                  return (
                    <tr
                      key={agent.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="px-3.5 py-2 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <AgentAvatar name={agent.name} avatarKey={agent.avatarKey} size="sm" />
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {agent.name}
                          </span>
                          {agent.pinned && (
                            <Pin className="w-3 h-3 text-amber-500 shrink-0" />
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {CATEGORY_LABELS[agent.category] || '自定义'}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {agent.model === 'gemini-helium' ? 'Helium' : 'Flash Lite'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {agent.enabledTools.length} / {agent.knowledgeIds.length}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap hidden lg:table-cell">
                        {usage ? (
                          <>
                            {usage.count} 次 · ~{formatTokenCount(usage.tokens)} ·{' '}
                            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                              {formatCost(usage.costUsd, costCurrency, pricing.usdToCny)}
                            </span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3.5 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onChat(agent)}
                            className="px-2 py-1 text-[11px] font-medium text-white bg-blue-700 rounded hover:bg-blue-800 transition-colors"
                          >
                            对话
                          </button>
                          <button
                            type="button"
                            onClick={() => onTogglePin(agent)}
                            title={agent.pinned ? '取消置顶' : '置顶'}
                            className="p-1 text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {agent.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => onEdit(agent)}
                            title="编辑"
                            className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDuplicate(agent)}
                            title="克隆"
                            className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDelete(agent.id)}
                            title="删除"
                            className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-950/50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filtered.map((agent) => (
            <article
              key={agent.id}
              className={`bg-white dark:bg-slate-900 border rounded-xl p-5 flex flex-col transition-colors ${
                agent.pinned
                  ? 'border-amber-300/80 dark:border-amber-700/70 hover:border-amber-400 dark:hover:border-amber-600'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-start gap-3.5">
                <AgentAvatar name={agent.name} avatarKey={agent.avatarKey} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {agent.pinned && (
                      <Pin
                        className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                        aria-label="已置顶"
                      />
                    )}
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {agent.name}
                    </h3>
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
                    {CATEGORY_LABELS[agent.category] || '自定义'}
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span className="font-mono">
                      {agent.model === 'gemini-helium' ? 'Helium' : 'Flash Lite'}
                    </span>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span className="tabular-nums">{agent.enabledTools.length} 工具</span>
                    {agent.knowledgeIds.length > 0 && (
                      <>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className="tabular-nums">{agent.knowledgeIds.length} 文档</span>
                      </>
                    )}
                  </p>
                </div>
              </div>

              <p className="mt-3.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2 flex-1">
                {agent.description || '未填写简介，点击编辑查看系统指令。'}
              </p>

              {agent.enabledTools.length > 0 && (
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400 truncate">
                  {agent.enabledTools.map((id) => TOOL_NAME_MAP[id] || id).join(' · ')}
                </p>
              )}

              {(() => {
                const usage = agentUsageMap.get(agent.id);
                if (!usage) return null;
                return (
                  <p className="mt-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {usage.count} 次调用 · ~{formatTokenCount(usage.tokens)} Token · 预估{' '}
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                      {formatCost(usage.costUsd, costCurrency, pricing.usdToCny)}
                    </span>
                  </p>
                );
              })()}

              <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onChat(agent)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>开始对话</span>
                </button>

                <div className="flex items-center gap-1">
                  {pendingDeleteId === agent.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onDelete(agent.id);
                          setPendingDeleteId(null);
                        }}
                        className="px-2.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 rounded-md hover:bg-red-100 dark:hover:bg-red-900/60 transition-colors whitespace-nowrap shrink-0"
                      >
                        确认删除
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteId(null)}
                        className="px-2 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap shrink-0"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onTogglePin(agent)}
                        title={agent.pinned ? '取消置顶' : '置顶 Agent'}
                        aria-label={agent.pinned ? `取消置顶 ${agent.name}` : `置顶 ${agent.name}`}
                        className={`p-1.5 rounded-md transition-colors ${
                          agent.pinned
                            ? 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                            : 'text-slate-500 dark:text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {agent.pinned ? (
                          <PinOff className="w-4 h-4" />
                        ) : (
                          <Pin className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onEdit(agent)}
                        title="编辑 Agent"
                        aria-label={`编辑 ${agent.name}`}
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDuplicate(agent)}
                        title="克隆 Agent"
                        aria-label={`克隆 ${agent.name}`}
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDeleteId(agent.id)}
                        title="删除 Agent"
                        aria-label={`删除 ${agent.name}`}
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
