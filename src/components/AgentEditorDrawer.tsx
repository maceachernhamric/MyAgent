import { useEffect, useMemo, useState } from 'react';
import { GitCompare, History, Plus, RotateCcw, Save, ShieldCheck, Trash2, X } from 'lucide-react';
import {
  AgentCategory,
  AgentConfig,
  AgentDraftInput,
  AgentModel,
  AgentVersion,
  CustomTool,
  KnowledgeDoc,
  ThinkingLevel,
  ToolId,
} from '../types/agent';
import {
  AVATAR_PRESETS,
  CATEGORY_LABELS,
  LIMITS,
  MODEL_OPTIONS,
  THINKING_OPTIONS,
  TOOL_NAME_MAP,
  TOOLS_CATALOG,
} from '../lib/toolsCatalog';
import { getMillis } from '../lib/firestoreService';
import { computeLineDiff } from '../lib/textDiff';
import { loadWorkspaceSettings } from '../lib/workspaceSettings';
import {
  DEFAULT_HARNESS_CONFIG,
  loadAgentHarness,
  saveAgentHarness,
  type AgentHarnessConfig,
} from '../lib/agentHarness';
import { AgentHarnessPanel } from './AgentHarnessPanel';

interface AgentEditorDrawerProps {
  open: boolean;
  editingAgent: AgentConfig | null;
  initialTab?: 'config' | 'harness' | 'versions';
  knowledgeDocs: KnowledgeDoc[];
  customTools: CustomTool[];
  versions: AgentVersion[];
  loadingVersions: boolean;
  saving: boolean;
  onClose: () => void;
  onSave: (draft: AgentDraftInput, editingId?: string, snapshotNote?: string) => Promise<void>;
  onCreateSnapshot: (agentId: string, draft: AgentDraftInput, note: string) => Promise<void>;
  onDeleteVersion: (agentId: string, versionId: string) => Promise<void>;
}

const DEFAULT_DRAFT: AgentDraftInput = {
  name: '',
  description: '',
  category: 'custom',
  avatarKey: 'research',
  model: 'gemini-helium',
  thinkingLevel: 'medium',
  systemInstruction:
    '你是一名专业、严谨的 AI 助手。请用清晰简洁的中文回答用户问题，必要时调用已启用的工具验证事实或计算数据。',
  enabledTools: ['google_search'],
  customToolIds: [],
  knowledgeIds: [],
  starterPrompts: [],
};

function formatVersionTime(ver: AgentVersion): string {
  const ms = getMillis(ver.createdAt);
  if (!ms) return '刚刚';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

export function AgentEditorDrawer({
  open,
  editingAgent,
  initialTab = 'config',
  knowledgeDocs,
  customTools,
  versions,
  loadingVersions,
  saving,
  onClose,
  onSave,
  onCreateSnapshot,
  onDeleteVersion,
}: AgentEditorDrawerProps) {
  const [tab, setTab] = useState<'config' | 'harness' | 'versions'>('config');
  const [draft, setDraft] = useState<AgentDraftInput>(DEFAULT_DRAFT);
  const [harness, setHarness] = useState<AgentHarnessConfig>(DEFAULT_HARNESS_CONFIG);
  const [newStarter, setNewStarter] = useState('');
  const [snapshotNote, setSnapshotNote] = useState('');
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [previewVersionId, setPreviewVersionId] = useState<string | null>(null);
  const [diffBaseVersionId, setDiffBaseVersionId] = useState<string | null>(null);
  const [diffTargetKey, setDiffTargetKey] = useState<string>('current');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab(editingAgent ? initialTab : 'config');
    setError('');
    setNotice('');
    setNewStarter('');
    setSnapshotNote('');
    setPreviewVersionId(null);
    setDiffBaseVersionId(null);
    setDiffTargetKey('current');
    if (editingAgent) {
      setHarness(loadAgentHarness(editingAgent.id));
      setDraft({
        name: editingAgent.name,
        description: editingAgent.description,
        category: editingAgent.category,
        avatarKey: editingAgent.avatarKey || 'research',
        model: editingAgent.model,
        thinkingLevel: editingAgent.thinkingLevel,
        systemInstruction: editingAgent.systemInstruction,
        enabledTools: [...editingAgent.enabledTools],
        customToolIds: [...(editingAgent.customToolIds || [])],
        knowledgeIds: [...editingAgent.knowledgeIds],
        starterPrompts: [...editingAgent.starterPrompts],
      });
    } else {
      setHarness({ ...DEFAULT_HARNESS_CONFIG });
      const ws = loadWorkspaceSettings();
      setDraft({
        ...DEFAULT_DRAFT,
        model: ws.defaultModel,
        thinkingLevel:
          ws.defaultModel === 'gemini-3.5-flash-lite' ? 'minimal' : ws.defaultThinkingLevel,
      });
    }
  }, [open, editingAgent]);

  const diffComparison = useMemo(() => {
    if (!diffBaseVersionId) return null;
    const baseVer = versions.find((v) => v.id === diffBaseVersionId);
    if (!baseVer) return null;

    const targetVer =
      diffTargetKey === 'current'
        ? null
        : versions.find((v) => v.id === diffTargetKey) || null;

    const targetInstruction = targetVer ? targetVer.systemInstruction : draft.systemInstruction;
    const targetModel = targetVer ? targetVer.model : draft.model;
    const targetThinking = targetVer ? targetVer.thinkingLevel : draft.thinkingLevel;
    const targetTools = targetVer ? targetVer.enabledTools : draft.enabledTools;
    const targetLabel = targetVer ? `v${targetVer.versionNumber}` : '当前草稿';

    const diff = computeLineDiff(baseVer.systemInstruction, targetInstruction);
    const modelChanged = baseVer.model !== targetModel;
    const thinkingChanged = baseVer.thinkingLevel !== targetThinking;
    const addedTools = targetTools.filter((t) => !baseVer.enabledTools.includes(t));
    const removedTools = baseVer.enabledTools.filter((t) => !targetTools.includes(t));

    return {
      baseVer,
      targetLabel,
      targetModel,
      targetThinking,
      diff,
      modelChanged,
      thinkingChanged,
      addedTools,
      removedTools,
      hasConfigDiff:
        modelChanged || thinkingChanged || addedTools.length > 0 || removedTools.length > 0,
    };
  }, [diffBaseVersionId, diffTargetKey, versions, draft]);

  if (!open) return null;

  const toggleTool = (toolId: ToolId) => {
    setDraft((prev) => {
      const exists = prev.enabledTools.includes(toolId);
      return {
        ...prev,
        enabledTools: exists
          ? prev.enabledTools.filter((id) => id !== toolId)
          : [...prev.enabledTools, toolId],
      };
    });
  };

  const toggleCustomTool = (customToolId: string) => {
    setDraft((prev) => {
      const current = prev.customToolIds || [];
      const exists = current.includes(customToolId);
      return {
        ...prev,
        customToolIds: exists
          ? current.filter((id) => id !== customToolId)
          : current.length >= 10
            ? current
            : [...current, customToolId],
      };
    });
  };

  const toggleKnowledge = (docId: string) => {
    setDraft((prev) => {
      const exists = prev.knowledgeIds.includes(docId);
      return {
        ...prev,
        knowledgeIds: exists
          ? prev.knowledgeIds.filter((id) => id !== docId)
          : prev.knowledgeIds.length >= 20
            ? prev.knowledgeIds
            : [...prev.knowledgeIds, docId],
      };
    });
  };

  const handleAddStarter = () => {
    const trimmed = newStarter.trim();
    if (!trimmed || draft.starterPrompts.length >= 6) return;
    setDraft((prev) => ({
      ...prev,
      starterPrompts: [...prev.starterPrompts, trimmed.slice(0, 200)],
    }));
    setNewStarter('');
  };

  const handleSaveSnapshot = async () => {
    if (!editingAgent || savingSnapshot) return;
    setSavingSnapshot(true);
    setError('');
    setNotice('');
    try {
      await onCreateSnapshot(editingAgent.id, draft, snapshotNote.trim() || '手动保存快照');
      setSnapshotNote('');
      setNotice('已保存当前配置为新版本快照。');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存快照失败');
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleRollback = (ver: AgentVersion) => {
    setDraft((prev) => ({
      ...prev,
      systemInstruction: ver.systemInstruction,
      model: ver.model,
      thinkingLevel: ver.thinkingLevel,
      enabledTools: [...ver.enabledTools],
      customToolIds: [...(ver.customToolIds || prev.customToolIds || [])],
    }));
    setTab('config');
    setNotice(`已载入版本 v${ver.versionNumber} 的提示词与模型配置，点击「保存修改」即可生效。`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) {
      setError('请输入 Agent 名称。');
      return;
    }
    setError('');
    try {
      if (editingAgent?.id) {
        saveAgentHarness(editingAgent.id, harness);
      }
      await onSave(draft, editingAgent?.id, snapshotNote.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请稍后重试。');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/30 dark:bg-black/60 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative w-full max-w-2xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col z-10 shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {editingAgent ? '编辑 Agent 配置' : '新建 AI Agent'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {editingAgent
                ? '每次修改核心指令时会自动生成版本快照，支持逐行 Diff 对比与一键回滚。'
                : '配置保存后将立即同步至云端并可用于对话调试。'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭面板"
            className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Tabs when editing */}
        {editingAgent && (
          <div className="px-6 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60 shrink-0">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setTab('config')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === 'config'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                基础配置
              </button>
              <button
                type="button"
                onClick={() => setTab('harness')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === 'harness'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Harness 护栏</span>
                {harness.enabled && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setTab('versions')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === 'versions'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>版本历史</span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  ({versions.length})
                </span>
              </button>
            </div>
          </div>
        )}

        {tab === 'harness' && editingAgent ? (
          <div className="flex-1 overflow-y-auto px-6 py-6">
            <AgentHarnessPanel
              value={harness}
              onChange={(next) => {
                setHarness(next);
                saveAgentHarness(editingAgent.id, next);
              }}
            />
          </div>
        ) : tab === 'versions' && editingAgent ? (
          <div className="flex-1 overflow-y-auto px-6 py-6 space-y-5">
            {/* Manual Snapshot Box */}
            <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl space-y-3">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                手动保存当前版本快照
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={LIMITS.VERSION_NOTE}
                  value={snapshotNote}
                  onChange={(e) => setSnapshotNote(e.target.value)}
                  placeholder="填写版本备注（例如：优化了风险评级输出结构）"
                  className="flex-1 px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
                <button
                  type="button"
                  disabled={savingSnapshot}
                  onClick={handleSaveSnapshot}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingSnapshot ? '保存中...' : '创建快照'}</span>
                </button>
              </div>
            </div>

            {notice && (
              <p className="text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-lg px-3.5 py-2.5">
                {notice}
              </p>
            )}
            {error && (
              <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3.5 py-2.5">
                {error}
              </p>
            )}

            {/* Line-by-line Diff Panel */}
            {diffComparison && (
              <div className="border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      差异对比：
                    </span>
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      v{diffComparison.baseVer.versionNumber}
                    </span>
                    <span className="text-slate-400">→</span>
                    <select
                      value={diffTargetKey}
                      onChange={(e) => setDiffTargetKey(e.target.value)}
                      className="px-2 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-600 rounded-md text-slate-900 dark:text-slate-100"
                    >
                      <option value="current">当前草稿</option>
                      {versions
                        .filter((v) => v.id !== diffComparison.baseVer.id)
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            v{v.versionNumber}（{v.note || '无备注'}）
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                    <span className="text-emerald-700 dark:text-emerald-400">
                      +{diffComparison.diff.added}
                    </span>
                    <span className="text-red-700 dark:text-red-400">
                      -{diffComparison.diff.removed}
                    </span>
                    <button
                      type="button"
                      onClick={() => setDiffBaseVersionId(null)}
                      aria-label="关闭差异对比"
                      className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {diffComparison.hasConfigDiff && (
                  <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 space-y-1 bg-slate-50/40 dark:bg-slate-800/30">
                    {diffComparison.modelChanged && (
                      <p>
                        模型变更：
                        <span className="font-mono text-red-700 dark:text-red-400 line-through mr-1.5">
                          {diffComparison.baseVer.model}
                        </span>
                        →
                        <span className="font-mono text-emerald-700 dark:text-emerald-400 ml-1.5">
                          {diffComparison.targetModel}
                        </span>
                      </p>
                    )}
                    {diffComparison.thinkingChanged && (
                      <p>
                        推理深度：
                        <span className="font-mono text-red-700 dark:text-red-400 line-through mr-1.5">
                          {diffComparison.baseVer.thinkingLevel}
                        </span>
                        →
                        <span className="font-mono text-emerald-700 dark:text-emerald-400 ml-1.5">
                          {diffComparison.targetThinking}
                        </span>
                      </p>
                    )}
                    {diffComparison.addedTools.length > 0 && (
                      <p className="text-emerald-700 dark:text-emerald-400">
                        新增工具：
                        {diffComparison.addedTools.map((id) => TOOL_NAME_MAP[id] || id).join(' · ')}
                      </p>
                    )}
                    {diffComparison.removedTools.length > 0 && (
                      <p className="text-red-700 dark:text-red-400">
                        移除工具：
                        {diffComparison.removedTools.map((id) => TOOL_NAME_MAP[id] || id).join(' · ')}
                      </p>
                    )}
                  </div>
                )}

                <div className="max-h-72 overflow-y-auto font-mono text-xs divide-y divide-slate-100 dark:divide-slate-800/80">
                  {diffComparison.diff.added === 0 && diffComparison.diff.removed === 0 ? (
                    <div className="px-4 py-6 text-center font-sans text-xs text-slate-500 dark:text-slate-400">
                      系统指令内容与「{diffComparison.targetLabel}」完全一致，无逐行差异。
                    </div>
                  ) : (
                    diffComparison.diff.lines.map((line, idx) => (
                      <div
                        key={idx}
                        className={`flex items-start gap-2 px-3 py-1 leading-relaxed ${
                          line.type === 'add'
                            ? 'bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                            : line.type === 'remove'
                              ? 'bg-red-50/90 dark:bg-red-950/40 text-red-900 dark:text-red-200'
                              : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <span className="w-6 text-right text-[10px] opacity-60 tabular-nums select-none shrink-0">
                          {line.oldLine ?? ''}
                        </span>
                        <span className="w-6 text-right text-[10px] opacity-60 tabular-nums select-none shrink-0">
                          {line.newLine ?? ''}
                        </span>
                        <span className="w-3 text-center font-semibold select-none shrink-0">
                          {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                        </span>
                        <span className="whitespace-pre-wrap break-words flex-1">
                          {line.text || ' '}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {loadingVersions ? (
              <div className="space-y-3">
                {[1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-24 bg-slate-100 dark:bg-slate-800 rounded-xl animate-pulse"
                  />
                ))}
              </div>
            ) : versions.length === 0 ? (
              <div className="p-8 text-center border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  暂无历史版本快照
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  在上方点击「创建快照」，或在修改系统指令后保存，都会自动在此归档。
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {versions.map((ver) => {
                  const expanded = previewVersionId === ver.id;
                  const diffActive = diffBaseVersionId === ver.id;
                  return (
                    <div
                      key={ver.id}
                      className={`bg-white dark:bg-slate-900 border rounded-xl p-4 space-y-3 transition-colors ${
                        diffActive
                          ? 'border-blue-400 dark:border-blue-600'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                              v{ver.versionNumber}
                            </span>
                            <span className="text-xs text-slate-400">·</span>
                            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                              {formatVersionTime(ver)}
                            </span>
                            <span className="text-xs text-slate-400">·</span>
                            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                              {ver.model}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                            {ver.note || '无备注'}
                            <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                            <span className="tabular-nums">{ver.systemInstruction.length} 字</span>
                            <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                            <span className="tabular-nums">{ver.enabledTools.length} 项工具</span>
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              if (diffActive) {
                                setDiffBaseVersionId(null);
                              } else {
                                setDiffBaseVersionId(ver.id);
                                setDiffTargetKey('current');
                              }
                            }}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                              diffActive
                                ? 'bg-blue-700 text-white'
                                : 'text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
                            }`}
                          >
                            <GitCompare className="w-3.5 h-3.5" />
                            <span>{diffActive ? '关闭对比' : '对比差异'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRollback(ver)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>回滚</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteVersion(editingAgent.id, ver.id)}
                            aria-label="删除此快照"
                            className="p-1.5 text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div>
                        <button
                          type="button"
                          onClick={() => setPreviewVersionId(expanded ? null : ver.id)}
                          className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline underline-offset-2"
                        >
                          {expanded ? '收起指令预览' : '展开指令与工具预览'}
                        </button>
                        {expanded && (
                          <div className="mt-2.5 space-y-2">
                            <pre className="p-3 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed max-h-56 overflow-y-auto font-sans">
                              {ver.systemInstruction || '（空系统指令）'}
                            </pre>
                            {ver.enabledTools.length > 0 && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                启用工具：
                                {ver.enabledTools.map((id) => TOOL_NAME_MAP[id] || id).join(' · ')}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
            {notice && (
              <p className="text-xs text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 rounded-lg px-3.5 py-2.5">
                {notice}
              </p>
            )}

            {/* Basic Info */}
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">基础信息</h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    名称 <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={LIMITS.AGENT_NAME}
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder="例如：行业研究分析师"
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    分类
                  </label>
                  <select
                    value={draft.category}
                    onChange={(e) =>
                      setDraft({ ...draft, category: e.target.value as AgentCategory })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  简介
                </label>
                <input
                  type="text"
                  maxLength={LIMITS.AGENT_DESC}
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  placeholder="用一句话描述这个智能体擅长解决什么任务"
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                  视觉图标
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  {AVATAR_PRESETS.map((preset) => {
                    const active = draft.avatarKey === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => setDraft({ ...draft, avatarKey: preset.key })}
                        className={`flex items-center gap-2 pr-3 pl-1.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        <img
                          src={preset.src}
                          alt={preset.label}
                          referrerPolicy="no-referrer"
                          className="w-7 h-7 rounded-md object-cover border border-slate-200 dark:border-slate-700"
                        />
                        <span>{preset.label}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, avatarKey: 'monogram' })}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-xs font-medium transition-colors ${
                      draft.avatarKey === 'monogram'
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <span>纯字母标</span>
                  </button>
                </div>
              </div>
            </div>

            <hr className="border-slate-200 dark:border-slate-800" />

            {/* Model & Reasoning */}
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                模型与推理
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {MODEL_OPTIONS.map((opt) => {
                  const selected = draft.model === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          model: opt.value as AgentModel,
                          thinkingLevel:
                            opt.value === 'gemini-3.5-flash-lite'
                              ? 'minimal'
                              : draft.thinkingLevel,
                        })
                      }
                      className={`text-left p-3.5 rounded-lg border transition-colors ${
                        selected
                          ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/50'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {opt.label}
                      </div>
                      <div className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {opt.description}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  推理深度
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {THINKING_OPTIONS.map((opt) => {
                    const disabled =
                      draft.model === 'gemini-3.5-flash-lite' && opt.value !== 'minimal';
                    const active =
                      draft.model === 'gemini-3.5-flash-lite'
                        ? opt.value === 'minimal'
                        : draft.thinkingLevel === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          setDraft({ ...draft, thinkingLevel: opt.value as ThinkingLevel })
                        }
                        className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                          active
                            ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                            : disabled
                              ? 'border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-400 dark:text-slate-600'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <hr className="border-slate-200 dark:border-slate-800" />

            {/* System Instruction */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  系统指令
                </label>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {draft.systemInstruction.length} / {LIMITS.SYSTEM_INSTRUCTION}
                </span>
              </div>
              <textarea
                rows={6}
                maxLength={LIMITS.SYSTEM_INSTRUCTION}
                value={draft.systemInstruction}
                onChange={(e) => setDraft({ ...draft, systemInstruction: e.target.value })}
                placeholder="明确定义角色职责、思考步骤、输出结构及工具使用约束..."
                className="w-full px-3 py-2.5 text-sm leading-relaxed border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
              />
              {editingAgent && (
                <input
                  type="text"
                  maxLength={LIMITS.VERSION_NOTE}
                  value={snapshotNote}
                  onChange={(e) => setSnapshotNote(e.target.value)}
                  placeholder="可选：本次改动备注（将随版本快照一并保存）"
                  className="mt-2.5 w-full px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-800/70 focus:bg-white dark:focus:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              )}
            </div>

            <hr className="border-slate-200 dark:border-slate-800" />

            {/* Tools */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  能力与工具
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  已启用 {draft.enabledTools.length} 项
                </span>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden">
                {TOOLS_CATALOG.map((tool) => {
                  const checked = draft.enabledTools.includes(tool.id);
                  return (
                    <label
                      key={tool.id}
                      className={`flex items-start gap-3 px-4 py-3 cursor-pointer transition-colors ${
                        checked
                          ? 'bg-blue-50/40 dark:bg-blue-950/35'
                          : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTool(tool.id)}
                        className="mt-0.5 w-4 h-4 accent-blue-700 rounded border-slate-300 dark:border-slate-600"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-sm">
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {tool.name}
                          </span>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {tool.kind}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {tool.description}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {/* Custom Webhook Tools */}
              <div className="pt-2 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    自定义 Webhook 工具
                  </h4>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    已启用 {(draft.customToolIds || []).length} 项
                  </span>
                </div>
                {customTools.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-3">
                    暂未配置自定义 Webhook 工具。可在左侧「工具中心」接入外部 HTTP API 后在此挂载。
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden">
                    {customTools.map((tool) => {
                      const checked = (draft.customToolIds || []).includes(tool.id);
                      return (
                        <label
                          key={tool.id}
                          className={`flex items-start gap-3 px-4 py-3 cursor-pointer transition-colors ${
                            checked
                              ? 'bg-blue-50/40 dark:bg-blue-950/35'
                              : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCustomTool(tool.id)}
                            className="mt-0.5 w-4 h-4 accent-blue-700 rounded border-slate-300 dark:border-slate-600"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-sm flex-wrap">
                              <span className="font-medium text-slate-900 dark:text-slate-100">
                                {tool.name}
                              </span>
                              <span className="text-xs font-mono text-blue-700 dark:text-blue-400">
                                {tool.method}
                              </span>
                              <span className="text-xs font-mono text-slate-400">
                                {tool.slug}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed truncate">
                              {tool.description || tool.url}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <hr className="border-slate-200 dark:border-slate-800" />

            {/* Knowledge Base Attachment */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  挂载知识库文档
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  已挂载 {draft.knowledgeIds.length} 篇
                </span>
              </div>
              {knowledgeDocs.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-3">
                  知识库中暂无文档。你可以先在左侧「知识库」页面上传或抓取网页文档。
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden max-h-52 overflow-y-auto">
                  {knowledgeDocs.map((doc) => {
                    const checked = draft.knowledgeIds.includes(doc.id);
                    return (
                      <label
                        key={doc.id}
                        className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors ${
                          checked
                            ? 'bg-blue-50/40 dark:bg-blue-950/35'
                            : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleKnowledge(doc.id)}
                          className="w-4 h-4 accent-blue-700 rounded border-slate-300 dark:border-slate-600"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {doc.title}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {doc.category} ·{' '}
                            <span className="tabular-nums">{doc.charCount} 字</span>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <hr className="border-slate-200 dark:border-slate-800" />

            {/* Starter Prompts */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  快捷开场提问
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {draft.starterPrompts.length} / 6
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newStarter}
                  onChange={(e) => setNewStarter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddStarter();
                    }
                  }}
                  placeholder="输入一个典型测试问题，回车添加"
                  className="flex-1 px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
                <button
                  type="button"
                  onClick={handleAddStarter}
                  disabled={draft.starterPrompts.length >= 6 || !newStarter.trim()}
                  className="inline-flex items-center gap-1 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>添加</span>
                </button>
              </div>
              {draft.starterPrompts.length > 0 && (
                <ul className="space-y-2">
                  {draft.starterPrompts.map((prompt, idx) => (
                    <li
                      key={`${idx}-${prompt}`}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-sm text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg"
                    >
                      <span className="truncate">{prompt}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            starterPrompts: prev.starterPrompts.filter((_, i) => i !== idx),
                          }))
                        }
                        aria-label="删除此提问"
                        className="text-slate-400 hover:text-red-700 dark:hover:text-red-400 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {error && (
              <p className="text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-lg px-3.5 py-2.5">
                {error}
              </p>
            )}
          </form>
        )}

        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            {tab === 'versions' || tab === 'harness' ? '关闭' : '取消'}
          </button>
          {tab === 'config' && (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={saving}
              className="px-5 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
            >
              {saving ? '保存中...' : editingAgent ? '保存修改' : '创建 Agent'}
            </button>
          )}
          {tab === 'harness' && editingAgent && (
            <button
              type="button"
              onClick={() => {
                saveAgentHarness(editingAgent.id, harness);
                onClose();
              }}
              className="px-5 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
            >
              完成配置
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
