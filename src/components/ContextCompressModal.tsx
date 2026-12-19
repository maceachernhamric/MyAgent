import { useMemo, useState } from 'react';
import { Loader2, Minimize2, RotateCcw, Sparkles, X } from 'lucide-react';
import type { ChatMessage } from '../types/agent';
import { estimateTextTokens, formatTokenCount } from '../lib/tokenCost';
import { consumeSsePost } from '../lib/sse';

export interface ContextCompressionState {
  summary: string;
  keepLastMessages: number;
  compressedMsgCount: number;
  updatedAt: string;
}

export function getContextCompressionStorageKey(convId: string): string {
  return `lingshu-ctx-summary-${convId}`;
}

export function loadContextCompression(convId: string | null): ContextCompressionState | null {
  if (!convId) return null;
  try {
    const raw = window.localStorage.getItem(getContextCompressionStorageKey(convId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ContextCompressionState>;
    if (!parsed.summary || typeof parsed.summary !== 'string') return null;
    return {
      summary: parsed.summary,
      keepLastMessages:
        typeof parsed.keepLastMessages === 'number' && parsed.keepLastMessages >= 2
          ? parsed.keepLastMessages
          : 4,
      compressedMsgCount:
        typeof parsed.compressedMsgCount === 'number' ? parsed.compressedMsgCount : 0,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return null;
  }
}

export function saveContextCompression(
  convId: string | null,
  state: ContextCompressionState | null
): void {
  if (!convId) return;
  try {
    const key = getContextCompressionStorageKey(convId);
    if (!state) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(state));
    }
  } catch {
    // ignore storage issues
  }
}

function buildLocalExtractiveSummary(olderMessages: ChatMessage[]): string {
  const bullets: string[] = [];
  for (const m of olderMessages.slice(0, 12)) {
    const clean = m.content.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const roleLabel = m.role === 'user' ? '用户需求' : '助手结论';
    const snippet = clean.length > 90 ? `${clean.slice(0, 90)}…` : clean;
    bullets.push(`- ${roleLabel}：${snippet}`);
  }
  return bullets.length > 0
    ? `【历史对话压缩摘要】\n${bullets.join('\n')}`
    : '';
}

interface ContextCompressModalProps {
  open: boolean;
  onClose: () => void;
  messages: ChatMessage[];
  model: string;
  current: ContextCompressionState | null;
  onApply: (next: ContextCompressionState | null) => void;
}

export function ContextCompressModal({
  open,
  onClose,
  messages,
  model,
  current,
  onApply,
}: ContextCompressModalProps) {
  const [keepLastTurns, setKeepLastTurns] = useState(
    current ? Math.max(1, Math.round(current.keepLastMessages / 2)) : 2
  );
  const [draftSummary, setDraftSummary] = useState(current?.summary || '');
  const [compressing, setCompressing] = useState(false);
  const [notice, setNotice] = useState('');

  const keepMsgCount = keepLastTurns * 2;
  const olderMessages = useMemo(
    () => (messages.length > keepMsgCount ? messages.slice(0, messages.length - keepMsgCount) : []),
    [messages, keepMsgCount]
  );
  const recentMessages = useMemo(
    () => messages.slice(Math.max(0, messages.length - keepMsgCount)),
    [messages, keepMsgCount]
  );

  const totalTokens = useMemo(
    () => messages.reduce((sum, m) => sum + estimateTextTokens(m.content), 0),
    [messages]
  );
  const recentTokens = useMemo(
    () => recentMessages.reduce((sum, m) => sum + estimateTextTokens(m.content), 0),
    [recentMessages]
  );
  const summaryTokens = estimateTextTokens(draftSummary);
  const projectedTokens = recentTokens + summaryTokens;
  const savedPct =
    totalTokens > 0 && draftSummary.trim()
      ? Math.max(0, Math.round(((totalTokens - projectedTokens) / totalTokens) * 100))
      : 0;

  if (!open) return null;

  const handleAiCompress = async () => {
    if (olderMessages.length === 0 || compressing) return;
    setCompressing(true);
    setNotice('');

    const transcript = olderMessages
      .map((m) => `${m.role === 'user' ? '用户' : '助手'}：${m.content.slice(0, 800)}`)
      .join('\n\n')
      .slice(0, 12000);

    let generated = '';
    try {
      await consumeSsePost(
        '/api/agent/stream',
        {
          model: model === 'gemini-3.5-flash-lite' ? model : 'gemini-3.5-flash-lite',
          thinkingLevel: 'minimal',
          systemInstruction:
            '你是上下文压缩助手。请将用户提供的历史对话压缩为简洁、高信息密度的中文要点摘要（使用短横线列表，不超过 350 字），严格保留关键目标、已确认决策、约束条件、专有名词与待办事项。不要添加寒暄或额外说明。',
          enabledTools: [],
          customTools: [],
          knowledgeDocs: [],
          history: [],
          prompt: `请压缩以下 ${olderMessages.length} 条历史消息：\n\n${transcript}`,
        },
        ({ event, data }) => {
          const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
          if (event === 'delta' && typeof payload.text === 'string') {
            generated += payload.text;
          } else if (event === 'done' && typeof payload.outputText === 'string' && !generated) {
            generated = payload.outputText;
          }
        }
      );
      if (!generated.trim()) throw new Error('empty');
      setDraftSummary(generated.trim());
      setNotice('已完成 AI 智能上下文压缩，可检查微调后应用。');
    } catch {
      const fallback = buildLocalExtractiveSummary(olderMessages);
      setDraftSummary(fallback);
      setNotice('当前模型接口不可用，已自动切换为本地要点提取压缩。');
    } finally {
      setCompressing(false);
    }
  };

  const handleApply = () => {
    const clean = draftSummary.trim();
    if (!clean) {
      onApply(null);
    } else {
      onApply({
        summary: clean,
        keepLastMessages: keepMsgCount,
        compressedMsgCount: olderMessages.length,
        updatedAt: new Date().toISOString(),
      });
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/45 dark:bg-black/70 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <Minimize2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                对话上下文压缩
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                将早期对话浓缩为记忆摘要，后续提问仅携带摘要与最近 N 轮以节省 Token 并保持聚焦
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭上下文压缩窗口"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Metrics */}
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">压缩前</div>
              <div className="mt-0.5 text-sm font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                ~{formatTokenCount(totalTokens)}
              </div>
              <div className="text-[10px] text-slate-400">{messages.length} 条消息</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">压缩后预估</div>
              <div className="mt-0.5 text-sm font-semibold font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                ~{formatTokenCount(draftSummary.trim() ? projectedTokens : totalTokens)}
              </div>
              <div className="text-[10px] text-slate-400">保留最近 {recentMessages.length} 条</div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60">
              <div className="text-[11px] text-emerald-700 dark:text-emerald-400">预计节省</div>
              <div className="mt-0.5 text-sm font-semibold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                {savedPct}%
              </div>
              <div className="text-[10px] text-emerald-600/80 dark:text-emerald-400/80">
                浓缩 {olderMessages.length} 条旧消息
              </div>
            </div>
          </div>

          {/* Retain turns selector */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-300">保留最近对话轮数</span>
              <div className="inline-flex rounded-lg p-0.5 bg-slate-100 dark:bg-slate-800">
                {[1, 2, 3, 4].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setKeepLastTurns(t)}
                    className={`px-2.5 py-1 rounded-md font-mono text-[11px] transition-colors ${
                      keepLastTurns === t
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {t} 轮
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={olderMessages.length === 0 || compressing}
              onClick={() => void handleAiCompress()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-45 transition-colors"
            >
              {compressing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{compressing ? '压缩中...' : '一键生成压缩摘要'}</span>
            </button>
          </div>

          {olderMessages.length === 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg px-3 py-2">
              当前历史消息数不超过 {keepMsgCount} 条，可调低保留轮数或继续对话后再压缩。
            </p>
          )}

          {notice && (
            <p className="text-xs text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 rounded-lg px-3 py-2">
              {notice}
            </p>
          )}

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              上下文记忆摘要（可手动编辑，留空则恢复全量历史）
            </span>
            <textarea
              rows={7}
              value={draftSummary}
              onChange={(e) => setDraftSummary(e.target.value)}
              placeholder="点击上方「一键生成压缩摘要」，或在此手动填写核心背景要点..."
              className="w-full px-3 py-2.5 text-xs leading-relaxed bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </label>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setDraftSummary('');
              onApply(null);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>恢复全量上下文</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleApply}
              className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
            >
              应用压缩策略
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
