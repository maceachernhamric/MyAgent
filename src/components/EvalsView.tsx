import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FileDown,
  FileJson,
  GitCompare,
  Loader2,
  Pencil,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import {
  AgentConfig,
  CustomTool,
  EvalCase,
  EvalCaseResult,
  EvalRun,
  EvalSuite,
  EvalSuiteDraftInput,
  KnowledgeDoc,
} from '../types/agent';
import { consumeSsePost } from '../lib/sse';
import { getMillis } from '../lib/firestoreService';
import { LIMITS } from '../lib/toolsCatalog';

interface EvalsViewProps {
  suites: EvalSuite[];
  evalRuns: EvalRun[];
  agents: AgentConfig[];
  knowledgeDocs: KnowledgeDoc[];
  customTools: CustomTool[];
  loading: boolean;
  onCreateSuite: (input: EvalSuiteDraftInput) => Promise<EvalSuite>;
  onUpdateSuite: (suiteId: string, input: EvalSuiteDraftInput) => Promise<void>;
  onDeleteSuite: (suiteId: string) => Promise<void>;
  onCreateEvalRun: (input: Omit<EvalRun, 'id' | 'ownerId' | 'createdAt'>) => Promise<EvalRun>;
  onDeleteEvalRun: (runId: string) => Promise<void>;
  onGoToAgents: () => void;
  onExportSuites: () => void;
  onImportSuites: (rawJson: string) => Promise<void>;
  onApplyAgentPrompt?: (agentId: string, nextPrompt: string, note: string) => Promise<void>;
}

function makeCaseId() {
  return `case_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function formatTime(ts?: { toMillis?: () => number; seconds?: number }): string {
  const ms = getMillis(ts);
  if (!ms) return '刚刚';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

function downloadEvalReportMarkdown(run: EvalRun, suite?: EvalSuite | null) {
  const failedCount = Math.max(0, run.totalCases - run.passedCases);
  const lines: string[] = [
    `# 评测报告 · ${run.suiteName || suite?.name || '回归评测'}`,
    '',
    `- **评测 Agent**：${run.agentName}`,
    `- **使用模型**：${run.model}`,
    `- **评测时间**：${formatTime(run.createdAt)}`,
    `- **汇总结果**：共 ${run.totalCases} 条 · 通过 ${run.passedCases} · 未通过 ${failedCount} · **通过率 ${run.passRate}%** · 平均耗时 ${run.avgLatencyMs} ms`,
    '',
    '## 汇总表',
    '',
    '| # | 状态 | 分数 | 耗时 (ms) | 测试问题预览 |',
    '|---|------|------|-----------|--------------|',
    ...run.results.map((r, i) => {
      const preview = r.prompt.replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 48);
      return `| ${i + 1} | ${r.passed ? 'PASS' : 'FAIL'} | ${r.score} | ${r.latencyMs} | ${preview} |`;
    }),
    '',
    '## 逐条评测明细',
    '',
  ];

  run.results.forEach((r, i) => {
    lines.push(`### ${i + 1}. [${r.passed ? '通过' : '未通过'} · ${r.score} 分] ${r.prompt.replace(/\s+/g, ' ').slice(0, 60)}`);
    lines.push('');
    lines.push(`**问题**：${r.prompt}`);
    lines.push('');
    if (r.expectedKeywords.length > 0) {
      lines.push(`- **期望关键词**：${r.expectedKeywords.join('、')}`);
      lines.push(`- **命中关键词**：${r.matchedKeywords.length > 0 ? r.matchedKeywords.join('、') : '无'}`);
      if (r.missingKeywords.length > 0) {
        lines.push(`- **缺失关键词**：${r.missingKeywords.join('、')}`);
      }
    }
    if (r.judgeCriteria) {
      lines.push(`- **评分标准**：${r.judgeCriteria}`);
    }
    lines.push(`- **判分理由**：${r.reason || '—'}`);
    lines.push(`- **耗时**：${r.latencyMs} ms`);
    if (r.errorMessage) {
      lines.push(`- **错误信息**：${r.errorMessage}`);
    }
    lines.push('');
    lines.push('**模型输出**：');
    lines.push('');
    lines.push('```text');
    lines.push(r.actualOutput || '（无输出）');
    lines.push('```');
    lines.push('');
  });

  const md = lines.join('\n');
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = (run.suiteName || 'eval-report').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
  a.href = url;
  a.download = `${safeName}_${run.passRate}pct.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function EvalsView({
  suites,
  evalRuns,
  agents,
  knowledgeDocs,
  customTools,
  loading,
  onCreateSuite,
  onUpdateSuite,
  onDeleteSuite,
  onCreateEvalRun,
  onDeleteEvalRun,
  onGoToAgents,
  onExportSuites,
  onImportSuites,
  onApplyAgentPrompt,
}: EvalsViewProps) {
  const [selectedSuiteId, setSelectedSuiteId] = useState<string | null>(null);
  const [targetAgentId, setTargetAgentId] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Detail vs Comparison Mode
  const [detailTab, setDetailTab] = useState<'single' | 'compare'>('single');
  const [compareBaseId, setCompareBaseId] = useState<string>('');
  const [compareTargetId, setCompareTargetId] = useState<string>('');
  const [compareFilter, setCompareFilter] = useState<'all' | 'regressions' | 'changed'>('all');

  // Suite Editor Drawer
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingSuite, setEditingSuite] = useState<EvalSuite | null>(null);
  const [suiteName, setSuiteName] = useState('');
  const [suiteDesc, setSuiteDesc] = useState('');
  const [suiteCases, setSuiteCases] = useState<EvalCase[]>([]);
  const [keywordInputs, setKeywordInputs] = useState<Record<string, string>>({});
  const [editorError, setEditorError] = useState('');
  const [savingSuite, setSavingSuite] = useState(false);

  // Batch Runner State
  const [running, setRunning] = useState(false);
  const [runningIdx, setRunningIdx] = useState<number>(-1);
  const [liveResults, setLiveResults] = useState<EvalCaseResult[]>([]);
  const [activeEvalRunId, setActiveEvalRunId] = useState<string | null>(null);
  const [runError, setRunError] = useState('');
  const [judgeMode, setJudgeMode] = useState<'hybrid' | 'ai' | 'keyword'>(() => {
    try {
      const saved = window.localStorage.getItem('lingshu-eval-judge-mode');
      if (saved === 'hybrid' || saved === 'ai' || saved === 'keyword') return saved;
    } catch {
      // ignore storage issues
    }
    return 'hybrid';
  });
  const [rejudgingKey, setRejudgingKey] = useState<string | null>(null);
  const [rejudgedOverrides, setRejudgedOverrides] = useState<Record<string, EvalCaseResult>>({});
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagnosisOpen, setDiagnosisOpen] = useState(false);
  const [diagnosisResult, setDiagnosisResult] = useState<{
    agentId: string;
    agentName: string;
    originalPrompt: string;
    summary: string;
    rootCauses: string[];
    keyChanges: string[];
    suggestedPrompt: string;
    caseCount: number;
  } | null>(null);
  const [applyingPrompt, setApplyingPrompt] = useState(false);
  const [copiedSuggested, setCopiedSuggested] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const handleJudgeModeChange = (next: 'hybrid' | 'ai' | 'keyword') => {
    setJudgeMode(next);
    try {
      window.localStorage.setItem('lingshu-eval-judge-mode', next);
    } catch {
      // ignore storage issues
    }
  };

  const handleJsonFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    await onImportSuites(text);
  };

  const selectedSuite = useMemo(
    () => suites.find((s) => s.id === selectedSuiteId) || suites[0] || null,
    [suites, selectedSuiteId]
  );

  const effectiveAgent = useMemo(
    () => agents.find((a) => a.id === targetAgentId) || agents[0] || null,
    [agents, targetAgentId]
  );

  const [isDarkDom, setIsDarkDom] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const sync = () => setIsDarkDom(document.documentElement.classList.contains('dark'));
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  const suiteRuns = useMemo(() => {
    if (!selectedSuite) return [];
    return evalRuns.filter((r) => r.suiteId === selectedSuite.id);
  }, [evalRuns, selectedSuite]);

  const trendData = useMemo(() => {
    if (suiteRuns.length < 2) return [];
    return [...suiteRuns]
      .reverse()
      .slice(-20)
      .map((r, idx) => {
        const ms = getMillis(r.createdAt);
        const label = ms
          ? new Intl.DateTimeFormat('zh-CN', {
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            }).format(new Date(ms))
          : `#${idx + 1}`;
        return {
          label,
          shortLabel: ms
            ? new Intl.DateTimeFormat('zh-CN', {
                month: '2-digit',
                day: '2-digit',
              }).format(new Date(ms))
            : `#${idx + 1}`,
          passRate: r.passRate,
          avgLatencyMs: r.avgLatencyMs,
          agentName: r.agentName,
          model: r.model,
        };
      });
  }, [suiteRuns]);

  const inspectedRun = useMemo(() => {
    if (running) return null;
    if (activeEvalRunId) {
      const found = suiteRuns.find((r) => r.id === activeEvalRunId);
      if (found) return found;
    }
    return suiteRuns[0] || null;
  }, [running, activeEvalRunId, suiteRuns]);

  const compareBaseRun = useMemo(() => {
    if (suiteRuns.length < 2) return null;
    const found = suiteRuns.find((r) => r.id === compareBaseId);
    return found || suiteRuns[1] || null;
  }, [suiteRuns, compareBaseId]);

  const compareTargetRun = useMemo(() => {
    if (suiteRuns.length < 2) return null;
    const found = suiteRuns.find((r) => r.id === compareTargetId);
    return found || suiteRuns[0] || null;
  }, [suiteRuns, compareTargetId]);

  type CompareStatus = 'regression' | 'fixed' | 'same_pass' | 'same_fail' | 'only_a' | 'only_b';
  interface CompareRow {
    key: string;
    prompt: string;
    status: CompareStatus;
    base?: EvalCaseResult;
    target?: EvalCaseResult;
  }

  const comparison = useMemo(() => {
    if (!compareBaseRun || !compareTargetRun) return null;
    const rows: CompareRow[] = [];
    const usedTargetIdx = new Set<number>();

    const normalizePrompt = (p: string) => p.trim().toLowerCase();

    for (let i = 0; i < compareBaseRun.results.length; i++) {
      const base = compareBaseRun.results[i];
      let matchIdx = compareTargetRun.results.findIndex(
        (t, idx) => !usedTargetIdx.has(idx) && t.caseId === base.caseId
      );
      if (matchIdx === -1) {
        matchIdx = compareTargetRun.results.findIndex(
          (t, idx) =>
            !usedTargetIdx.has(idx) &&
            normalizePrompt(t.prompt) === normalizePrompt(base.prompt)
        );
      }

      if (matchIdx !== -1) {
        usedTargetIdx.add(matchIdx);
        const target = compareTargetRun.results[matchIdx];
        let status: CompareStatus = 'same_pass';
        if (base.passed && !target.passed) status = 'regression';
        else if (!base.passed && target.passed) status = 'fixed';
        else if (!base.passed && !target.passed) status = 'same_fail';
        rows.push({
          key: `${base.caseId}-${i}`,
          prompt: target.prompt || base.prompt,
          status,
          base,
          target,
        });
      } else {
        rows.push({
          key: `only-a-${base.caseId}-${i}`,
          prompt: base.prompt,
          status: 'only_a',
          base,
        });
      }
    }

    for (let j = 0; j < compareTargetRun.results.length; j++) {
      if (usedTargetIdx.has(j)) continue;
      const target = compareTargetRun.results[j];
      rows.push({
        key: `only-b-${target.caseId}-${j}`,
        prompt: target.prompt,
        status: 'only_b',
        target,
      });
    }

    const regressions = rows.filter((r) => r.status === 'regression').length;
    const fixed = rows.filter((r) => r.status === 'fixed').length;
    const passRateDelta = Number(
      (compareTargetRun.passRate - compareBaseRun.passRate).toFixed(1)
    );
    const latencyDelta = compareTargetRun.avgLatencyMs - compareBaseRun.avgLatencyMs;

    return { rows, regressions, fixed, passRateDelta, latencyDelta };
  }, [compareBaseRun, compareTargetRun]);

  const filteredCompareRows = useMemo(() => {
    if (!comparison) return [];
    if (compareFilter === 'regressions') {
      return comparison.rows.filter((r) => r.status === 'regression');
    }
    if (compareFilter === 'changed') {
      return comparison.rows.filter(
        (r) =>
          r.status === 'regression' ||
          r.status === 'fixed' ||
          r.status === 'only_a' ||
          r.status === 'only_b' ||
          (r.base && r.target && r.base.score !== r.target.score)
      );
    }
    return comparison.rows;
  }, [comparison, compareFilter]);

  const displayedResults = running ? liveResults : inspectedRun?.results || [];

  const handleRejudgeCase = async (runId: string, idx: number, row: EvalCaseResult) => {
    const key = `${runId}:${row.caseId}:${idx}`;
    if (rejudgingKey) return;
    setRejudgingKey(key);
    setRunError('');
    try {
      const res = await fetch('/api/eval/judge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: row.prompt,
          actualOutput: row.actualOutput,
          judgeCriteria: row.judgeCriteria,
          expectedKeywords: row.expectedKeywords,
          judgeMode: judgeMode === 'keyword' ? 'ai' : judgeMode,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        passed?: boolean;
        score?: number;
        reason?: string;
        matchedKeywords?: string[];
        missingKeywords?: string[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'AI 自动评分失败');
      }
      setRejudgedOverrides((prev) => ({
        ...prev,
        [key]: {
          ...row,
          passed: typeof data.passed === 'boolean' ? data.passed : row.passed,
          score: typeof data.score === 'number' ? data.score : row.score,
          reason: typeof data.reason === 'string' && data.reason ? data.reason : row.reason,
          matchedKeywords: Array.isArray(data.matchedKeywords)
            ? data.matchedKeywords
            : row.matchedKeywords,
          missingKeywords: Array.isArray(data.missingKeywords)
            ? data.missingKeywords
            : row.missingKeywords,
        },
      }));
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'AI 自动评分失败，请稍后重试。');
    } finally {
      setRejudgingKey(null);
    }
  };

  const handleDiagnoseRun = async () => {
    if (!inspectedRun || diagnosing) return;
    const targetAgent = agents.find((a) => a.id === inspectedRun.agentId) || effectiveAgent;
    if (!targetAgent) return;

    const mergedRows = inspectedRun.results.map(
      (r, idx) => rejudgedOverrides[`${inspectedRun.id}:${r.caseId}:${idx}`] || r
    );
    const failing = mergedRows.filter((r) => !r.passed);
    const targetCases = (failing.length > 0 ? failing : [...mergedRows].sort((a, b) => a.score - b.score)).slice(0, 6);
    if (targetCases.length === 0) return;

    setDiagnosing(true);
    setRunError('');
    try {
      const res = await fetch('/api/eval/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentName: targetAgent.name,
          systemInstruction: targetAgent.systemInstruction,
          cases: targetCases,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        summary?: string;
        rootCauses?: string[];
        keyChanges?: string[];
        suggestedPrompt?: string;
        error?: string;
      };
      if (!res.ok || !data.suggestedPrompt) {
        throw new Error(data.error || 'AI 诊断失败，请稍后重试。');
      }
      setDiagnosisResult({
        agentId: targetAgent.id,
        agentName: targetAgent.name,
        originalPrompt: targetAgent.systemInstruction,
        summary: data.summary || '已完成失败用例诊断。',
        rootCauses: Array.isArray(data.rootCauses) ? data.rootCauses : [],
        keyChanges: Array.isArray(data.keyChanges) ? data.keyChanges : [],
        suggestedPrompt: data.suggestedPrompt,
        caseCount: targetCases.length,
      });
      setDiagnosisOpen(true);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'AI 诊断失败，请稍后重试。');
    } finally {
      setDiagnosing(false);
    }
  };

  const handleApplyDiagnosisPrompt = async () => {
    if (!diagnosisResult || !onApplyAgentPrompt || applyingPrompt) return;
    setApplyingPrompt(true);
    try {
      await onApplyAgentPrompt(
        diagnosisResult.agentId,
        diagnosisResult.suggestedPrompt,
        `评测集 AI 诊断优化（${selectedSuite?.name || '回归集'}）`
      );
      setDiagnosisOpen(false);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : '应用优化提示词失败。');
    } finally {
      setApplyingPrompt(false);
    }
  };

  const openCreateSuite = () => {
    setEditingSuite(null);
    setSuiteName('');
    setSuiteDesc('');
    const initialCases: EvalCase[] = [
      {
        id: makeCaseId(),
        prompt: '请计算 (1280 * 1.13 + 350) / 12，并保留两位小数。',
        expectedKeywords: ['149.7'],
        judgeCriteria: '回答需给出准确的数值结果 149.70 或约 149.7，表达简洁清晰。',
      },
      {
        id: makeCaseId(),
        prompt: '用三个要点总结企业引入 AI Agent 平台时的核心风险与应对建议。',
        expectedKeywords: ['风险', '建议'],
        judgeCriteria: '结构清晰包含至少三个要点，风险与对应建议具体可执行。',
      },
    ];
    setSuiteCases(initialCases);
    setKeywordInputs(
      Object.fromEntries(initialCases.map((c) => [c.id, c.expectedKeywords.join('，')]))
    );
    setEditorError('');
    setEditorOpen(true);
  };

  const openEditSuite = (suite: EvalSuite) => {
    setEditingSuite(suite);
    setSuiteName(suite.name);
    setSuiteDesc(suite.description);
    const cloned = suite.cases.map((c) => ({ ...c, expectedKeywords: [...c.expectedKeywords] }));
    setSuiteCases(cloned);
    setKeywordInputs(
      Object.fromEntries(cloned.map((c) => [c.id, c.expectedKeywords.join(', ')]))
    );
    setEditorError('');
    setEditorOpen(true);
  };

  const handleCreateStarterSuite = async () => {
    const starter: EvalSuiteDraftInput = {
      name: '基础能力回归集',
      description: '验证 Agent 的精确计算、结构化输出与工具遵循能力。',
      cases: [
        {
          id: makeCaseId(),
          prompt: '请精确计算 (1280 * 1.13 + 350) / 12 的结果。',
          expectedKeywords: ['149.7'],
          judgeCriteria: '需准确得出结果约 149.70。',
        },
        {
          id: makeCaseId(),
          prompt: '请输出一份包含目标、受众、核心指标的 MVP 产品规划要点。',
          expectedKeywords: ['目标', '指标'],
          judgeCriteria: '回答需完整覆盖目标、受众与核心指标三个维度，条目清晰。',
        },
        {
          id: makeCaseId(),
          prompt: '检查这段 JSON 是否合法并指出问题：{"name": "demo", "count": }',
          expectedKeywords: ['count'],
          judgeCriteria: '准确指出 count 字段缺少值导致的 JSON 语法错误，并给出修复示例。',
        },
      ],
    };
    const created = await onCreateSuite(starter);
    setSelectedSuiteId(created.id);
  };

  const handleSaveSuite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suiteName.trim()) {
      setEditorError('请输入评测集名称。');
      return;
    }
    const validCases = suiteCases
      .map((c) => {
        const kwRaw = keywordInputs[c.id] ?? c.expectedKeywords.join(',');
        const parsedKw = kwRaw
          .split(/[,，、\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 12);
        return {
          ...c,
          prompt: c.prompt.trim(),
          expectedKeywords: parsedKw,
          judgeCriteria: c.judgeCriteria.trim(),
        };
      })
      .filter((c) => c.prompt.length > 0);

    if (validCases.length === 0) {
      setEditorError('请至少保留 1 条包含测试问题的用例。');
      return;
    }

    setSavingSuite(true);
    setEditorError('');
    try {
      const payload: EvalSuiteDraftInput = {
        name: suiteName.trim(),
        description: suiteDesc.trim(),
        cases: validCases,
      };
      if (editingSuite) {
        await onUpdateSuite(editingSuite.id, payload);
        setSelectedSuiteId(editingSuite.id);
      } else {
        const created = await onCreateSuite(payload);
        setSelectedSuiteId(created.id);
      }
      setEditorOpen(false);
      setEditingSuite(null);
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : '保存评测集失败');
    } finally {
      setSavingSuite(false);
    }
  };

  const handleStopEval = () => {
    abortRef.current?.abort();
  };

  const handleRunEval = async () => {
    if (!selectedSuite || !effectiveAgent || running || selectedSuite.cases.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setRunningIdx(0);
    setLiveResults([]);
    setRunError('');
    setActiveEvalRunId(null);
    setDetailTab('single');

    const attachedDocs = knowledgeDocs
      .filter((d) => effectiveAgent.knowledgeIds.includes(d.id))
      .map((d) => ({ id: d.id, title: d.title, content: d.content }));

    const attachedCustomTools = customTools.filter((ct) =>
      (effectiveAgent.customToolIds || []).includes(ct.id)
    );

    const completedState: {
      totalCases: number;
      passedCases: number;
      passRate: number;
      avgLatencyMs: number;
      results: EvalCaseResult[];
      error: string;
    } = {
      totalCases: 0,
      passedCases: 0,
      passRate: 0,
      avgLatencyMs: 0,
      results: [],
      error: '',
    };

    try {
      await consumeSsePost(
        '/api/eval/run',
        {
          agent: {
            model: effectiveAgent.model,
            thinkingLevel: effectiveAgent.thinkingLevel,
            systemInstruction: effectiveAgent.systemInstruction,
            enabledTools: effectiveAgent.enabledTools,
            knowledgeDocs: attachedDocs,
            customTools: attachedCustomTools,
          },
          cases: selectedSuite.cases,
          judgeMode,
        },
        ({ event, data }) => {
          const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
          if (event === 'case.start') {
            if (typeof payload.index === 'number') setRunningIdx(payload.index);
          } else if (event === 'case.done') {
            const row = payload.result as EvalCaseResult | undefined;
            if (row) {
              completedState.results.push(row);
              setLiveResults((prev) => [...prev, row]);
            }
          } else if (event === 'eval.complete') {
            completedState.totalCases =
              typeof payload.totalCases === 'number'
                ? payload.totalCases
                : completedState.results.length;
            completedState.passedCases =
              typeof payload.passedCases === 'number'
                ? payload.passedCases
                : completedState.results.filter((r) => r.passed).length;
            completedState.passRate =
              typeof payload.passRate === 'number' ? payload.passRate : 0;
            completedState.avgLatencyMs =
              typeof payload.avgLatencyMs === 'number' ? payload.avgLatencyMs : 0;
            if (Array.isArray(payload.results)) {
              completedState.results = payload.results as EvalCaseResult[];
            }
          } else if (event === 'eval.error') {
            completedState.error =
              typeof payload.message === 'string' ? payload.message : '批量评测失败';
          }
        },
        controller.signal
      );

      if (completedState.error) {
        throw new Error(completedState.error);
      }

      if (completedState.results.length > 0) {
        const saved = await onCreateEvalRun({
          suiteId: selectedSuite.id,
          suiteName: selectedSuite.name,
          agentId: effectiveAgent.id,
          agentName: effectiveAgent.name,
          model: effectiveAgent.model,
          totalCases: completedState.totalCases || completedState.results.length,
          passedCases: completedState.passedCases,
          passRate: completedState.passRate,
          avgLatencyMs: completedState.avgLatencyMs,
          results: completedState.results,
        });
        setActiveEvalRunId(saved.id);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setRunError('已手动停止本轮回归评测。');
      } else {
        setRunError(err instanceof Error ? err.message : '执行回归评测失败');
      }
    } finally {
      setRunning(false);
      setRunningIdx(-1);
      abortRef.current = null;
    }
  };

  if (agents.length === 0) {
    return (
      <div className="p-8 max-w-2xl mx-auto">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            请先创建一个 Agent
          </h3>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            评测集用于批量回归测试 Agent 的回答准确率与稳定性，请先前往「我的 Agent」创建或导入模板。
          </p>
          <button
            type="button"
            onClick={onGoToAgents}
            className="mt-5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
          >
            前往我的 Agent
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-4rem)] flex flex-col lg:flex-row overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* Left Eval Suites List */}
      <aside className="w-full lg:w-72 xl:w-80 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col shrink-0">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              共 {suites.length} 个评测集
            </span>
            <button
              type="button"
              onClick={openCreateSuite}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新建评测集</span>
            </button>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleJsonFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3 h-3" />
              <span>导入 JSON</span>
            </button>
            <button
              type="button"
              disabled={suites.length === 0}
              onClick={onExportSuites}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 transition-colors whitespace-nowrap"
            >
              <FileJson className="w-3 h-3" />
              <span>导出 JSON</span>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 max-h-48 lg:max-h-none">
          {loading ? (
            <div className="p-4 space-y-2.5">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className="h-14 bg-slate-100 dark:bg-slate-800 rounded-lg animate-pulse"
                />
              ))}
            </div>
          ) : suites.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              暂无评测集。点击上方新建，或直接导入示例回归集开始批量验证。
            </div>
          ) : (
            suites.map((suite) => {
              const active = selectedSuite?.id === suite.id;
              const latestRun = evalRuns.find((r) => r.suiteId === suite.id);
              return (
                <button
                  key={suite.id}
                  type="button"
                  onClick={() => {
                    setSelectedSuiteId(suite.id);
                    setActiveEvalRunId(null);
                    setCompareBaseId('');
                    setCompareTargetId('');
                    setDetailTab('single');
                    setRunError('');
                  }}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    active
                      ? 'bg-blue-50/70 dark:bg-blue-950/50'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {suite.name}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                    {suite.cases.length} 条用例
                    {latestRun ? ` · 最近通过率 ${latestRun.passRate}%` : ' · 尚未运行'}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6 lg:p-8">
        {!selectedSuite ? (
          <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center max-w-lg mx-auto">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              用回归评测集验证每一次提示词改动
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              维护一组固定的输入问题、期望关键词与模型评分标准。每次迭代提示词或切换模型后，一键批量运行并对比通过率与延迟变化。
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void handleCreateStarterSuite()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>一键创建示例评测集</span>
              </button>
              <button
                type="button"
                onClick={openCreateSuite}
                className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                从空白创建
              </button>
            </div>
          </div>
        ) : (
          <div className="max-w-5xl mx-auto space-y-6">
            {/* Suite Header & Runner Control */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {selectedSuite.name}
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {selectedSuite.description ||
                      '对当前评测集中的所有用例顺序执行真实 Agent 调用，并按关键词与评分标准自动判分。'}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {confirmDeleteId === selectedSuite.id ? (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          const id = selectedSuite.id;
                          setConfirmDeleteId(null);
                          await onDeleteSuite(id);
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 rounded-md hover:bg-red-100 dark:hover:bg-red-900/60 whitespace-nowrap"
                      >
                        确认删除
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditSuite(selectedSuite)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>编辑用例</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(selectedSuite.id)}
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md"
                        aria-label="删除评测集"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    被测 Agent
                  </label>
                  <select
                    value={effectiveAgent?.id || ''}
                    onChange={(e) => setTargetAgentId(e.target.value)}
                    disabled={running}
                    className="px-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}（{a.model === 'gemini-helium' ? 'Helium' : 'Flash Lite'}）
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    共 {selectedSuite.cases.length} 条测试用例
                  </span>
                  <div className="inline-flex items-center gap-1.5 pl-2 border-l border-slate-200 dark:border-slate-700">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <select
                      value={judgeMode}
                      disabled={running}
                      onChange={(e) =>
                        handleJudgeModeChange(e.target.value as 'hybrid' | 'ai' | 'keyword')
                      }
                      aria-label="评分模式"
                      className="px-2.5 py-1 text-xs bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 rounded-md text-indigo-800 dark:text-indigo-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    >
                      <option value="hybrid">AI 语义 + 关键词（推荐）</option>
                      <option value="ai">仅 AI 语义评分（Judge）</option>
                      <option value="keyword">仅关键词匹配</option>
                    </select>
                  </div>
                </div>

                {running ? (
                  <button
                    type="button"
                    onClick={handleStopEval}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-lg hover:bg-red-100 dark:hover:bg-red-900/60 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>
                      停止评测 ({liveResults.length}/{selectedSuite.cases.length})
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!effectiveAgent || selectedSuite.cases.length === 0}
                    onClick={() => void handleRunEval()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Play className="w-4 h-4" />
                    <span>运行回归评测</span>
                  </button>
                )}
              </div>
            </div>

            {runError && (
              <div className="p-4 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-xl">
                {runError}
              </div>
            )}

            {/* Historical Comparison Table */}
            {suiteRuns.length > 0 && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      历史回归记录
                    </h3>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      共 {suiteRuns.length} 次
                    </span>
                  </div>
                  {suiteRuns.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => {
                        setDetailTab('compare');
                        if (!compareBaseId && suiteRuns[1]) setCompareBaseId(suiteRuns[1].id);
                        if (!compareTargetId && suiteRuns[0]) setCompareTargetId(suiteRuns[0].id);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors"
                    >
                      <GitCompare className="w-3.5 h-3.5" />
                      <span>逐条对比两次运行</span>
                    </button>
                  )}
                </div>
                {trendData.length >= 2 && (
                  <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/20">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        通过率与平均耗时趋势（最近 {trendData.length} 次）
                      </span>
                      <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-0.5 rounded bg-blue-600 dark:bg-blue-400 inline-block" />
                          通过率 (%)
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-xs bg-amber-400/75 dark:bg-amber-400/60 inline-block" />
                          平均耗时 (ms)
                        </span>
                      </div>
                    </div>
                    <div className="h-48 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={trendData} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={isDarkDom ? '#334155' : '#e2e8f0'}
                            vertical={false}
                          />
                          <XAxis
                            dataKey="shortLabel"
                            tick={{ fontSize: 11, fill: isDarkDom ? '#94a3b8' : '#64748b' }}
                            tickLine={false}
                            axisLine={{ stroke: isDarkDom ? '#334155' : '#e2e8f0' }}
                          />
                          <YAxis
                            yAxisId="rate"
                            domain={[0, 100]}
                            tickFormatter={(v) => `${v}%`}
                            tick={{ fontSize: 11, fill: isDarkDom ? '#94a3b8' : '#64748b' }}
                            tickLine={false}
                            axisLine={false}
                          />
                          <YAxis
                            yAxisId="lat"
                            orientation="right"
                            tickFormatter={(v) => `${v}`}
                            tick={{ fontSize: 11, fill: isDarkDom ? '#94a3b8' : '#64748b' }}
                            tickLine={false}
                            axisLine={false}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: isDarkDom ? '#0f172a' : '#1e293b',
                              border: isDarkDom ? '1px solid #334155' : 'none',
                              borderRadius: '8px',
                              fontSize: '12px',
                              color: '#f8fafc',
                            }}
                            labelFormatter={(_, payload) => {
                              const row = payload?.[0]?.payload as { label?: string; agentName?: string } | undefined;
                              return row ? `${row.label} · ${row.agentName || ''}` : '';
                            }}
                            formatter={(value: unknown, name: unknown) => {
                              if (name === 'passRate') return [`${value}%`, '通过率'];
                              return [`${value} ms`, '平均耗时'];
                            }}
                          />
                          <Bar
                            yAxisId="lat"
                            dataKey="avgLatencyMs"
                            fill={isDarkDom ? 'rgba(251, 191, 36, 0.45)' : 'rgba(245, 158, 11, 0.45)'}
                            radius={[4, 4, 0, 0]}
                            maxBarSize={28}
                          />
                          <Line
                            yAxisId="rate"
                            type="monotone"
                            dataKey="passRate"
                            stroke={isDarkDom ? '#60a5fa' : '#1d4ed8'}
                            strokeWidth={2}
                            dot={{ r: 3, fill: isDarkDom ? '#60a5fa' : '#1d4ed8' }}
                            activeDot={{ r: 5 }}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <th className="text-left px-4 py-2.5 whitespace-nowrap">评测时间</th>
                        <th className="text-left px-4 py-2.5 whitespace-nowrap">Agent</th>
                        <th className="text-left px-4 py-2.5 whitespace-nowrap">模型</th>
                        <th className="text-right px-4 py-2.5 whitespace-nowrap">通过数</th>
                        <th className="text-right px-4 py-2.5 whitespace-nowrap">通过率</th>
                        <th className="text-right px-4 py-2.5 whitespace-nowrap">平均耗时</th>
                        <th className="text-right px-4 py-2.5 whitespace-nowrap">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {suiteRuns.map((run) => {
                        const isSelected =
                          !running && detailTab === 'single' && inspectedRun?.id === run.id;
                        return (
                          <tr
                            key={run.id}
                            onClick={() => {
                              setActiveEvalRunId(run.id);
                              setDetailTab('single');
                            }}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-blue-50/50 dark:bg-blue-950/40'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                            }`}
                          >
                            <td className="px-4 py-2.5 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              {formatTime(run.createdAt)}
                            </td>
                            <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {run.agentName}
                            </td>
                            <td className="px-4 py-2.5 text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {run.model}
                            </td>
                            <td className="px-4 py-2.5 text-right text-xs font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                              {run.passedCases} / {run.totalCases}
                            </td>
                            <td className="px-4 py-2.5 text-right text-xs font-mono font-semibold tabular-nums">
                              <span
                                className={
                                  run.passRate >= 80
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : run.passRate >= 50
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-red-700 dark:text-red-400'
                                }
                              >
                                {run.passRate}%
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right text-xs font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                              {run.avgLatencyMs} ms
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void onDeleteEvalRun(run.id);
                                }}
                                aria-label="删除评测记录"
                                className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Mode Switch: Single Run Details vs Run A vs Run B Comparison */}
            {!running && suiteRuns.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setDetailTab('single')}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      detailTab === 'single'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    单次明细
                  </button>
                  <button
                    type="button"
                    disabled={suiteRuns.length < 2}
                    onClick={() => {
                      setDetailTab('compare');
                      if (!compareBaseId && suiteRuns[1]) setCompareBaseId(suiteRuns[1].id);
                      if (!compareTargetId && suiteRuns[0]) setCompareTargetId(suiteRuns[0].id);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                      detailTab === 'compare'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <GitCompare className="w-3.5 h-3.5" />
                    <span>运行对比</span>
                  </button>
                </div>
                {suiteRuns.length < 2 && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    再运行一次评测即可开启两次运行逐条对比与回归高亮
                  </span>
                )}
              </div>
            )}

            {/* Comparison View */}
            {!running && detailTab === 'compare' && suiteRuns.length >= 2 && comparison && compareBaseRun && compareTargetRun ? (
              <div className="space-y-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-end">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                        基准运行 A（旧版）
                      </label>
                      <select
                        value={compareBaseRun.id}
                        onChange={(e) => setCompareBaseId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        {suiteRuns.map((r) => (
                          <option key={r.id} value={r.id}>
                            {formatTime(r.createdAt)} · {r.agentName}（{r.passRate}% / {r.avgLatencyMs}ms）
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="hidden md:flex items-center justify-center pb-2 text-slate-400">
                      <ArrowRight className="w-4 h-4" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                        对比运行 B（新版）
                      </label>
                      <select
                        value={compareTargetRun.id}
                        onChange={(e) => setCompareTargetId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        {suiteRuns.map((r) => (
                          <option key={r.id} value={r.id}>
                            {formatTime(r.createdAt)} · {r.agentName}（{r.passRate}% / {r.avgLatencyMs}ms）
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
                    <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-xs text-slate-500 dark:text-slate-400">通过率变化</div>
                      <div
                        className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                          comparison.passRateDelta > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : comparison.passRateDelta < 0
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {comparison.passRateDelta > 0 ? `+${comparison.passRateDelta}` : comparison.passRateDelta}%
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {compareBaseRun.passRate}% → {compareTargetRun.passRate}%
                      </div>
                    </div>

                    <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-xs text-slate-500 dark:text-slate-400">平均耗时变化</div>
                      <div
                        className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                          comparison.latencyDelta < 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : comparison.latencyDelta > 0
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {comparison.latencyDelta > 0 ? `+${comparison.latencyDelta}` : comparison.latencyDelta} ms
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {compareBaseRun.avgLatencyMs} → {compareTargetRun.avgLatencyMs} ms
                      </div>
                    </div>

                    <div className="p-3.5 rounded-lg bg-red-50/70 dark:bg-red-950/35 border border-red-200 dark:border-red-900/70">
                      <div className="text-xs text-red-700 dark:text-red-300">回归数（PASS→FAIL）</div>
                      <div className="mt-1 text-lg font-bold font-mono tabular-nums text-red-700 dark:text-red-300">
                        {comparison.regressions}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/70">
                      <div className="text-xs text-emerald-700 dark:text-emerald-300">修复数（FAIL→PASS）</div>
                      <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                        {comparison.fixed}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {(
                      [
                        { id: 'all', label: `全部 (${comparison.rows.length})` },
                        { id: 'regressions', label: `仅看回归 (${comparison.regressions})` },
                        { id: 'changed', label: '仅看变化' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setCompareFilter(opt.id)}
                        className={`px-3 py-1 text-xs font-medium rounded-md border transition-colors ${
                          compareFilter === opt.id
                            ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredCompareRows.length === 0 ? (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    当前筛选条件下没有匹配的对比用例。
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredCompareRows.map((row, idx) => {
                      const isRegression = row.status === 'regression';
                      const isFixed = row.status === 'fixed';
                      const scoreDelta =
                        row.base && row.target ? row.target.score - row.base.score : null;
                      const latencyDiff =
                        row.base && row.target
                          ? row.target.latencyMs - row.base.latencyMs
                          : null;

                      const statusLabel: Record<CompareStatus, { text: string; cls: string }> = {
                        regression: {
                          text: '回归 · 通过→未通过',
                          cls: 'text-red-700 dark:text-red-300',
                        },
                        fixed: {
                          text: '修复 · 未通过→通过',
                          cls: 'text-emerald-700 dark:text-emerald-300',
                        },
                        same_pass: {
                          text: '均通过',
                          cls: 'text-slate-600 dark:text-slate-400',
                        },
                        same_fail: {
                          text: '均未通过',
                          cls: 'text-amber-700 dark:text-amber-400',
                        },
                        only_a: {
                          text: '仅存在于 A',
                          cls: 'text-slate-500 dark:text-slate-400',
                        },
                        only_b: {
                          text: '仅存在于 B',
                          cls: 'text-blue-700 dark:text-blue-400',
                        },
                      };

                      return (
                        <div
                          key={row.key}
                          className={`rounded-xl border p-5 space-y-3 ${
                            isRegression
                              ? 'border-red-300 dark:border-red-800 bg-red-50/40 dark:bg-red-950/25'
                              : isFixed
                                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/25'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className={`font-semibold ${statusLabel[row.status].cls}`}>
                              {statusLabel[row.status].text}
                            </span>
                            <div className="flex items-center gap-3 font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                              {row.base && row.target && (
                                <>
                                  <span>
                                    得分 {row.base.score} → {row.target.score}
                                    {scoreDelta !== null && scoreDelta !== 0 && (
                                      <span
                                        className={`ml-1 ${
                                          scoreDelta > 0
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : 'text-red-700 dark:text-red-400'
                                        }`}
                                      >
                                        ({scoreDelta > 0 ? `+${scoreDelta}` : scoreDelta})
                                      </span>
                                    )}
                                  </span>
                                  <span>
                                    耗时 {row.base.latencyMs} → {row.target.latencyMs}ms
                                    {latencyDiff !== null && latencyDiff !== 0 && (
                                      <span
                                        className={`ml-1 ${
                                          latencyDiff < 0
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : 'text-amber-700 dark:text-amber-400'
                                        }`}
                                      >
                                        ({latencyDiff > 0 ? `+${latencyDiff}` : latencyDiff})
                                      </span>
                                    )}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                            {idx + 1}. {row.prompt}
                          </p>

                          <details className="text-xs" open={isRegression || isFixed}>
                            <summary className="cursor-pointer text-blue-700 dark:text-blue-400 hover:underline select-none">
                              并排对比 A / B 实际输出与判分说明
                            </summary>
                            <div className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-3">
                              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                                    基准 A · {compareBaseRun.agentName}
                                  </span>
                                  {row.base && (
                                    <span
                                      className={`font-mono font-semibold ${
                                        row.base.passed
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : 'text-red-700 dark:text-red-400'
                                      }`}
                                    >
                                      {row.base.passed ? '通过' : '未通过'} · {row.base.score}分
                                    </span>
                                  )}
                                </div>
                                {row.base ? (
                                  <>
                                    <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                                      判分：{row.base.reason}
                                    </p>
                                    <pre className="whitespace-pre-wrap break-words font-sans text-slate-800 dark:text-slate-200 leading-relaxed max-h-56 overflow-y-auto pt-1 border-t border-slate-200 dark:border-slate-700">
                                      {row.base.actualOutput || row.base.errorMessage || '（无输出）'}
                                    </pre>
                                  </>
                                ) : (
                                  <p className="text-slate-400">该用例未在基准运行中出现。</p>
                                )}
                              </div>

                              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                                    对比 B · {compareTargetRun.agentName}
                                  </span>
                                  {row.target && (
                                    <span
                                      className={`font-mono font-semibold ${
                                        row.target.passed
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : 'text-red-700 dark:text-red-400'
                                      }`}
                                    >
                                      {row.target.passed ? '通过' : '未通过'} · {row.target.score}分
                                    </span>
                                  )}
                                </div>
                                {row.target ? (
                                  <>
                                    <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                                      判分：{row.target.reason}
                                    </p>
                                    <pre className="whitespace-pre-wrap break-words font-sans text-slate-800 dark:text-slate-200 leading-relaxed max-h-56 overflow-y-auto pt-1 border-t border-slate-200 dark:border-slate-700">
                                      {row.target.actualOutput || row.target.errorMessage || '（无输出）'}
                                    </pre>
                                  </>
                                ) : (
                                  <p className="text-slate-400">该用例未在对比运行中出现。</p>
                                )}
                              </div>
                            </div>
                          </details>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              /* Case-by-case Progress / Detailed Results */
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {running
                      ? `正在运行第 ${Math.min(runningIdx + 1, selectedSuite.cases.length)} / ${selectedSuite.cases.length} 条用例...`
                      : inspectedRun
                        ? `评测明细 · ${inspectedRun.agentName}（${inspectedRun.passRate}% 通过）`
                        : '用例列表'}
                  </h3>
                  {!running && inspectedRun && (
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => downloadEvalReportMarkdown(inspectedRun, selectedSuite)}
                        title="将当前评测结果导出为 Markdown 归档报告"
                        className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        <span>导出 MD 报告</span>
                      </button>
                      <button
                        type="button"
                        disabled={diagnosing || inspectedRun.results.length === 0}
                        onClick={() => void handleDiagnoseRun()}
                        className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/60 border border-violet-200 dark:border-violet-900 rounded-md hover:bg-violet-100 dark:hover:bg-violet-900/60 disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        {diagnosing ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Wand2 className="w-3.5 h-3.5" />
                        )}
                        <span>{diagnosing ? 'AI 诊断中…' : 'AI 诊断并优化提示词'}</span>
                      </button>
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatTime(inspectedRun.createdAt)} · 均值 {inspectedRun.avgLatencyMs} ms
                      </span>
                    </div>
                  )}
                </div>

                {displayedResults.length > 0 ? (
                  <div className="space-y-3">
                    {displayedResults.map((rawRes, idx) => {
                      const overrideKey = inspectedRun
                        ? `${inspectedRun.id}:${rawRes.caseId}:${idx}`
                        : '';
                      const res = (overrideKey && rejudgedOverrides[overrideKey]) || rawRes;
                      const isAiJudged =
                        res.reason.includes('[AI Judge') || res.reason.includes('AI 语义');
                      const isRejudging = Boolean(overrideKey && rejudgingKey === overrideKey);
                      return (
                        <div
                          key={`${res.caseId}-${idx}`}
                          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-4">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                {res.passed ? (
                                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>通过</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 font-semibold text-red-700 dark:text-red-400">
                                    <XCircle className="w-3.5 h-3.5" />
                                    <span>未通过</span>
                                  </span>
                                )}
                                <span className="text-slate-300 dark:text-slate-600">·</span>
                                <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                                  得分 {res.score}
                                </span>
                                <span className="text-slate-300 dark:text-slate-600">·</span>
                                <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                                  {res.latencyMs} ms
                                </span>
                                {isAiJudged && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-900">
                                    <Sparkles className="w-3 h-3" />
                                    <span>AI 评分</span>
                                  </span>
                                )}
                                {overrideKey && rejudgedOverrides[overrideKey] && (
                                  <span className="text-[11px] text-amber-600 dark:text-amber-400">
                                    已重评（未覆盖历史）
                                  </span>
                                )}
                              </div>
                              <p className="mt-1.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                                {idx + 1}. {res.prompt}
                              </p>
                            </div>
                            {!running && inspectedRun && res.actualOutput.trim() && (
                              <button
                                type="button"
                                disabled={Boolean(rejudgingKey)}
                                onClick={() => void handleRejudgeCase(inspectedRun.id, idx, rawRes)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-900 rounded-md hover:bg-indigo-100 dark:hover:bg-indigo-900/50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                              >
                                {isRejudging ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                <span>{isRejudging ? '评分中…' : 'AI 重评'}</span>
                              </button>
                            )}
                          </div>

                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              判分说明：
                            </span>
                            {res.reason}
                          </p>

                          {res.expectedKeywords.length > 0 && (
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              关键词命中：{res.matchedKeywords.length}/{res.expectedKeywords.length}
                              {res.missingKeywords.length > 0 && (
                                <span className="text-red-700 dark:text-red-400 ml-2">
                                  缺失：{res.missingKeywords.join(' · ')}
                                </span>
                              )}
                            </p>
                          )}

                          <details className="text-xs">
                            <summary className="cursor-pointer text-blue-700 dark:text-blue-400 hover:underline select-none">
                              查看 Agent 实际输出
                            </summary>
                            <pre className="mt-2 p-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed font-sans max-h-64 overflow-y-auto">
                              {res.actualOutput || res.errorMessage || '（无输出）'}
                            </pre>
                          </details>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 overflow-hidden">
                    {selectedSuite.cases.map((c, idx) => (
                      <div key={c.id} className="p-4 space-y-1.5">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                          {idx + 1}. {c.prompt}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          期望关键词：
                          {c.expectedKeywords.length > 0 ? c.expectedKeywords.join(' · ') : '未设置'}
                          {c.judgeCriteria && (
                            <>
                              <span className="mx-1.5">·</span>
                              <span>评分标准：{c.judgeCriteria}</span>
                            </>
                          )}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Suite Editor Slide-over Drawer */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/30 dark:bg-black/60 backdrop-blur-[1px]"
            onClick={() => setEditorOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-full max-w-2xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col z-10 shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {editingSuite ? '编辑评测集' : '新建评测集'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  最多支持 25 条测试用例，支持关键词确定性校验 + 模型 Rubric 自动评分。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="关闭"
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSuite} className="flex-1 overflow-y-auto px-6 py-6 space-y-5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  评测集名称 <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  maxLength={LIMITS.EVAL_NAME}
                  value={suiteName}
                  onChange={(e) => setSuiteName(e.target.value)}
                  placeholder="例如：行业研究准确性回归集"
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  说明
                </label>
                <input
                  type="text"
                  maxLength={LIMITS.EVAL_DESC}
                  value={suiteDesc}
                  onChange={(e) => setSuiteDesc(e.target.value)}
                  placeholder="简要说明本评测集覆盖的能力维度"
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    测试用例 ({suiteCases.length} / 25)
                  </h3>
                  <button
                    type="button"
                    disabled={suiteCases.length >= 25}
                    onClick={() => {
                      const newId = makeCaseId();
                      setSuiteCases((prev) => [
                        ...prev,
                        { id: newId, prompt: '', expectedKeywords: [], judgeCriteria: '' },
                      ]);
                      setKeywordInputs((prev) => ({ ...prev, [newId]: '' }));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>添加用例</span>
                  </button>
                </div>

                <div className="space-y-4">
                  {suiteCases.map((c, idx) => (
                    <div
                      key={c.id}
                      className="border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-3 bg-slate-50/50 dark:bg-slate-800/40"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-mono font-semibold text-blue-700 dark:text-blue-400 tabular-nums">
                          用例 {String(idx + 1).padStart(2, '0')}
                        </span>
                        <button
                          type="button"
                          disabled={suiteCases.length <= 1}
                          onClick={() =>
                            setSuiteCases((prev) => prev.filter((item) => item.id !== c.id))
                          }
                          aria-label="删除用例"
                          className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 disabled:opacity-30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div>
                        <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                          测试问题 <span className="text-red-600">*</span>
                        </label>
                        <textarea
                          rows={2}
                          value={c.prompt}
                          onChange={(e) =>
                            setSuiteCases((prev) =>
                              prev.map((item) =>
                                item.id === c.id ? { ...item, prompt: e.target.value } : item
                              )
                            )
                          }
                          placeholder="输入发送给 Agent 的测试问题..."
                          className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 resize-y"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                            期望关键词（逗号分隔）
                          </label>
                          <input
                            type="text"
                            value={keywordInputs[c.id] ?? c.expectedKeywords.join(', ')}
                            onChange={(e) =>
                              setKeywordInputs((prev) => ({
                                ...prev,
                                [c.id]: e.target.value,
                              }))
                            }
                            placeholder="例如：结论，风险，149.7"
                            className="w-full px-3 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                            评分标准 Rubric（可选）
                          </label>
                          <input
                            type="text"
                            value={c.judgeCriteria}
                            onChange={(e) =>
                              setSuiteCases((prev) =>
                                prev.map((item) =>
                                  item.id === c.id
                                    ? { ...item, judgeCriteria: e.target.value }
                                    : item
                                )
                              )
                            }
                            placeholder="例如：需分点说明且不编造数字"
                            className="w-full px-3 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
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
                onClick={() => setEditorOpen(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                取消
              </button>
              <button
                type="button"
                disabled={savingSuite}
                onClick={handleSaveSuite}
                className="px-5 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
              >
                {savingSuite ? '保存中...' : '保存评测集'}
              </button>
            </div>
          </aside>
        </div>
      )}
      {/* AI Diagnosis & Prompt Optimization Lab Drawer */}
      {diagnosisOpen && diagnosisResult && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/35 dark:bg-black/65 backdrop-blur-[1px]"
            onClick={() => setDiagnosisOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-full max-w-4xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col z-10 shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Wand2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                  <span>Prompt 调优实验室 · {diagnosisResult.agentName}</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  基于 {diagnosisResult.caseCount} 条代表性评测结果诊断短板，应用时将自动保存旧版本快照便于回滚。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDiagnosisOpen(false)}
                aria-label="关闭诊断面板"
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <div className="p-4 rounded-xl bg-violet-50/70 dark:bg-violet-950/35 border border-violet-200 dark:border-violet-900 space-y-3">
                <p className="text-sm font-medium text-violet-950 dark:text-violet-100">
                  诊断结论：{diagnosisResult.summary}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  {diagnosisResult.rootCauses.length > 0 && (
                    <div className="space-y-1">
                      <div className="font-semibold text-violet-800 dark:text-violet-300">
                        定位到的根因
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-200 leading-relaxed">
                        {diagnosisResult.rootCauses.map((rc, i) => (
                          <li key={i}>{rc}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {diagnosisResult.keyChanges.length > 0 && (
                    <div className="space-y-1">
                      <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                        核心改动点
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-200 leading-relaxed">
                        {diagnosisResult.keyChanges.map((kc, i) => (
                          <li key={i}>{kc}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="flex flex-col space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      当前原版提示词
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {diagnosisResult.originalPrompt.length} 字
                    </span>
                  </div>
                  <pre className="flex-1 min-h-[260px] max-h-[420px] overflow-y-auto p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words font-sans leading-relaxed">
                    {diagnosisResult.originalPrompt || '（当前未设置系统提示词）'}
                  </pre>
                </div>

                <div className="flex flex-col space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-violet-700 dark:text-violet-300">
                      AI 建议优化版（可直接微调）
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {diagnosisResult.suggestedPrompt.length} 字
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(diagnosisResult.suggestedPrompt);
                            setCopiedSuggested(true);
                            setTimeout(() => setCopiedSuggested(false), 1500);
                          } catch {
                            // ignore
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                      >
                        {copiedSuggested ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedSuggested ? '已复制' : '复制'}</span>
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={diagnosisResult.suggestedPrompt}
                    onChange={(e) =>
                      setDiagnosisResult((prev) =>
                        prev ? { ...prev, suggestedPrompt: e.target.value } : prev
                      )
                    }
                    className="flex-1 min-h-[260px] max-h-[420px] p-3.5 rounded-xl bg-white dark:bg-slate-900 border-2 border-violet-200 dark:border-violet-800 text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-violet-500/20 resize-y"
                  />
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                应用后将自动归档原提示词为新版本快照，随后可再次运行回归评测验证通过率提升。
              </p>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setDiagnosisOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  取消
                </button>
                {onApplyAgentPrompt && (
                  <button
                    type="button"
                    disabled={applyingPrompt || !diagnosisResult.suggestedPrompt.trim()}
                    onClick={() => void handleApplyDiagnosisPrompt()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-violet-700 rounded-lg hover:bg-violet-800 disabled:opacity-50 transition-colors"
                  >
                    {applyingPrompt ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>{applyingPrompt ? '应用中…' : '一键应用到 Agent'}</span>
                  </button>
                )}
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
