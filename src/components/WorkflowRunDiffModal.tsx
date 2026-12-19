import { useMemo, useState } from 'react';
import { ArrowLeftRight, X } from 'lucide-react';
import { WorkflowRunRecord } from '../types/agent';
import { computeLineDiff } from '../lib/textDiff';
import { getMillis } from '../lib/firestoreService';

interface WorkflowRunDiffModalProps {
  open: boolean;
  onClose: () => void;
  runA: WorkflowRunRecord | null;
  runB: WorkflowRunRecord | null;
  onSwap: () => void;
}

function formatRunTime(run: WorkflowRunRecord): string {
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

function buildFinalOutput(run: WorkflowRunRecord): string {
  const doneSteps = (run.steps || []).filter((s) => s.status === 'done' && s.outputText);
  if (doneSteps.length > 0) {
    return doneSteps[doneSteps.length - 1].outputText;
  }
  return run.finalOutputPreview || run.errorMessage || '';
}

export function WorkflowRunDiffModal({
  open,
  onClose,
  runA,
  runB,
  onSwap,
}: WorkflowRunDiffModalProps) {
  const [mode, setMode] = useState<'final' | 'step'>('final');
  const [selectedStepKey, setSelectedStepKey] = useState<string>('');

  const stepOptions = useMemo(() => {
    if (!runA || !runB) return [];
    const seen = new Map<string, string>();
    for (const s of [...(runA.steps || []), ...(runB.steps || [])]) {
      const key = s.label || `步骤 ${s.stepIndex + 1}`;
      if (!seen.has(key)) seen.set(key, key);
    }
    return Array.from(seen.keys());
  }, [runA, runB]);

  const activeStepKey =
    selectedStepKey && stepOptions.includes(selectedStepKey)
      ? selectedStepKey
      : stepOptions[0] || '';

  const { leftText, rightText } = useMemo(() => {
    if (!runA || !runB) return { leftText: '', rightText: '' };
    if (mode === 'final') {
      return { leftText: buildFinalOutput(runA), rightText: buildFinalOutput(runB) };
    }
    const stepA = (runA.steps || []).find(
      (s) => (s.label || `步骤 ${s.stepIndex + 1}`) === activeStepKey
    );
    const stepB = (runB.steps || []).find(
      (s) => (s.label || `步骤 ${s.stepIndex + 1}`) === activeStepKey
    );
    return {
      leftText: stepA?.outputText || '（本次运行无该步骤输出）',
      rightText: stepB?.outputText || '（本次运行无该步骤输出）',
    };
  }, [runA, runB, mode, activeStepKey]);

  const diff = useMemo(() => computeLineDiff(leftText, rightText), [leftText, rightText]);

  if (!open || !runA || !runB) return null;

  const latencyDelta = runB.totalLatencyMs - runA.totalLatencyMs;
  const deltaText =
    latencyDelta === 0
      ? '耗时持平'
      : latencyDelta > 0
        ? `+${(latencyDelta / 1000).toFixed(2)}s`
        : `${(latencyDelta / 1000).toFixed(2)}s`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/45 dark:bg-black/70 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-6xl max-h-[88vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              工作流历史运行并排 Diff 对比
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
              +{diff.added} 行新增 · -{diff.removed} 行删除 · 耗时变化{' '}
              <span
                className={
                  latencyDelta > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : latencyDelta < 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : ''
                }
              >
                {deltaText}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setMode('final')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  mode === 'final'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                最终输出
              </button>
              <button
                type="button"
                onClick={() => setMode('step')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  mode === 'step'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                按步骤
              </button>
            </div>
            <button
              type="button"
              onClick={onSwap}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>互换 A/B</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭对比窗口"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Meta strip */}
        <div className="grid grid-cols-1 md:grid-cols-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-xs shrink-0">
          <div className="px-4 py-2.5 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
              基准 A · {formatRunTime(runA)}
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
              {runA.status === 'success' ? '成功' : '失败'} · {(runA.totalLatencyMs / 1000).toFixed(2)}s
            </span>
          </div>
          <div className="px-4 py-2.5 flex items-center justify-between gap-2">
            <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
              对比 B · {formatRunTime(runB)}
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
              {runB.status === 'success' ? '成功' : '失败'} · {(runB.totalLatencyMs / 1000).toFixed(2)}s
            </span>
          </div>
        </div>

        {mode === 'step' && stepOptions.length > 0 && (
          <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto shrink-0 bg-white dark:bg-slate-900">
            {stepOptions.map((label) => (
              <button
                key={label}
                type="button"
                onClick={() => setSelectedStepKey(label)}
                className={`px-2.5 py-1 text-xs rounded-md whitespace-nowrap transition-colors ${
                  activeStepKey === label
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Diff Body */}
        <div className="flex-1 overflow-auto font-mono text-xs leading-6 bg-white dark:bg-slate-950">
          {diff.added === 0 && diff.removed === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400 font-sans">
              两次运行的输出内容完全一致，没有文本差异。
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-900/60 min-w-[640px]">
              {diff.lines.map((line, idx) => (
                <div
                  key={idx}
                  className={`flex items-start ${
                    line.type === 'add'
                      ? 'bg-emerald-50/90 dark:bg-emerald-950/35 text-emerald-950 dark:text-emerald-200'
                      : line.type === 'remove'
                        ? 'bg-red-50/90 dark:bg-red-950/35 text-red-950 dark:text-red-200'
                        : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="w-10 px-2 py-0.5 text-right text-[10px] text-slate-400 dark:text-slate-500 select-none shrink-0 tabular-nums">
                    {line.oldLine ?? ''}
                  </span>
                  <span className="w-10 px-2 py-0.5 text-right text-[10px] text-slate-400 dark:text-slate-500 select-none shrink-0 border-r border-slate-200/70 dark:border-slate-800 tabular-nums">
                    {line.newLine ?? ''}
                  </span>
                  <span className="w-6 py-0.5 text-center select-none shrink-0 font-bold opacity-80">
                    {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                  </span>
                  <pre className="flex-1 py-0.5 pr-4 whitespace-pre-wrap break-words font-mono">
                    {line.text || ' '}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
