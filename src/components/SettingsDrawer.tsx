import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  DatabaseBackup,
  Download,
  Moon,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import {
  AgentConfig,
  AgentModel,
  CustomTool,
  EvalSuite,
  KnowledgeDoc,
  RunLog,
  ThinkingLevel,
  WorkflowConfig,
} from '../types/agent';
import { MODEL_OPTIONS, THINKING_OPTIONS } from '../lib/toolsCatalog';
import {
  DEFAULT_PRICING,
  estimateRunTokens,
  formatCost,
  formatTokenCount,
} from '../lib/tokenCost';
import { getMillis } from '../lib/firestoreService';
import {
  DEFAULT_WORKSPACE_SETTINGS,
  WorkspaceSettings,
  saveWorkspaceSettings,
} from '../lib/workspaceSettings';
import {
  ParsedWorkspaceBackup,
  buildWorkspaceBackup,
  collectSavedHarnesses,
  parseWorkspaceBackup,
} from '../lib/workspaceBackup';
import { saveAgentHarness } from '../lib/agentHarness';
import { loadCustomPromptTemplates, saveCustomPromptTemplates } from '../lib/promptTemplates';
import { downloadJsonFile } from '../lib/configPortability';

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  settings: WorkspaceSettings;
  onSettingsChange: (next: WorkspaceSettings) => void;
  agents: AgentConfig[];
  workflows: WorkflowConfig[];
  knowledgeDocs: KnowledgeDoc[];
  evalSuites: EvalSuite[];
  customTools: CustomTool[];
  runs: RunLog[];
  onRestoreBackup: (parsed: ParsedWorkspaceBackup) => Promise<{
    agentsAdded: number;
    workflowsAdded: number;
    docsAdded: number;
    suitesAdded: number;
    toolsAdded: number;
  }>;
}

type SettingsTab = 'defaults' | 'budget' | 'backup';

export function SettingsDrawer({
  open,
  onClose,
  isDark,
  onToggleTheme,
  settings,
  onSettingsChange,
  agents,
  workflows,
  knowledgeDocs,
  evalSuites,
  customTools,
  runs,
  onRestoreBackup,
}: SettingsDrawerProps) {
  const [tab, setTab] = useState<SettingsTab>('defaults');
  const [draft, setDraft] = useState<WorkspaceSettings>(settings);
  const [savedNotice, setSavedNotice] = useState('');
  const [backupPreview, setBackupPreview] = useState<ParsedWorkspaceBackup | null>(null);
  const [backupError, setBackupError] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Sync draft when drawer opens
  const [prevOpen, setPrevOpen] = useState(false);
  if (open && !prevOpen) {
    setPrevOpen(true);
    setDraft(settings);
    setSavedNotice('');
    setBackupError('');
    setRestoreResult('');
    setBackupPreview(null);
  } else if (!open && prevOpen) {
    setPrevOpen(false);
  }

  const spendStats = useMemo(() => {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    let dayCost = 0;
    let dayTokens = 0;
    let monthCost = 0;
    let monthTokens = 0;
    for (const run of runs) {
      const ms = getMillis(run.createdAt);
      if (!ms) continue;
      const est = estimateRunTokens(run, draft.pricing);
      if (ms >= startOfMonth) {
        monthCost += est.costUsd;
        monthTokens += est.totalTokens;
      }
      if (ms >= startOfDay) {
        dayCost += est.costUsd;
        dayTokens += est.totalTokens;
      }
    }
    return { dayCost, dayTokens, monthCost, monthTokens };
  }, [runs, draft.pricing]);

  if (!open) return null;

  const commitSave = (next: WorkspaceSettings, msg = '设置已保存并同步到工作台') => {
    saveWorkspaceSettings(next);
    onSettingsChange(next);
    setDraft(next);
    setSavedNotice(msg);
    window.setTimeout(() => setSavedNotice((p) => (p === msg ? '' : p)), 2400);
  };

  const handleResetDefaults = () => {
    commitSave(
      { ...DEFAULT_WORKSPACE_SETTINGS, pricing: DEFAULT_PRICING },
      '已恢复默认偏好与计费单价'
    );
  };

  const handleExportFullBackup = () => {
    const bundle = buildWorkspaceBackup({
      agents,
      workflows,
      knowledgeDocs,
      evalSuites,
      customTools,
      settings: draft,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadJsonFile(`lingshu-workspace-backup-${stamp}.json`, bundle);
    setSavedNotice('已导出全量工作区备份 JSON');
    window.setTimeout(() => setSavedNotice(''), 2600);
  };

  const handleBackupFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupError('');
    setRestoreResult('');
    try {
      const raw = await file.text();
      const parsed = parseWorkspaceBackup(raw);
      if (parsed.error) {
        setBackupPreview(null);
        setBackupError(parsed.error);
      } else {
        setBackupPreview(parsed);
      }
    } catch {
      setBackupError('读取文件失败，请重试。');
    }
  };

  const handleConfirmRestore = async () => {
    if (!backupPreview || restoring) return;
    setRestoring(true);
    setBackupError('');
    setRestoreResult('');
    try {
      const res = await onRestoreBackup(backupPreview);
      if (backupPreview.settings) {
        const merged: WorkspaceSettings = {
          ...draft,
          ...backupPreview.settings,
          pricing: backupPreview.settings.pricing || draft.pricing,
        };
        commitSave(merged, '已恢复备份并同步工作区偏好');
      }
      let harnessesRestored = 0;
      if (backupPreview.harnesses) {
        const entries = Object.entries(backupPreview.harnesses);
        for (const [agentId, cfg] of entries) {
          saveAgentHarness(agentId, cfg);
          harnessesRestored += 1;
        }
      }
      let templatesAdded = 0;
      if (backupPreview.promptTemplates && backupPreview.promptTemplates.length > 0) {
        const existing = loadCustomPromptTemplates();
        const existingIds = new Set(existing.map((t) => t.id));
        const existingNames = new Set(existing.map((t) => t.name));
        const merged = [...existing];
        for (const tpl of backupPreview.promptTemplates) {
          if (existingIds.has(tpl.id) || existingNames.has(tpl.name)) continue;
          merged.push(tpl);
          existingIds.add(tpl.id);
          existingNames.add(tpl.name);
          templatesAdded += 1;
        }
        saveCustomPromptTemplates(merged);
      }
      const extras: string[] = [];
      if (harnessesRestored > 0) extras.push(`${harnessesRestored} 条 Harness 策略`);
      if (templatesAdded > 0) extras.push(`${templatesAdded} 条变量模板`);
      setRestoreResult(
        `恢复完成：新增 ${res.agentsAdded} 个 Agent、${res.workflowsAdded} 条工作流、${res.docsAdded} 篇文档、${res.suitesAdded} 个评测集、${res.toolsAdded} 个工具${extras.length > 0 ? `，以及 ${extras.join('、')}` : ''}。`
      );
      setBackupPreview(null);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : '恢复备份时发生错误。');
    } finally {
      setRestoring(false);
    }
  };

  const dayRatio =
    draft.dailyBudgetUsd > 0 ? Math.min(100, (spendStats.dayCost / draft.dailyBudgetUsd) * 100) : 0;
  const monthRatio =
    draft.monthlyBudgetUsd > 0
      ? Math.min(100, (spendStats.monthCost / draft.monthlyBudgetUsd) * 100)
      : 0;
  const dayOver = draft.dailyBudgetUsd > 0 && spendStats.dayCost >= draft.dailyBudgetUsd;
  const monthOver = draft.monthlyBudgetUsd > 0 && spendStats.monthCost >= draft.monthlyBudgetUsd;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/35 dark:bg-black/60 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-full max-w-xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col h-full">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              工作区设置与备份
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              统一管理默认参数、计费预算告警与全量 JSON 备份恢复
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置面板"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 shrink-0">
          {[
            { id: 'defaults' as const, label: '默认参数', icon: SlidersHorizontal },
            { id: 'budget' as const, label: '计费与预算', icon: Coins },
            { id: 'backup' as const, label: '全量备份', icon: DatabaseBackup },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {savedNotice && (
            <div className="flex items-center gap-2 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 rounded-lg">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          {tab === 'defaults' && (
            <div className="space-y-5">
              {/* Theme toggle */}
              <div className="flex items-center justify-between p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    外观主题
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    当前为{isDark ? '深色模式（低眩光护眼）' : '浅色模式（清爽明亮）'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                  <span>{isDark ? '切到浅色' : '切到深色'}</span>
                </button>
              </div>

              {/* New Agent defaults */}
              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  新建 Agent 默认配置
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      默认模型
                    </span>
                    <select
                      value={draft.defaultModel}
                      onChange={(e) => {
                        const model = e.target.value as AgentModel;
                        setDraft((prev) => ({
                          ...prev,
                          defaultModel: model,
                          defaultThinkingLevel:
                            model === 'gemini-3.5-flash-lite'
                              ? 'minimal'
                              : prev.defaultThinkingLevel === 'minimal'
                                ? 'medium'
                                : prev.defaultThinkingLevel,
                        }));
                      }}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    >
                      {MODEL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      默认推理深度
                    </span>
                    <select
                      value={draft.defaultThinkingLevel}
                      disabled={draft.defaultModel === 'gemini-3.5-flash-lite'}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          defaultThinkingLevel: e.target.value as ThinkingLevel,
                        }))
                      }
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    >
                      {THINKING_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {/* KB Chunking defaults */}
              <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  知识库默认切片与检索参数
                </h3>
                <div className="space-y-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        单切片最大字符数
                      </span>
                      <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        {draft.kbChunkSize} 字符
                      </span>
                    </div>
                    <input
                      type="range"
                      min={240}
                      max={1200}
                      step={40}
                      value={draft.kbChunkSize}
                      onChange={(e) => {
                        const size = Number(e.target.value);
                        setDraft((prev) => ({
                          ...prev,
                          kbChunkSize: size,
                          kbChunkOverlap: Math.min(prev.kbChunkOverlap, Math.max(0, size - 80)),
                        }));
                      }}
                      className="w-full accent-blue-600"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        超长段落重叠字符数
                      </span>
                      <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        {draft.kbChunkOverlap} 字符
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={240}
                      step={20}
                      value={draft.kbChunkOverlap}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, kbChunkOverlap: Number(e.target.value) }))
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        默认召回切片数（Top-K）
                      </span>
                      <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        Top {draft.kbTopK}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={12}
                      step={1}
                      value={draft.kbTopK}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, kbTopK: Number(e.target.value) }))
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'budget' && (
            <div className="space-y-5">
              {/* Live spend bars */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div
                  className={`p-4 rounded-xl border ${
                    dayOver
                      ? 'bg-red-50/70 dark:bg-red-950/30 border-red-200 dark:border-red-800/70'
                      : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500 dark:text-slate-400">今日预估花费</span>
                    {dayOver && (
                      <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-medium">
                        <AlertTriangle className="w-3 h-3" /> 超额
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-lg font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {formatCost(spendStats.dayCost, draft.currency, draft.pricing.usdToCny)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    ~{formatTokenCount(spendStats.dayTokens)} Token
                    {draft.dailyBudgetUsd > 0 &&
                      ` · 上限 ${formatCost(draft.dailyBudgetUsd, draft.currency, draft.pricing.usdToCny)}`}
                  </div>
                  {draft.dailyBudgetUsd > 0 && (
                    <div className="mt-2 h-1.5 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          dayOver ? 'bg-red-600' : dayRatio >= 80 ? 'bg-amber-500' : 'bg-blue-600'
                        }`}
                        style={{ width: `${dayRatio}%` }}
                      />
                    </div>
                  )}
                </div>

                <div
                  className={`p-4 rounded-xl border ${
                    monthOver
                      ? 'bg-red-50/70 dark:bg-red-950/30 border-red-200 dark:border-red-800/70'
                      : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500 dark:text-slate-400">本月预估花费</span>
                    {monthOver && (
                      <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-medium">
                        <AlertTriangle className="w-3 h-3" /> 超额
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-lg font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {formatCost(spendStats.monthCost, draft.currency, draft.pricing.usdToCny)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    ~{formatTokenCount(spendStats.monthTokens)} Token
                    {draft.monthlyBudgetUsd > 0 &&
                      ` · 上限 ${formatCost(draft.monthlyBudgetUsd, draft.currency, draft.pricing.usdToCny)}`}
                  </div>
                  {draft.monthlyBudgetUsd > 0 && (
                    <div className="mt-2 h-1.5 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          monthOver ? 'bg-red-600' : monthRatio >= 80 ? 'bg-amber-500' : 'bg-emerald-600'
                        }`}
                        style={{ width: `${monthRatio}%` }}
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Currency & Budget limits */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    显示币种
                  </span>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                    {(['USD', 'CNY'] as const).map((cur) => (
                      <button
                        key={cur}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, currency: cur }))}
                        className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                          draft.currency === cur
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {cur === 'USD' ? 'USD $' : 'CNY ¥'}
                      </button>
                    ))}
                  </div>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    每日预算上限 (USD)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={draft.dailyBudgetUsd}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        dailyBudgetUsd: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    每月预算上限 (USD)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={draft.monthlyBudgetUsd}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        monthlyBudgetUsd: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </label>
              </div>

              {/* Exchange rate & Model pricing */}
              <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                    模型参考单价（美元 / 百万 Token）
                  </h3>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <span>USD→CNY</span>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      step={0.1}
                      value={draft.pricing.usdToCny}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          pricing: {
                            ...prev.pricing,
                            usdToCny: Math.max(1, Number(e.target.value) || 7.2),
                          },
                        }))
                      }
                      className="w-16 px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                    />
                  </label>
                </div>

                <div className="space-y-2.5">
                  {Object.entries(draft.pricing.models).map(([key, rate]) => (
                    <div
                      key={key}
                      className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-center"
                    >
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                        {rate.label}
                      </div>
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="shrink-0">输入 $</span>
                        <input
                          type="number"
                          min={0}
                          step={0.05}
                          value={rate.inputPer1M}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              pricing: {
                                ...prev.pricing,
                                models: {
                                  ...prev.pricing.models,
                                  [key]: {
                                    ...rate,
                                    inputPer1M: Math.max(0, Number(e.target.value) || 0),
                                  },
                                },
                              },
                            }))
                          }
                          className="w-full px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                        />
                      </label>
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="shrink-0">输出 $</span>
                        <input
                          type="number"
                          min={0}
                          step={0.05}
                          value={rate.outputPer1M}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              pricing: {
                                ...prev.pricing,
                                models: {
                                  ...prev.pricing.models,
                                  [key]: {
                                    ...rate,
                                    outputPer1M: Math.max(0, Number(e.target.value) || 0),
                                  },
                                },
                              },
                            }))
                          }
                          className="w-full px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                        />
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'backup' && (
            <div className="space-y-5">
              {/* Current Workspace Summary */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    一键全量导出工作区备份
                  </h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    将当前所有 Agent 配置、协作工作流、知识库文档、评测集、自定义工具、Harness 策略、变量模板库以及偏好设置打包为单个 JSON 文件，方便本地归档或跨账号迁移。
                  </p>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {[
                    { label: 'Agent', count: agents.length },
                    { label: '工作流', count: workflows.length },
                    { label: '知识文档', count: knowledgeDocs.length },
                    { label: '评测集', count: evalSuites.length },
                    { label: '自定义工具', count: customTools.length },
                    { label: 'Harness 策略', count: Object.keys(collectSavedHarnesses()).length },
                    { label: '变量模板', count: loadCustomPromptTemplates().length },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center"
                    >
                      <div className="text-base font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                        {item.count}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {item.label}
                      </div>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleExportFullBackup}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>导出全量备份 JSON</span>
                </button>
              </div>

              {/* Restore from Backup */}
              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    从备份文件安全恢复
                  </h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    采用追加导入模式，不会覆盖或删除你现有的任何记录。导入工作流时会自动按 Agent 名称重新关联步骤节点。
                  </p>
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleBackupFilePick}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>选择备份 JSON 文件</span>
                </button>

                {backupError && (
                  <div className="px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/70 rounded-lg">
                    {backupError}
                  </div>
                )}

                {restoreResult && (
                  <div className="flex items-center gap-2 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 rounded-lg">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{restoreResult}</span>
                  </div>
                )}

                {backupPreview && (
                  <div className="p-3.5 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/70 space-y-3">
                    <div className="text-xs font-medium text-blue-900 dark:text-blue-200">
                      已解析备份文件
                      {backupPreview.bundle?.exportedAt &&
                        `（导出时间：${backupPreview.bundle.exportedAt.slice(0, 10)}）`}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-blue-800 dark:text-blue-300 font-mono tabular-nums">
                      <span>Agent: {backupPreview.agents.length}</span>
                      <span>工作流: {backupPreview.workflowsRaw.length}</span>
                      <span>文档: {backupPreview.knowledgeDocs.length}</span>
                      <span>评测集: {backupPreview.evalSuites.length}</span>
                      <span>工具: {backupPreview.customTools.length}</span>
                      {backupPreview.harnesses && (
                        <span>Harness: {Object.keys(backupPreview.harnesses).length}</span>
                      )}
                      {backupPreview.promptTemplates && backupPreview.promptTemplates.length > 0 && (
                        <span>模板: {backupPreview.promptTemplates.length}</span>
                      )}
                      {backupPreview.settings && <span>含工作区偏好</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={restoring}
                        onClick={() => void handleConfirmRestore()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 transition-colors"
                      >
                        <DatabaseBackup className="w-3.5 h-3.5" />
                        <span>{restoring ? '正在恢复...' : '确认追加恢复'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={restoring}
                        onClick={() => setBackupPreview(null)}
                        className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={handleResetDefaults}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>恢复默认设置</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
            >
              关闭
            </button>
            {tab !== 'backup' && (
              <button
                type="button"
                onClick={() => commitSave(draft)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                <span>保存设置</span>
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
