import { useMemo, useState } from 'react';
import { Pencil, Play, Plus, Search, Terminal, Trash2, Webhook, X } from 'lucide-react';
import { TOOLS_CATALOG, LIMITS, ToolCatalogItem } from '../lib/toolsCatalog';
import { parseCurlCommand } from '../lib/curlParser';
import {
  CustomTool,
  CustomToolDraftInput,
  CustomToolHeader,
  CustomToolParam,
} from '../types/agent';

interface ToolsViewProps {
  customTools: CustomTool[];
  loading: boolean;
  onCreateCustomTool: (input: CustomToolDraftInput) => Promise<CustomTool>;
  onUpdateCustomTool: (toolId: string, input: CustomToolDraftInput) => Promise<void>;
  onDeleteCustomTool: (toolId: string) => Promise<void>;
}

const EMPTY_DRAFT: CustomToolDraftInput = {
  name: '',
  slug: '',
  description: '',
  method: 'POST',
  url: '',
  headers: [],
  parameters: [
    { name: 'query', type: 'string', description: '检索或业务参数', required: true },
  ],
};

type SelectedTarget =
  | { kind: 'builtin'; id: string }
  | { kind: 'custom'; id: string };

export function ToolsView({
  customTools,
  loading,
  onCreateCustomTool,
  onUpdateCustomTool,
  onDeleteCustomTool,
}: ToolsViewProps) {
  const testableBuiltins = TOOLS_CATALOG.filter((t) => t.testable);
  const [selected, setSelected] = useState<SelectedTarget>({
    kind: 'builtin',
    id: testableBuiltins[0]?.id || '',
  });
  const [argsState, setArgsState] = useState<Record<string, string>>(
    testableBuiltins[0]?.defaultArgs || {}
  );
  const [running, setRunning] = useState(false);
  const [resultText, setResultText] = useState('');
  const [resultLatency, setResultLatency] = useState<number | null>(null);
  const [testError, setTestError] = useState('');

  // Custom Webhook Editor Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingTool, setEditingTool] = useState<CustomTool | null>(null);
  const [draft, setDraft] = useState<CustomToolDraftInput>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [curlOpen, setCurlOpen] = useState(false);
  const [curlInput, setCurlInput] = useState('');
  const [curlNotice, setCurlNotice] = useState('');
  const [curlError, setCurlError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [toolTypeFilter, setToolTypeFilter] = useState<'all' | 'builtin' | 'custom'>('all');

  const filteredCustomTools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customTools;
    return customTools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.url.toLowerCase().includes(q) ||
        t.method.toLowerCase().includes(q)
    );
  }, [customTools, searchQuery]);

  const filteredBuiltinTools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return TOOLS_CATALOG;
    return TOOLS_CATALOG.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.kind.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const selectedBuiltin: ToolCatalogItem | undefined =
    selected.kind === 'builtin'
      ? TOOLS_CATALOG.find((t) => t.id === selected.id)
      : undefined;
  const selectedCustom: CustomTool | undefined =
    selected.kind === 'custom'
      ? customTools.find((t) => t.id === selected.id)
      : undefined;

  const selectBuiltin = (tool: ToolCatalogItem) => {
    setSelected({ kind: 'builtin', id: tool.id });
    setArgsState({ ...(tool.defaultArgs || {}) });
    setResultText('');
    setResultLatency(null);
    setTestError('');
  };

  const selectCustom = (tool: CustomTool) => {
    setSelected({ kind: 'custom', id: tool.id });
    const defaults: Record<string, string> = {};
    for (const p of tool.parameters) {
      defaults[p.name] = p.type === 'number' ? '0' : p.type === 'boolean' ? 'false' : '';
    }
    setArgsState(defaults);
    setResultText('');
    setResultLatency(null);
    setTestError('');
  };

  const openCreateDrawer = () => {
    setEditingTool(null);
    setDraft({
      ...EMPTY_DRAFT,
      headers: [],
      parameters: [{ name: 'query', type: 'string', description: '业务查询参数', required: true }],
    });
    setEditorError('');
    setDrawerOpen(true);
  };

  const openEditDrawer = (tool: CustomTool) => {
    setEditingTool(tool);
    setDraft({
      name: tool.name,
      slug: tool.slug,
      description: tool.description,
      method: tool.method,
      url: tool.url,
      headers: tool.headers.map((h) => ({ ...h })),
      parameters: tool.parameters.map((p) => ({ ...p })),
    });
    setEditorError('');
    setDrawerOpen(true);
  };

  const handleSaveTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) {
      setEditorError('请填写工具名称。');
      return;
    }
    if (!/^https?:\/\/.+/i.test(draft.url.trim())) {
      setEditorError('请输入有效的 http:// 或 https:// 接口地址。');
      return;
    }
    const cleanParams = draft.parameters
      .map((p) => ({
        ...p,
        name: p.name.trim().replace(/[^a-zA-Z0-9_]/g, ''),
        description: p.description.trim(),
      }))
      .filter((p) => p.name.length > 0);
    const cleanHeaders = draft.headers
      .map((h) => ({ key: h.key.trim(), value: h.value.trim() }))
      .filter((h) => h.key.length > 0);

    setSaving(true);
    setEditorError('');
    try {
      const payload: CustomToolDraftInput = {
        name: draft.name.trim(),
        slug: draft.slug.trim(),
        description: draft.description.trim(),
        method: draft.method,
        url: draft.url.trim(),
        headers: cleanHeaders,
        parameters: cleanParams,
      };
      if (editingTool) {
        await onUpdateCustomTool(editingTool.id, payload);
      } else {
        const created = await onCreateCustomTool(payload);
        selectCustom(created);
      }
      setDrawerOpen(false);
      setEditingTool(null);
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : '保存工具失败');
    } finally {
      setSaving(false);
    }
  };

  const handleRunTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setTestError('');
    setResultText('');
    setResultLatency(null);
    try {
      if (selected.kind === 'builtin' && selectedBuiltin?.testable) {
        const resp = await fetch('/api/tools/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            toolName: selectedBuiltin.id,
            args: argsState,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || '工具调用失败');
        setResultText(JSON.stringify(data.output, null, 2));
        setResultLatency(typeof data.latencyMs === 'number' ? data.latencyMs : null);
      } else if (selected.kind === 'custom' && selectedCustom) {
        const resp = await fetch('/api/tools/webhook/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tool: selectedCustom,
            args: argsState,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Webhook 调用失败');
        setResultText(JSON.stringify(data.output, null, 2));
        setResultLatency(typeof data.latencyMs === 'number' ? data.latencyMs : null);
      }
    } catch (err) {
      setTestError(err instanceof Error ? err.message : '请求失败，请稍后重试');
    } finally {
      setRunning(false);
    }
  };

  const updateHeaderRow = (idx: number, patch: Partial<CustomToolHeader>) => {
    setDraft((prev) => ({
      ...prev,
      headers: prev.headers.map((h, i) => (i === idx ? { ...h, ...patch } : h)),
    }));
  };

  const updateParamRow = (idx: number, patch: Partial<CustomToolParam>) => {
    setDraft((prev) => ({
      ...prev,
      parameters: prev.parameters.map((p, i) => (i === idx ? { ...p, ...patch } : p)),
    }));
  };

  return (
    <div className="p-6 lg:p-8 max-w-7xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      {/* Left Tool Registry */}
      <div className="lg:col-span-7 space-y-6">
        {/* Search & Filter Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索内置工具或自定义接口（名称、标识、描述、URL）..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
          <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0 self-start sm:self-auto">
            {[
              { id: 'all' as const, label: `全部 ${filteredBuiltinTools.length + filteredCustomTools.length}` },
              { id: 'custom' as const, label: `自定义 ${filteredCustomTools.length}` },
              { id: 'builtin' as const, label: `内置 ${filteredBuiltinTools.length}` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setToolTypeFilter(tab.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                  toolTypeFilter === tab.id
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Custom Webhook Tools Section */}
        {toolTypeFilter !== 'builtin' && (
        <section className="space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                自定义 HTTP / Webhook 工具
              </h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                接入外部 REST API 或自动化 Webhook，配置参数 Schema 后即可在 Agent 中按需调用。
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateDrawer}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新建 Webhook 工具</span>
            </button>
          </div>

          {loading ? (
            <div className="h-24 bg-slate-100 dark:bg-slate-800 rounded-xl animate-pulse" />
          ) : customTools.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-6 text-center space-y-2">
              <Webhook className="w-5 h-5 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                暂未接入自定义 Webhook 工具
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-md mx-auto">
                可绑定公开 API（如查询天气、CRM 查单、飞书/Slack 通知），系统会自动限制仅访问公开网络地址并设定 10 秒超时保护。
              </p>
            </div>
          ) : filteredCustomTools.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-center text-xs text-slate-500 dark:text-slate-400">
              没有找到匹配的自定义接口，请尝试更换搜索词。
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 overflow-hidden">
              {filteredCustomTools.map((tool) => {
                const active = selected.kind === 'custom' && selected.id === tool.id;
                return (
                  <div
                    key={tool.id}
                    className={`p-5 transition-colors ${
                      active
                        ? 'bg-blue-50/40 dark:bg-blue-950/35'
                        : 'bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {tool.name}
                          </h4>
                          <span className="text-xs font-mono font-semibold text-blue-700 dark:text-blue-400">
                            {tool.method}
                          </span>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {tool.slug}
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                          {tool.description || '无描述'}
                        </p>
                        <p className="mt-1.5 text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                          {tool.url}
                        </p>
                        <p className="mt-1 text-xs font-mono text-slate-400 dark:text-slate-500">
                          参数：
                          {tool.parameters.length > 0
                            ? tool.parameters
                                .map((p) => `${p.name}${p.required ? '*' : ''}:${p.type}`)
                                .join(', ')
                            : '无固定参数'}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => selectCustom(tool)}
                          className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                          }`}
                        >
                          {active ? '调试中' : '测试'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditDrawer(tool)}
                          aria-label="编辑工具"
                          className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteId === tool.id ? (
                          <button
                            type="button"
                            onClick={async () => {
                              setConfirmDeleteId(null);
                              await onDeleteCustomTool(tool.id);
                              if (selected.kind === 'custom' && selected.id === tool.id) {
                                selectBuiltin(testableBuiltins[0]);
                              }
                            }}
                            className="px-2 py-1 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 rounded-md"
                          >
                            确认
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(tool.id)}
                            aria-label="删除工具"
                            className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
        )}

        {/* Built-in Tools Registry */}
        {toolTypeFilter !== 'custom' && (
        <section className="space-y-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              内置工具目录
            </h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              由平台原生提供的检索与确定性计算工具，服务端函数可直接在右侧进行单步验证。
            </p>
          </div>

          {filteredBuiltinTools.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-center text-xs text-slate-500 dark:text-slate-400">
              没有找到匹配的内置工具，请尝试更换搜索词。
            </div>
          ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 overflow-hidden">
            {filteredBuiltinTools.map((tool) => {
              const active = selected.kind === 'builtin' && selected.id === tool.id;
              return (
                <div
                  key={tool.id}
                  className={`p-5 transition-colors ${
                    active && tool.testable
                      ? 'bg-blue-50/40 dark:bg-blue-950/35'
                      : 'bg-white dark:bg-slate-900'
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {tool.name}
                        </h4>
                        <span className="text-xs text-slate-400">·</span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">{tool.kind}</span>
                        <span className="text-xs text-slate-400">·</span>
                        <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {tool.id}
                        </span>
                      </div>
                      <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                        {tool.description}
                      </p>
                      <p className="mt-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                        入参格式：{tool.schemaSummary}
                      </p>
                    </div>

                    {tool.testable && (
                      <button
                        type="button"
                        onClick={() => selectBuiltin(tool)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                        }`}
                      >
                        {active ? '调试中' : '测试'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          )}
        </section>
        )}
      </div>

      {/* Interactive Test Runner */}
      <div className="lg:col-span-5 lg:sticky lg:top-24">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                工具调试台
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {selectedCustom
                  ? `${selectedCustom.name} (${selectedCustom.method} · ${selectedCustom.slug})`
                  : selectedBuiltin
                    ? `${selectedBuiltin.name} (${selectedBuiltin.id})`
                    : '请选择可测试工具'}
              </p>
            </div>
            {resultLatency !== null && (
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                耗时 {resultLatency} ms
              </span>
            )}
          </div>

          {selectedCustom ? (
            <form onSubmit={handleRunTest} className="p-5 space-y-4">
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 break-all">
                {selectedCustom.method} {selectedCustom.url}
              </div>
              {selectedCustom.parameters.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  该工具未定义参数，点击运行将直接发送空请求体 / 查询参数。
                </p>
              ) : (
                selectedCustom.parameters.map((p) => (
                  <div key={p.name}>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {p.name}
                      {p.required && <span className="text-red-600 ml-0.5">*</span>}
                      <span className="ml-1.5 font-mono font-normal text-slate-400">
                        ({p.type})
                      </span>
                    </label>
                    {p.type === 'boolean' ? (
                      <select
                        value={argsState[p.name] ?? 'false'}
                        onChange={(e) =>
                          setArgsState((prev) => ({ ...prev, [p.name]: e.target.value }))
                        }
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      >
                        <option value="false">false</option>
                        <option value="true">true</option>
                      </select>
                    ) : (
                      <input
                        type={p.type === 'number' ? 'number' : 'text'}
                        value={argsState[p.name] ?? ''}
                        onChange={(e) =>
                          setArgsState((prev) => ({ ...prev, [p.name]: e.target.value }))
                        }
                        placeholder={p.description || `输入 ${p.name}`}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-800 focus:bg-white dark:focus:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    )}
                  </div>
                ))
              )}

              <button
                type="submit"
                disabled={running}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
              >
                <Play className="w-4 h-4" />
                <span>{running ? '请求中...' : '发送测试请求'}</span>
              </button>

              {testError && (
                <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
                  {testError}
                </p>
              )}

              {resultText && (
                <div>
                  <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    返回结果
                  </span>
                  <pre className="p-3.5 text-xs font-mono leading-relaxed bg-slate-900 dark:bg-slate-950 border border-transparent dark:border-slate-800 text-slate-100 rounded-lg overflow-x-auto max-h-80">
                    {resultText}
                  </pre>
                </div>
              )}
            </form>
          ) : selectedBuiltin && selectedBuiltin.testable ? (
            <form onSubmit={handleRunTest} className="p-5 space-y-4">
              {selectedBuiltin.fields?.map((field) => (
                <div key={field.key}>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {field.label}
                  </label>
                  {field.multiline ? (
                    <textarea
                      rows={5}
                      value={argsState[field.key] ?? ''}
                      onChange={(e) =>
                        setArgsState((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      placeholder={field.placeholder}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-800 focus:bg-white dark:focus:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
                    />
                  ) : (
                    <input
                      type="text"
                      value={argsState[field.key] ?? ''}
                      onChange={(e) =>
                        setArgsState((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      placeholder={field.placeholder}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-800 focus:bg-white dark:focus:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  )}
                </div>
              ))}

              <button
                type="submit"
                disabled={running}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
              >
                <Play className="w-4 h-4" />
                <span>{running ? '执行中...' : '运行测试'}</span>
              </button>

              {testError && (
                <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
                  {testError}
                </p>
              )}

              {resultText && (
                <div>
                  <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    返回结果
                  </span>
                  <pre className="p-3.5 text-xs font-mono leading-relaxed bg-slate-900 dark:bg-slate-950 border border-transparent dark:border-slate-800 text-slate-100 rounded-lg overflow-x-auto max-h-80">
                    {resultText}
                  </pre>
                </div>
              )}
            </form>
          ) : (
            <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
              从左侧选择一个内置函数或自定义 Webhook 工具进行实时测试。
            </div>
          )}
        </div>
      </div>

      {/* Custom Webhook Tool Editor Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/30 dark:bg-black/60 backdrop-blur-[1px]"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-full max-w-2xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col z-10 shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {editingTool ? '编辑 Webhook 工具' : '新建 Webhook 工具'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  仅支持公开可访问的 HTTP/HTTPS 地址；请勿在此填写高权限主密钥。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="关闭"
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveTool}
              className="flex-1 overflow-y-auto px-6 py-6 space-y-5"
            >
              {/* Quick cURL Import */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    setCurlOpen((v) => !v);
                    setCurlError('');
                    setCurlNotice('');
                  }}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>粘贴 cURL 一键导入接口与参数</span>
                  </span>
                  <span className="text-[11px] text-blue-700 dark:text-blue-400">
                    {curlOpen ? '收起' : '展开导入'}
                  </span>
                </button>
                {curlOpen && (
                  <div className="px-3.5 pb-3.5 space-y-2.5 border-t border-slate-200/80 dark:border-slate-700/80 pt-3">
                    <textarea
                      rows={4}
                      value={curlInput}
                      onChange={(e) => setCurlInput(e.target.value)}
                      placeholder={`curl -X POST https://api.example.com/v1/search \\\n  -H "Authorization: Bearer YOUR_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"query":"灵枢","limit":5}'`}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        自动识别请求方法、URL、请求头及 JSON/Query 参数类型
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCurlError('');
                          setCurlNotice('');
                          const parsed = parseCurlCommand(curlInput);
                          if (parsed.error) {
                            setCurlError(parsed.error);
                            return;
                          }
                          setDraft((prev) => ({
                            ...prev,
                            name: parsed.draft.name || prev.name,
                            slug: parsed.draft.slug || prev.slug,
                            description: parsed.draft.description || prev.description,
                            method: parsed.draft.method || prev.method,
                            url: parsed.draft.url || prev.url,
                            headers: parsed.draft.headers || prev.headers,
                            parameters:
                              parsed.draft.parameters && parsed.draft.parameters.length > 0
                                ? parsed.draft.parameters
                                : prev.parameters,
                          }));
                          setCurlNotice(
                            `已成功导入 ${parsed.draft.method} 接口，提取 ${parsed.draft.headers?.length || 0} 个请求头、${parsed.draft.parameters?.length || 0} 个参数。${parsed.warnings.length ? `提示：${parsed.warnings.join('；')}` : ''}`
                          );
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
                      >
                        解析并填充表单
                      </button>
                    </div>
                    {curlError && (
                      <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md px-2.5 py-1.5">
                        {curlError}
                      </p>
                    )}
                    {curlNotice && (
                      <p className="text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-md px-2.5 py-1.5">
                        {curlNotice}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    工具名称 <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={LIMITS.CUSTOM_TOOL_NAME}
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder="例如：天气查询接口"
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    函数标识（英文字母/下划线）
                  </label>
                  <input
                    type="text"
                    maxLength={LIMITS.CUSTOM_TOOL_SLUG}
                    value={draft.slug}
                    onChange={(e) => setDraft({ ...draft, slug: e.target.value })}
                    placeholder="例如：fetch_weather"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  用途描述（提供给模型决定何时调用）
                </label>
                <textarea
                  rows={2}
                  maxLength={LIMITS.CUSTOM_TOOL_DESC}
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  placeholder="例如：根据城市名实时查询当前天气与气温。"
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 resize-y"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    请求方法
                  </label>
                  <select
                    value={draft.method}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        method: e.target.value as CustomToolDraftInput['method'],
                      })
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                    <option value="PUT">PUT</option>
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    接口 URL <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="url"
                    maxLength={LIMITS.CUSTOM_TOOL_URL}
                    value={draft.url}
                    onChange={(e) => setDraft({ ...draft, url: e.target.value })}
                    placeholder="https://api.example.com/v1/query"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Parameter Schema Builder */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    参数 Schema ({draft.parameters.length} / 10)
                  </h3>
                  <button
                    type="button"
                    disabled={draft.parameters.length >= 10}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        parameters: [
                          ...prev.parameters,
                          { name: '', type: 'string', description: '', required: false },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>添加参数</span>
                  </button>
                </div>

                {draft.parameters.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2.5">
                    无参数工具。若接口需要字段，请点击「添加参数」声明类型与说明。
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {draft.parameters.map((param, idx) => (
                      <div
                        key={idx}
                        className="p-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2"
                      >
                        <div className="grid grid-cols-12 gap-2 items-center">
                          <input
                            type="text"
                            value={param.name}
                            onChange={(e) => updateParamRow(idx, { name: e.target.value })}
                            placeholder="参数名 (city)"
                            className="col-span-5 px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          />
                          <select
                            value={param.type}
                            onChange={(e) =>
                              updateParamRow(idx, {
                                type: e.target.value as CustomToolParam['type'],
                              })
                            }
                            className="col-span-3 px-2 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          >
                            <option value="string">string</option>
                            <option value="number">number</option>
                            <option value="boolean">boolean</option>
                          </select>
                          <label className="col-span-3 flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer justify-center">
                            <input
                              type="checkbox"
                              checked={param.required}
                              onChange={(e) =>
                                updateParamRow(idx, { required: e.target.checked })
                              }
                              className="w-3.5 h-3.5 accent-blue-700"
                            />
                            <span>必填</span>
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                parameters: prev.parameters.filter((_, i) => i !== idx),
                              }))
                            }
                            aria-label="删除参数"
                            className="col-span-1 p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 flex justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={param.description}
                          onChange={(e) => updateParamRow(idx, { description: e.target.value })}
                          placeholder="参数含义说明（帮助模型正确传参）"
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Optional Custom Headers */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    请求头 Headers（可选，{draft.headers.length} / 8）
                  </h3>
                  <button
                    type="button"
                    disabled={draft.headers.length >= 8}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        headers: [...prev.headers, { key: '', value: '' }],
                      }))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>添加 Header</span>
                  </button>
                </div>

                {draft.headers.length > 0 && (
                  <div className="space-y-2">
                    {draft.headers.map((h, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          value={h.key}
                          onChange={(e) => updateHeaderRow(idx, { key: e.target.value })}
                          placeholder="Header 名 (X-Custom)"
                          className="col-span-5 px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        />
                        <input
                          type="text"
                          value={h.value}
                          onChange={(e) => updateHeaderRow(idx, { value: e.target.value })}
                          placeholder="Header 值"
                          className="col-span-6 px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              headers: prev.headers.filter((_, i) => i !== idx),
                            }))
                          }
                          aria-label="删除 Header"
                          className="col-span-1 p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 flex justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {editorError && (
                <p className="text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-lg px-3.5 py-2.5">
                  {editorError}
                </p>
              )}
            </form>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveTool}
                className="px-5 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
              >
                {saving ? '保存中...' : editingTool ? '保存修改' : '创建工具'}
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
