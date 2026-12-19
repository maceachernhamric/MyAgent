import { useRef, useState } from 'react';
import { CheckCircle2, Download, Loader2, Play, Square, X, XCircle } from 'lucide-react';
import { consumeSsePost } from '../lib/sse';
import type { WorkflowEdge } from '../types/agent';

export interface BatchPreparedStep {
  id: string;
  label: string;
  agentName: string;
  model: string;
  thinkingLevel: string;
  systemInstruction: string;
  enabledTools: string[];
  customTools: unknown[];
  knowledgeDocs: Array<{ id: string; title: string; content: string }>;
  instructionTemplate: string;
}

interface BatchTaskRow {
  id: string;
  prompt: string;
  status: 'pending' | 'running' | 'done' | 'error';
  output: string;
  errorMessage: string;
  latencyMs: number;
}

interface WorkflowBatchModalProps {
  open: boolean;
  onClose: () => void;
  workflowName: string;
  preparedSteps: BatchPreparedStep[];
  edges: WorkflowEdge[];
}

function escapeCsvCell(value: string | number): string {
  const s = String(value ?? '').replace(/\r\n/g, '\n');
  if (/[",\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function WorkflowBatchModal({
  open,
  onClose,
  workflowName,
  preparedSteps,
  edges,
}: WorkflowBatchModalProps) {
  const [rawTasks, setRawTasks] = useState(
    '分析 2026 年企业级 AI Agent 落地趋势\n总结多智能体协作在研发提效中的 3 个关键场景\n给出中小企业上线 AI 客服的成本控制建议'
  );
  const [rows, setRows] = useState<BatchTaskRow[]>([]);
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  if (!open) return null;

  const taskLines = rawTasks
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 30);

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleStart = async () => {
    if (running || taskLines.length === 0 || preparedSteps.length === 0) return;
    const initialRows: BatchTaskRow[] = taskLines.map((prompt, idx) => ({
      id: `batch_${Date.now()}_${idx}`,
      prompt,
      status: 'pending',
      output: '',
      errorMessage: '',
      latencyMs: 0,
    }));
    setRows(initialRows);
    setRunning(true);

    const controller = new AbortController();
    abortRef.current = controller;

    for (let i = 0; i < initialRows.length; i++) {
      if (controller.signal.aborted) break;
      const row = initialRows[i];
      const startedAt = Date.now();
      setRows((prev) =>
        prev.map((item, idx) => (idx === i ? { ...item, status: 'running' } : item))
      );

      let finalOutput = '';
      let streamErr = '';
      let latencyMs = 0;

      try {
        await consumeSsePost(
          '/api/workflow/run',
          {
            input: row.prompt,
            steps: preparedSteps,
            edges,
          },
          ({ event, data }) => {
            const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
            if (event === 'workflow.complete') {
              finalOutput = typeof payload.finalOutput === 'string' ? payload.finalOutput : '';
              latencyMs =
                typeof payload.totalLatencyMs === 'number'
                  ? payload.totalLatencyMs
                  : Date.now() - startedAt;
            } else if (event === 'workflow.error') {
              streamErr = typeof payload.message === 'string' ? payload.message : '执行失败';
            }
          },
          controller.signal
        );

        if (streamErr) {
          setRows((prev) =>
            prev.map((item, idx) =>
              idx === i
                ? {
                    ...item,
                    status: 'error',
                    errorMessage: streamErr,
                    latencyMs: latencyMs || Date.now() - startedAt,
                  }
                : item
            )
          );
        } else {
          setRows((prev) =>
            prev.map((item, idx) =>
              idx === i
                ? {
                    ...item,
                    status: 'done',
                    output: finalOutput,
                    latencyMs: latencyMs || Date.now() - startedAt,
                  }
                : item
            )
          );
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setRows((prev) =>
            prev.map((item, idx) =>
              idx === i
                ? {
                    ...item,
                    status: 'error',
                    errorMessage: '已手动停止',
                    latencyMs: Date.now() - startedAt,
                  }
                : item
            )
          );
          break;
        }
        setRows((prev) =>
          prev.map((item, idx) =>
            idx === i
              ? {
                  ...item,
                  status: 'error',
                  errorMessage: err instanceof Error ? err.message : '请求失败',
                  latencyMs: Date.now() - startedAt,
                }
              : item
          )
        );
      }
    }

    setRunning(false);
    abortRef.current = null;
  };

  const handleExportCsv = () => {
    if (rows.length === 0) return;
    const headers = ['序号', '状态', '输入任务', '耗时(ms)', '输出结果', '错误信息'];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map((r, idx) =>
        [
          idx + 1,
          r.status === 'done'
            ? '成功'
            : r.status === 'error'
              ? '失败'
              : r.status === 'running'
                ? '执行中'
                : '待执行',
          r.prompt,
          r.latencyMs,
          r.output,
          r.errorMessage,
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const bom = '\uFEFF';
    const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = workflowName.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]+/g, '-').slice(0, 40);
    a.href = url;
    a.download = `batch-${safeName || 'workflow'}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const doneCount = rows.filter((r) => r.status === 'done').length;
  const errCount = rows.filter((r) => r.status === 'error').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/45 dark:bg-black/70 backdrop-blur-[1px]"
        onClick={() => {
          if (!running) onClose();
        }}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-4xl max-h-[86vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              工作流多任务批量执行 · {workflowName}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              每行输入一条任务（最多 30 条），串行执行并支持一键导出汇总 CSV 报表
            </p>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            aria-label="关闭批量执行弹窗"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                任务列表（共识别 {taskLines.length} 条）
              </span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                每行一条任务，空行自动忽略
              </span>
            </div>
            <textarea
              rows={5}
              disabled={running}
              value={rawTasks}
              onChange={(e) => setRawTasks(e.target.value)}
              placeholder="每行输入一条待执行的任务..."
              className="w-full px-3 py-2.5 text-xs leading-relaxed bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:opacity-60"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {running ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-lg hover:bg-red-100 dark:hover:bg-red-900/60"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>停止批量执行</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={taskLines.length === 0 || preparedSteps.length === 0}
                  onClick={() => void handleStart()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>开始批量执行 ({taskLines.length})</span>
                </button>
              )}
              {rows.length > 0 && (
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  成功 {doneCount} · 失败 {errCount} · 总计 {rows.length}
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={rows.length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45"
            >
              <Download className="w-3.5 h-3.5" />
              <span>导出汇总 CSV</span>
            </button>
          </div>

          {rows.length > 0 && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 font-medium">
                      <th className="text-left px-3 py-2 whitespace-nowrap">#</th>
                      <th className="text-left px-3 py-2 whitespace-nowrap">状态</th>
                      <th className="text-left px-3 py-2">输入任务</th>
                      <th className="text-left px-3 py-2">结果摘要</th>
                      <th className="text-right px-3 py-2 whitespace-nowrap">耗时</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {rows.map((r, idx) => (
                      <tr key={r.id} className="align-top">
                        <td className="px-3 py-2.5 font-mono text-slate-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {r.status === 'done' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              成功
                            </span>
                          ) : r.status === 'error' ? (
                            <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-medium">
                              <XCircle className="w-3.5 h-3.5" />
                              失败
                            </span>
                          ) : r.status === 'running' ? (
                            <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 font-medium">
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              执行中
                            </span>
                          ) : (
                            <span className="text-slate-400">待执行</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-800 dark:text-slate-200 max-w-[200px]">
                          {r.prompt}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 max-w-md whitespace-pre-wrap break-words">
                          {r.status === 'error'
                            ? r.errorMessage
                            : r.output
                              ? r.output.length > 260
                                ? `${r.output.slice(0, 260)}…`
                                : r.output
                              : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                          {r.latencyMs > 0 ? `${(r.latencyMs / 1000).toFixed(1)}s` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
