import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, CheckCircle2, Coins, Download, RotateCcw, Rows3, Search, Settings2, Trash2, X, XCircle } from 'lucide-react';
import { RunLog } from '../types/agent';
import { TOOL_NAME_MAP } from '../lib/toolsCatalog';
import { getMillis } from '../lib/firestoreService';
import {
  CostCurrency,
  DEFAULT_PRICING,
  TokenPricingConfig,
  estimateRunTokens,
  formatCost,
  formatTokenCount,
  loadPricingConfig,
  savePricingConfig,
} from '../lib/tokenCost';
import {
  loadWorkspaceSettings,
  saveWorkspaceSettings,
  subscribeWorkspaceSettings,
} from '../lib/workspaceSettings';

interface RunsViewProps {
  runs: RunLog[];
  loading: boolean;
  isDark: boolean;
  onDeleteRun: (runId: string) => Promise<void>;
}

function formatDateTime(run: RunLog): string {
  const ms = getMillis(run.createdAt);
  if (!ms) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

function formatShortTime(run: RunLog): string {
  const ms = getMillis(run.createdAt);
  if (!ms) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

function formatDayKey(ms: number): string {
  const d = new Date(ms);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${m}/${day}`;
}

export function RunsView({ runs, loading, isDark, onDeleteRun }: RunsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'error'>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [modelFilter, setModelFilter] = useState<string>('all');
  const [selectedRun, setSelectedRun] = useState<RunLog | null>(null);
  const [currency, setCurrency] = useState<CostCurrency>(() => {
    try {
      const saved = window.localStorage.getItem('lingshu-cost-currency');
      if (saved === 'CNY' || saved === 'USD') return saved;
    } catch {
      // ignore storage issues
    }
    return 'USD';
  });
  const [pricing, setPricing] = useState<TokenPricingConfig>(() => loadPricingConfig());
  const [wsSettings, setWsSettings] = useState(() => loadWorkspaceSettings());
  const [pricingOpen, setPricingOpen] = useState(false);
  const [density, setDensity] = useState<'comfortable' | 'compact'>(() => {
    try {
      return window.localStorage.getItem('lingshu-runs-density') === 'compact'
        ? 'compact'
        : 'comfortable';
    } catch {
      return 'comfortable';
    }
  });

  const toggleDensity = () => {
    setDensity((prev) => {
      const next = prev === 'compact' ? 'comfortable' : 'compact';
      try {
        window.localStorage.setItem('lingshu-runs-density', next);
      } catch {
        // ignore storage issues
      }
      return next;
    });
  };

  useEffect(() => {
    return subscribeWorkspaceSettings((next) => {
      setWsSettings(next);
      setCurrency(next.currency);
      setPricing(next.pricing);
    });
  }, []);

  const budgetAlerts = useMemo(() => {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    let dayCost = 0;
    let monthCost = 0;
    for (const run of runs) {
      const ms = getMillis(run.createdAt);
      if (!ms) continue;
      const est = estimateRunTokens(run, pricing);
      if (ms >= startOfMonth) monthCost += est.costUsd;
      if (ms >= startOfDay) dayCost += est.costUsd;
    }
    const items: Array<{ label: string; spent: number; cap: number; exceeded: boolean }> = [];
    if (wsSettings.dailyBudgetUsd > 0 && dayCost >= wsSettings.dailyBudgetUsd * 0.8) {
      items.push({
        label: '今日预算',
        spent: dayCost,
        cap: wsSettings.dailyBudgetUsd,
        exceeded: dayCost >= wsSettings.dailyBudgetUsd,
      });
    }
    if (wsSettings.monthlyBudgetUsd > 0 && monthCost >= wsSettings.monthlyBudgetUsd * 0.8) {
      items.push({
        label: '本月预算',
        spent: monthCost,
        cap: wsSettings.monthlyBudgetUsd,
        exceeded: monthCost >= wsSettings.monthlyBudgetUsd,
      });
    }
    return items;
  }, [runs, pricing, wsSettings.dailyBudgetUsd, wsSettings.monthlyBudgetUsd]);

  const handleCurrencyChange = (next: CostCurrency) => {
    setCurrency(next);
    saveWorkspaceSettings({ ...wsSettings, currency: next, pricing });
  };

  const updateModelRate = (modelKey: string, field: 'inputPer1M' | 'outputPer1M', raw: string) => {
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) return;
    setPricing((prev) => {
      const current = prev.models[modelKey] || DEFAULT_PRICING.models['gemini-helium'];
      const next: TokenPricingConfig = {
        ...prev,
        models: {
          ...prev.models,
          [modelKey]: {
            ...current,
            [field]: Math.min(1000, num),
          },
        },
      };
      savePricingConfig(next);
      return next;
    });
  };

  const updateUsdToCny = (raw: string) => {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0 || num > 50) return;
    setPricing((prev) => {
      const next = { ...prev, usdToCny: num };
      savePricingConfig(next);
      return next;
    });
  };

  const chartGridColor = isDark ? '#1e293b' : '#e2e8f0';
  const chartTickColor = isDark ? '#94a3b8' : '#64748b';
  const chartStrokeColor = isDark ? '#60a5fa' : '#1d4ed8';
  const tooltipBg = isDark ? '#1e293b' : '#0f172a';
  const tooltipBorder = isDark ? '1px solid #334155' : 'none';

  const agentOptions = useMemo(() => {
    const names = new Set<string>();
    for (const r of runs) {
      if (r.agentName) names.add(r.agentName);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [runs]);

  const modelOptions = useMemo(() => {
    const models = new Set<string>();
    for (const r of runs) {
      if (r.model) models.add(r.model);
    }
    return Array.from(models).sort();
  }, [runs]);

  const hasActiveFilters =
    statusFilter !== 'all' ||
    agentFilter !== 'all' ||
    modelFilter !== 'all' ||
    search.trim().length > 0;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return runs.filter((run) => {
      if (statusFilter !== 'all' && run.status !== statusFilter) return false;
      if (agentFilter !== 'all' && run.agentName !== agentFilter) return false;
      if (modelFilter !== 'all' && run.model !== modelFilter) return false;
      if (!q) return true;
      return (
        run.agentName.toLowerCase().includes(q) ||
        run.model.toLowerCase().includes(q) ||
        run.promptPreview.toLowerCase().includes(q) ||
        run.outputPreview.toLowerCase().includes(q)
      );
    });
  }, [runs, search, statusFilter, agentFilter, modelFilter]);

  const stats = useMemo(() => {
    const total = runs.length;
    const successCount = runs.filter((r) => r.status === 'success').length;
    const successRate = total > 0 ? Math.round((successCount / total) * 1000) / 10 : 0;
    const avgLatency =
      total > 0 ? Math.round(runs.reduce((sum, r) => sum + (r.latencyMs || 0), 0) / total) : 0;
    const totalTools = runs.reduce((sum, r) => sum + (r.toolCallCount || 0), 0);
    const citationHits = runs.filter((r) => (r.citationCount || 0) > 0).length;
    const citationHitRate = total > 0 ? Math.round((citationHits / total) * 1000) / 10 : 0;
    return { total, successCount, successRate, avgLatency, totalTools, citationHits, citationHitRate };
  }, [runs]);

  const latencySeries = useMemo(() => {
    return [...runs]
      .sort((a, b) => getMillis(a.createdAt) - getMillis(b.createdAt))
      .slice(-24)
      .map((run, idx) => ({
        idx: idx + 1,
        time: formatShortTime(run),
        latencyMs: run.latencyMs || 0,
        agent: run.agentName,
      }));
  }, [runs]);

  const dailySeries = useMemo(() => {
    const map = new Map<string, { day: string; success: number; error: number; sortKey: number }>();
    for (const run of runs) {
      const ms = getMillis(run.createdAt) || Date.now();
      const key = formatDayKey(ms);
      const entry = map.get(key) || { day: key, success: 0, error: 0, sortKey: ms };
      if (run.status === 'success') entry.success += 1;
      else entry.error += 1;
      map.set(key, entry);
    }
    return Array.from(map.values())
      .sort((a, b) => a.sortKey - b.sortKey)
      .slice(-14)
      .map((item) => {
        const sum = item.success + item.error;
        return {
          ...item,
          rate: sum > 0 ? Math.round((item.success / sum) * 100) : 0,
        };
      });
  }, [runs]);

  const toolDistribution = useMemo(() => {
    const counts = new Map<string, number>();
    let totalMentions = 0;
    for (const run of runs) {
      for (const toolId of run.toolsUsed || []) {
        const label = TOOL_NAME_MAP[toolId] || toolId;
        counts.set(label, (counts.get(label) || 0) + 1);
        totalMentions += 1;
      }
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({
        name: name.length > 14 ? `${name.slice(0, 14)}…` : name,
        fullName: name,
        count,
        share: totalMentions > 0 ? Math.round((count / totalMentions) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [runs]);

  const citationByAgent = useMemo(() => {
    const map = new Map<string, { fullName: string; total: number; hits: number }>();
    for (const run of runs) {
      const key = run.agentName || '未命名';
      const entry = map.get(key) || { fullName: key, total: 0, hits: 0 };
      entry.total += 1;
      if ((run.citationCount || 0) > 0) entry.hits += 1;
      map.set(key, entry);
    }
    return Array.from(map.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 6)
      .map((item) => ({
        name: item.fullName.length > 10 ? `${item.fullName.slice(0, 10)}…` : item.fullName,
        fullName: item.fullName,
        total: item.total,
        hits: item.hits,
        hitRate: item.total > 0 ? Math.round((item.hits / item.total) * 100) : 0,
      }));
  }, [runs]);

  const runTokenMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof estimateRunTokens>>();
    for (const run of runs) {
      map.set(run.id, estimateRunTokens(run, pricing));
    }
    return map;
  }, [runs, pricing]);

  const tokenStats = useMemo(() => {
    let totalInput = 0;
    let totalOutput = 0;
    let totalCostUsd = 0;
    for (const run of runs) {
      const est = runTokenMap.get(run.id);
      if (!est) continue;
      totalInput += est.inputTokens;
      totalOutput += est.outputTokens;
      totalCostUsd += est.costUsd;
    }
    const totalTokens = totalInput + totalOutput;
    const count = runs.length;
    return {
      totalInput,
      totalOutput,
      totalTokens,
      totalCostUsd,
      avgTokens: count > 0 ? Math.round(totalTokens / count) : 0,
      avgCostUsd: count > 0 ? totalCostUsd / count : 0,
    };
  }, [runs, runTokenMap]);

  const dailyTokenSeries = useMemo(() => {
    const map = new Map<
      string,
      { day: string; inputTokens: number; outputTokens: number; costUsd: number; sortKey: number }
    >();
    for (const run of runs) {
      const est = runTokenMap.get(run.id);
      if (!est) continue;
      const ms = getMillis(run.createdAt) || Date.now();
      const key = formatDayKey(ms);
      const entry = map.get(key) || {
        day: key,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        sortKey: ms,
      };
      entry.inputTokens += est.inputTokens;
      entry.outputTokens += est.outputTokens;
      entry.costUsd += est.costUsd;
      map.set(key, entry);
    }
    return Array.from(map.values())
      .sort((a, b) => a.sortKey - b.sortKey)
      .slice(-14);
  }, [runs, runTokenMap]);

  const costByAgent = useMemo(() => {
    const map = new Map<string, { fullName: string; totalTokens: number; costUsd: number; runs: number }>();
    for (const run of runs) {
      const est = runTokenMap.get(run.id);
      if (!est) continue;
      const key = run.agentName || '未命名';
      const entry = map.get(key) || { fullName: key, totalTokens: 0, costUsd: 0, runs: 0 };
      entry.totalTokens += est.totalTokens;
      entry.costUsd += est.costUsd;
      entry.runs += 1;
      map.set(key, entry);
    }
    return Array.from(map.values())
      .sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens)
      .slice(0, 6)
      .map((item) => ({
        name: item.fullName.length > 10 ? `${item.fullName.slice(0, 10)}…` : item.fullName,
        fullName: item.fullName,
        totalTokens: item.totalTokens,
        runs: item.runs,
        costUsd: item.costUsd,
        displayCost: Number(
          (currency === 'CNY' ? item.costUsd * pricing.usdToCny : item.costUsd).toFixed(4)
        ),
      }));
  }, [runs, runTokenMap, currency, pricing.usdToCny]);

  const escapeCsvCell = (value: unknown): string => {
    const str = String(value ?? '');
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    const headers = [
      '时间',
      'Agent/工作流',
      '模型',
      '状态',
      '输入摘要',
      '输出摘要',
      '错误详情',
      '工具调用数',
      '调用工具',
      '引用数',
      '耗时(ms)',
      '估算输入Token',
      '估算输出Token',
      '估算总Token',
      `预估费用(${currency})`,
    ];
    const rows = filtered.map((run) => {
      const est = runTokenMap.get(run.id) || estimateRunTokens(run, pricing);
      const dispCost = currency === 'CNY' ? est.costUsd * pricing.usdToCny : est.costUsd;
      return [
        formatDateTime(run),
        run.agentName,
        run.model,
        run.status === 'success' ? '成功' : '失败',
        run.promptPreview,
        run.outputPreview,
        run.errorMessage,
        run.toolCallCount,
        (run.toolsUsed || []).map((id) => TOOL_NAME_MAP[id] || id).join(' | '),
        run.citationCount,
        run.latencyMs,
        est.inputTokens,
        est.outputTokens,
        est.totalTokens,
        dispCost.toFixed(6),
      ];
    });
    const csvLines = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map((r) => r.map(escapeCsvCell).join(',')),
    ];
    const blob = new Blob([`\uFEFF${csvLines.join('\r\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lingshu-runs-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-6 lg:p-8 max-w-7xl mx-auto w-full space-y-6">
      {/* Compact Summary Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">累计运行次数</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
            {stats.total}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">执行成功率</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
            {stats.total > 0 ? `${stats.successRate}%` : '—'}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">平均响应耗时</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
            {stats.avgLatency}{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">ms</span>
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">累计工具调用</p>
          <p className="mt-1 text-2xl font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
            {stats.totalTools}
          </p>
        </div>
      </div>

      {/* Token Consumption & Estimated Cost Dashboard */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-900 flex items-center justify-center text-emerald-700 dark:text-emerald-400 shrink-0">
              <Coins className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Token 消耗量与预估费用看板
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                基于历史运行的中英文文本量及工具/引用上下文自动估算，费用按参考单价计算
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 overflow-hidden text-xs font-mono">
              {(['USD', 'CNY'] as const).map((cur) => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => handleCurrencyChange(cur)}
                  className={`px-2.5 py-1 transition-colors ${
                    currency === cur
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {cur === 'USD' ? 'USD $' : 'CNY ¥'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPricingOpen((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                pricingOpen
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-900'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>单价配置</span>
            </button>
          </div>
        </div>

        {budgetAlerts.length > 0 && (
          <div className="space-y-2">
            {budgetAlerts.map((alert) => (
              <div
                key={alert.label}
                className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs rounded-lg border ${
                  alert.exceeded
                    ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-800 dark:text-red-300'
                    : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {alert.label}
                    {alert.exceeded ? '已超出上限' : '已使用超过 80%'}：预估已花费{' '}
                    <span className="font-mono tabular-nums">
                      {formatCost(alert.spent, currency, pricing.usdToCny)}
                    </span>{' '}
                    / 上限{' '}
                    <span className="font-mono tabular-nums">
                      {formatCost(alert.cap, currency, pricing.usdToCny)}
                    </span>
                  </span>
                </span>
                <span className="text-[11px] opacity-80">可在右上角「设置 → 计费与预算」调整阈值</span>
              </div>
            ))}
          </div>
        )}

        {pricingOpen && (
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                自定义参考单价（USD / 1M Tokens，自动保存在本地）
              </span>
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span>USD→CNY 汇率</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="50"
                    value={pricing.usdToCny}
                    onChange={(e) => updateUsdToCny(e.target.value)}
                    className="w-16 px-2 py-0.5 font-mono rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-600 text-slate-900 dark:text-slate-100"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setPricing(DEFAULT_PRICING);
                    savePricingConfig(DEFAULT_PRICING);
                  }}
                  className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>恢复默认</span>
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {Object.entries(pricing.models).map(([key, rate]) => (
                <div
                  key={key}
                  className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2"
                >
                  <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {rate.label}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>输入 ($/1M)</span>
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        value={rate.inputPer1M}
                        onChange={(e) => updateModelRate(key, 'inputPer1M', e.target.value)}
                        className="w-full px-2 py-1 font-mono rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-slate-900 dark:text-slate-100"
                      />
                    </label>
                    <label className="space-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>输出 ($/1M)</span>
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        value={rate.outputPer1M}
                        onChange={(e) => updateModelRate(key, 'outputPer1M', e.target.value)}
                        className="w-full px-2 py-1 font-mono rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-slate-900 dark:text-slate-100"
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-lg bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80">
            <div className="text-xs text-slate-500 dark:text-slate-400">预估总 Token</div>
            <div className="mt-1 text-xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
              {formatTokenCount(tokenStats.totalTokens)}
            </div>
            <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              入 {formatTokenCount(tokenStats.totalInput)} · 出 {formatTokenCount(tokenStats.totalOutput)}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/70">
            <div className="text-xs text-emerald-800 dark:text-emerald-300">预估总费用</div>
            <div className="mt-1 text-xl font-bold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
              {formatCost(tokenStats.totalCostUsd, currency, pricing.usdToCny)}
            </div>
            <div className="mt-0.5 text-[11px] text-emerald-700/80 dark:text-emerald-400/80">
              累计 {runs.length} 次调用
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80">
            <div className="text-xs text-slate-500 dark:text-slate-400">单次平均 Token</div>
            <div className="mt-1 text-xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
              {formatTokenCount(tokenStats.avgTokens)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              含系统指令与工具上下文估算
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80">
            <div className="text-xs text-slate-500 dark:text-slate-400">单次平均费用</div>
            <div className="mt-1 text-xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
              {formatCost(tokenStats.avgCostUsd, currency, pricing.usdToCny)}
            </div>
            <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              当前计价：{currency}
            </div>
          </div>
        </div>

        {!loading && runs.length > 0 && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-1">
            <div>
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  每日 Token 消耗（输入 vs 输出）
                </h3>
                <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-xs bg-sky-500 inline-block" />
                    输入
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-xs bg-violet-500 inline-block" />
                    输出
                  </span>
                </div>
              </div>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dailyTokenSeries} margin={{ top: 4, right: 10, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} vertical={false} />
                    <XAxis
                      dataKey="day"
                      tick={{ fontSize: 11, fill: chartTickColor }}
                      axisLine={{ stroke: chartGridColor }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: chartTickColor }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) => formatTokenCount(v)}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: tooltipBg,
                        border: tooltipBorder,
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                      formatter={(val, name) => [
                        formatTokenCount(Number(val) || 0),
                        name === 'inputTokens' ? '输入 Token' : '输出 Token',
                      ]}
                      labelFormatter={(_, payload) => {
                        const row = payload?.[0]?.payload as
                          | { day?: string; costUsd?: number }
                          | undefined;
                        return row
                          ? `${row.day} · 预估 ${formatCost(row.costUsd || 0, currency, pricing.usdToCny)}`
                          : '';
                      }}
                    />
                    <Bar dataKey="inputTokens" stackId="tok" fill="#0ea5e9" maxBarSize={32} />
                    <Bar
                      dataKey="outputTokens"
                      stackId="tok"
                      fill="#8b5cf6"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={32}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  按 Agent / 工作流预估费用排行（Top 6）
                </h3>
                <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                  {currency}
                </span>
              </div>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={costByAgent}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 4, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} horizontal={false} />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 11, fill: chartTickColor }}
                      axisLine={{ stroke: chartGridColor }}
                      tickLine={false}
                      tickFormatter={(v: number) => `${currency === 'CNY' ? '¥' : '$'}${v}`}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={90}
                      tick={{ fontSize: 11, fill: chartTickColor }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: tooltipBg,
                        border: tooltipBorder,
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                      itemStyle={{ color: '#6ee7b7' }}
                      formatter={(_val, _name, item) => {
                        const row = item?.payload as
                          | { costUsd?: number; totalTokens?: number; runs?: number }
                          | undefined;
                        return [
                          `${formatCost(row?.costUsd || 0, currency, pricing.usdToCny)}（${formatTokenCount(row?.totalTokens || 0)} · ${row?.runs || 0} 次）`,
                          '预估费用',
                        ];
                      }}
                      labelFormatter={(_, payload) => {
                        const row = payload?.[0]?.payload as { fullName?: string } | undefined;
                        return row?.fullName || '';
                      }}
                    />
                    <Bar
                      dataKey="displayCost"
                      fill={isDark ? '#34d399' : '#059669'}
                      radius={[0, 4, 4, 0]}
                      maxBarSize={22}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Real Observability Trend Charts */}
      {!loading && runs.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Latency Trend AreaChart */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  响应耗时趋势
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  最近 {latencySeries.length} 次执行耗时（ms）
                </p>
              </div>
              <span className="text-xs font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                均值 {stats.avgLatency} ms
              </span>
            </div>
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={latencySeries} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="latencyFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={chartStrokeColor} stopOpacity={0.22} />
                      <stop offset="95%" stopColor={chartStrokeColor} stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} vertical={false} />
                  <XAxis
                    dataKey="time"
                    tick={{ fontSize: 11, fill: chartTickColor }}
                    axisLine={{ stroke: chartGridColor }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: chartTickColor }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      border: tooltipBorder,
                      borderRadius: '8px',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                    itemStyle={{ color: '#93c5fd' }}
                    formatter={(val) => [`${val} ms`, '耗时']}
                    labelFormatter={(_, payload) => {
                      const row = payload?.[0]?.payload as { agent?: string; time?: string } | undefined;
                      return row ? `${row.agent} · ${row.time}` : '';
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="latencyMs"
                    stroke={chartStrokeColor}
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#latencyFill)"
                    activeDot={{ r: 4, fill: chartStrokeColor }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Daily Volume & Success/Error Stacked BarChart */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  每日调用与成功率
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  按日期聚合 · 成功与失败分布
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                  成功
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" />
                  失败
                </span>
              </div>
            </div>
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailySeries} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} vertical={false} />
                  <XAxis
                    dataKey="day"
                    tick={{ fontSize: 11, fill: chartTickColor }}
                    axisLine={{ stroke: chartGridColor }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: chartTickColor }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      border: tooltipBorder,
                      borderRadius: '8px',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                    formatter={(val, name) => [val, name === 'success' ? '成功' : '失败']}
                    labelFormatter={(_, payload) => {
                      const row = payload?.[0]?.payload as { day?: string; rate?: number } | undefined;
                      return row ? `${row.day} · 成功率 ${row.rate}%` : '';
                    }}
                  />
                  <Bar dataKey="success" stackId="runs" fill="#059669" radius={[0, 0, 0, 0]} maxBarSize={36} />
                  <Bar dataKey="error" stackId="runs" fill="#dc2626" radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Tool Call Distribution Horizontal BarChart */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  工具调用分布
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  统计历史运行中命中的内置与自定义工具（Top 8）
                </p>
              </div>
              <span className="text-xs font-mono text-indigo-700 dark:text-indigo-400 tabular-nums">
                累计 {stats.totalTools} 次
              </span>
            </div>
            {toolDistribution.length === 0 ? (
              <div className="h-52 flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
                暂无工具调用数据，运行启用工具的 Agent 后将自动汇总。
              </div>
            ) : (
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={toolDistribution}
                    layout="vertical"
                    margin={{ top: 4, right: 18, left: 6, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} horizontal={false} />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: chartTickColor }}
                      axisLine={{ stroke: chartGridColor }}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={96}
                      tick={{ fontSize: 11, fill: chartTickColor }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: tooltipBg,
                        border: tooltipBorder,
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                      itemStyle={{ color: '#a5b4fc' }}
                      formatter={(val, _name, item) => {
                        const share = (item?.payload as { share?: number } | undefined)?.share ?? 0;
                        return [`${val} 次（${share}%）`, '命中'];
                      }}
                      labelFormatter={(_, payload) => {
                        const row = payload?.[0]?.payload as { fullName?: string } | undefined;
                        return row?.fullName || '';
                      }}
                    />
                    <Bar
                      dataKey="count"
                      fill={isDark ? '#818cf8' : '#4f46e5'}
                      radius={[0, 4, 4, 0]}
                      maxBarSize={24}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Knowledge / Source Citation Hit Rate by Agent */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  知识库 / 来源引用命中率
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  按 Agent 统计含引用依据（引用数 &gt; 0）的占比
                </p>
              </div>
              <span className="text-xs font-mono text-amber-700 dark:text-amber-400 tabular-nums">
                总命中 {stats.citationHitRate}% ({stats.citationHits}/{stats.total})
              </span>
            </div>
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={citationByAgent} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: chartTickColor }}
                    axisLine={{ stroke: chartGridColor }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tick={{ fontSize: 11, fill: chartTickColor }}
                    axisLine={false}
                    tickLine={false}
                    unit="%"
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      border: tooltipBorder,
                      borderRadius: '8px',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                    itemStyle={{ color: '#fcd34d' }}
                    formatter={(val, _name, item) => {
                      const row = item?.payload as { hits?: number; total?: number } | undefined;
                      return [`${val}% (${row?.hits ?? 0}/${row?.total ?? 0})`, '引用命中率'];
                    }}
                    labelFormatter={(_, payload) => {
                      const row = payload?.[0]?.payload as { fullName?: string } | undefined;
                      return row?.fullName || '';
                    }}
                  />
                  <Bar
                    dataKey="hitRate"
                    fill={isDark ? '#f59e0b' : '#d97706'}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {[
                { value: 'all' as const, label: '全部状态' },
                { value: 'success' as const, label: '成功' },
                { value: 'error' as const, label: '失败' },
              ].map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setStatusFilter(tab.value)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === tab.value
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <select
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              aria-label="按 Agent 筛选"
              className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 max-w-[180px]"
            >
              <option value="all">全部 Agent / 工作流</option>
              {agentOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            <select
              value={modelFilter}
              onChange={(e) => setModelFilter(e.target.value)}
              aria-label="按模型筛选"
              className="px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 max-w-[185px]"
            >
              <option value="all">全部模型</option>
              {modelOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setAgentFilter('all');
                  setModelFilter('all');
                  setSearch('');
                }}
                className="px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-lg transition-colors whitespace-nowrap"
              >
                重置筛选
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5 w-full lg:w-auto">
            <div className="relative flex-1 lg:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索 Agent、模型或摘要..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
            <button
              type="button"
              onClick={toggleDensity}
              title={density === 'compact' ? '切换为舒适行高' : '切换为紧凑密度视图'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                density === 'compact'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Rows3 className="w-3.5 h-3.5" />
              <span>{density === 'compact' ? '紧凑' : '舒适'}</span>
            </button>
            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={handleExportCsv}
              title="导出当前筛选结果（Excel 兼容 UTF-8 BOM）"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>导出 CSV</span>
            </button>
          </div>
        </div>
        {hasActiveFilters && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            当前筛选结果：{filtered.length} / {runs.length} 条记录
          </div>
        )}
      </div>

      {/* High-Density Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-10 bg-slate-100 dark:bg-slate-800 rounded animate-pulse"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {runs.length === 0 ? '暂无运行记录' : '没有符合条件的运行记录'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {runs.length === 0
                ? '前往「对话调试」或「协作工作流」运行任务后，趋势图与执行日志将自动出现在这里。'
                : '请尝试切换状态筛选或清空搜索关键词。'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className={`w-full border-collapse ${density === 'compact' ? 'text-xs' : 'text-sm'}`}>
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className={`text-left px-4 ${density === 'compact' ? 'py-2' : 'py-3'} whitespace-nowrap`}>时间</th>
                  <th className={`text-left px-4 ${density === 'compact' ? 'py-2' : 'py-3'} whitespace-nowrap`}>Agent / 工作流</th>
                  <th className={`text-left px-4 ${density === 'compact' ? 'py-2' : 'py-3'}`}>输入摘要</th>
                  <th className={`text-left px-4 ${density === 'compact' ? 'py-2' : 'py-3'} whitespace-nowrap`}>状态</th>
                  <th className={`text-right px-4 ${density === 'compact' ? 'py-2' : 'py-3'} whitespace-nowrap`}>工具调用</th>
                  <th className={`text-right px-4 ${density === 'compact' ? 'py-2' : 'py-3'} whitespace-nowrap`}>引用数</th>
                  <th className={`text-right px-4 ${density === 'compact' ? 'py-2' : 'py-3'} whitespace-nowrap hidden xl:table-cell`}>预估 Token</th>
                  <th className={`text-right px-4 ${density === 'compact' ? 'py-2' : 'py-3'} whitespace-nowrap hidden xl:table-cell`}>预估费用</th>
                  <th className={`text-right px-4 ${density === 'compact' ? 'py-2' : 'py-3'} whitespace-nowrap`}>耗时 (ms)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((run) => {
                  const est = runTokenMap.get(run.id) || estimateRunTokens(run, pricing);
                  const cellPy = density === 'compact' ? 'py-1.5' : 'py-2.5';
                  return (
                  <tr
                    key={run.id}
                    onClick={() => setSelectedRun(run)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                  >
                    <td className={`px-4 ${cellPy} text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap`}>
                      {formatDateTime(run)}
                    </td>
                    <td className={`px-4 ${cellPy} font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap max-w-[180px] truncate`}>
                      {run.agentName}
                    </td>
                    <td className={`px-4 ${cellPy} text-slate-600 dark:text-slate-300 max-w-md truncate`}>
                      {run.promptPreview || '—'}
                    </td>
                    <td className={`px-4 ${cellPy} whitespace-nowrap`}>
                      {run.status === 'success' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>成功</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-400">
                          <XCircle className="w-3.5 h-3.5" />
                          <span>失败</span>
                        </span>
                      )}
                    </td>
                    <td className={`px-4 ${cellPy} text-right font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums`}>
                      {run.toolCallCount}
                    </td>
                    <td className={`px-4 ${cellPy} text-right font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums`}>
                      {run.citationCount}
                    </td>
                    <td className={`px-4 ${cellPy} text-right font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums hidden xl:table-cell`}>
                      {formatTokenCount(est.totalTokens)}
                    </td>
                    <td className={`px-4 ${cellPy} text-right font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums hidden xl:table-cell whitespace-nowrap`}>
                      {formatCost(est.costUsd, currency, pricing.usdToCny)}
                    </td>
                    <td className={`px-4 ${cellPy} text-right font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums`}>
                      {run.latencyMs}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Inspection Drawer */}
      {selectedRun && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/30 dark:bg-black/60 backdrop-blur-[1px]"
            onClick={() => setSelectedRun(null)}
            aria-hidden="true"
          />
          <aside className="relative w-full max-w-lg bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col z-10 shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  执行记录详情
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                  {formatDateTime(selectedRun)} · {selectedRun.model}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRun(null)}
                aria-label="关闭详情"
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-sm">
              <div className="grid grid-cols-2 gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <span className="text-xs text-slate-500 dark:text-slate-400">Agent / 工作流</span>
                  <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                    {selectedRun.agentName}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-slate-500 dark:text-slate-400">状态与耗时</span>
                  <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                    {selectedRun.status === 'success' ? '成功' : '失败'} · {selectedRun.latencyMs} ms
                  </p>
                </div>
              </div>

              {(() => {
                const est = runTokenMap.get(selectedRun.id) || estimateRunTokens(selectedRun, pricing);
                return (
                  <div className="p-3.5 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/60 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-emerald-900 dark:text-emerald-200">
                        估算 Token 与预估费用
                      </span>
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatCost(est.costUsd, currency, pricing.usdToCny)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">输入</div>
                        <div className="text-slate-900 dark:text-slate-100">{formatTokenCount(est.inputTokens)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">输出</div>
                        <div className="text-slate-900 dark:text-slate-100">{formatTokenCount(est.outputTokens)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">总计</div>
                        <div className="text-slate-900 dark:text-slate-100 font-semibold">{formatTokenCount(est.totalTokens)}</div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div>
                <h4 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  输入摘要
                </h4>
                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {selectedRun.promptPreview || '—'}
                </div>
              </div>

              {selectedRun.status === 'success' ? (
                <div>
                  <h4 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                    输出摘要
                  </h4>
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {selectedRun.outputPreview || '—'}
                  </div>
                </div>
              ) : (
                <div>
                  <h4 className="text-xs font-medium text-red-700 dark:text-red-400 mb-1.5">
                    错误信息
                  </h4>
                  <div className="p-3.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg text-red-800 dark:text-red-200 whitespace-pre-wrap leading-relaxed">
                    {selectedRun.errorMessage || '未知错误'}
                  </div>
                </div>
              )}

              <div>
                <h4 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  调用的工具
                </h4>
                <p className="text-sm text-slate-700 dark:text-slate-300">
                  {selectedRun.toolsUsed.length > 0
                    ? selectedRun.toolsUsed.map((id) => TOOL_NAME_MAP[id] || id).join(' · ')
                    : '本次未触发任何工具调用'}
                </p>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between">
              <button
                type="button"
                onClick={async () => {
                  const id = selectedRun.id;
                  setSelectedRun(null);
                  await onDeleteRun(id);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>删除记录</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedRun(null)}
                className="px-4 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                关闭
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
