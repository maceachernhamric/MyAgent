import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  Columns2,
  Copy,
  Loader2,
  MessageSquare,
  Send,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  AgentConfig,
  AgentModel,
  CitationItem,
  CustomTool,
  KnowledgeCitation,
  KnowledgeDoc,
} from '../types/agent';
import { consumeSsePost } from '../lib/sse';
import { AgentAvatar } from './AgentAvatar';

interface ArenaComparePanelProps {
  agents: AgentConfig[];
  knowledgeDocs: KnowledgeDoc[];
  customTools: CustomTool[];
  onSwitchToSingle: (agent: AgentConfig) => void;
}

interface ArenaSideOutput {
  content: string;
  model: string;
  latencyMs: number;
  status: 'idle' | 'streaming' | 'done' | 'stopped' | 'error';
  error: string;
  citations: CitationItem[];
  knowledgeCitations: KnowledgeCitation[];
}

interface ArenaTurn {
  id: string;
  prompt: string;
  left: ArenaSideOutput;
  right: ArenaSideOutput;
}

function emptySide(model: string): ArenaSideOutput {
  return {
    content: '',
    model,
    latencyMs: 0,
    status: 'streaming',
    error: '',
    citations: [],
    knowledgeCitations: [],
  };
}

export function ArenaComparePanel({
  agents,
  knowledgeDocs,
  customTools,
  onSwitchToSingle,
}: ArenaComparePanelProps) {
  const [leftAgentId, setLeftAgentId] = useState<string>(agents[0]?.id || '');
  const [rightAgentId, setRightAgentId] = useState<string>(
    agents[1]?.id || agents[0]?.id || ''
  );
  const [leftModelOverride, setLeftModelOverride] = useState<'default' | AgentModel>('default');
  const [rightModelOverride, setRightModelOverride] = useState<'default' | AgentModel>('default');
  const [promptInput, setPromptInput] = useState('');
  const [turns, setTurns] = useState<ArenaTurn[]>([]);
  const [running, setRunning] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const leftAbortRef = useRef<AbortController | null>(null);
  const rightAbortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const leftAgent = agents.find((a) => a.id === leftAgentId) || agents[0] || null;
  const rightAgent = agents.find((a) => a.id === rightAgentId) || agents[1] || agents[0] || null;

  useEffect(() => {
    if (agents.length > 0 && !agents.some((a) => a.id === leftAgentId)) {
      setLeftAgentId(agents[0].id);
    }
    if (agents.length > 0 && !agents.some((a) => a.id === rightAgentId)) {
      setRightAgentId(agents[1]?.id || agents[0].id);
    }
  }, [agents, leftAgentId, rightAgentId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns.length, running]);

  const stopBoth = () => {
    leftAbortRef.current?.abort();
    rightAbortRef.current?.abort();
  };

  const runSide = async (
    side: 'left' | 'right',
    turnId: string,
    agent: AgentConfig,
    modelOverride: 'default' | AgentModel,
    prompt: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }>,
    controller: AbortController
  ) => {
    const effectiveModel = modelOverride === 'default' ? agent.model : modelOverride;
    const effectiveThinking =
      effectiveModel === 'gemini-3.5-flash-lite' ? 'minimal' : agent.thinkingLevel;
    const attachedDocs = knowledgeDocs
      .filter((d) => agent.knowledgeIds.includes(d.id))
      .map((d) => ({ id: d.id, title: d.title, content: d.content }));
    const attachedCustomTools = customTools.filter((ct) =>
      (agent.customToolIds || []).includes(ct.id)
    );
    const startedAt = Date.now();
    let partial = '';

    const patchSide = (updater: (prev: ArenaSideOutput) => ArenaSideOutput) => {
      setTurns((prev) =>
        prev.map((t) => (t.id === turnId ? { ...t, [side]: updater(t[side]) } : t))
      );
    };

    try {
      let doneLatency = 0;
      let doneError = '';

      await consumeSsePost(
        '/api/agent/stream',
        {
          model: effectiveModel,
          thinkingLevel: effectiveThinking,
          systemInstruction: agent.systemInstruction,
          enabledTools: agent.enabledTools,
          knowledgeDocs: attachedDocs,
          customTools: attachedCustomTools,
          history,
          prompt,
        },
        ({ event, data }) => {
          const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
          if (event === 'delta') {
            const deltaText = typeof payload.text === 'string' ? payload.text : '';
            if (deltaText) {
              partial += deltaText;
              patchSide((s) => ({ ...s, content: s.content + deltaText }));
            }
          } else if (event === 'knowledge_citations') {
            const items = Array.isArray(payload.items)
              ? (payload.items as KnowledgeCitation[]).slice(0, 8)
              : [];
            if (items.length > 0) {
              patchSide((s) => ({ ...s, knowledgeCitations: items }));
            }
          } else if (event === 'citation') {
            const cit = payload.citation as CitationItem | undefined;
            if (cit) {
              patchSide((s) =>
                s.citations.some((c) => c.url === cit.url)
                  ? s
                  : { ...s, citations: [...s.citations, cit].slice(0, 12) }
              );
            }
          } else if (event === 'done') {
            if (typeof payload.latencyMs === 'number') doneLatency = payload.latencyMs;
            if (typeof payload.outputText === 'string' && !partial) {
              partial = payload.outputText;
              patchSide((s) => ({ ...s, content: payload.outputText as string }));
            }
          } else if (event === 'error') {
            doneError = typeof payload.message === 'string' ? payload.message : '流式生成失败';
          }
        },
        controller.signal
      );

      if (doneError) {
        throw new Error(doneError);
      }

      patchSide((s) => ({
        ...s,
        status: 'done',
        latencyMs: doneLatency || Date.now() - startedAt,
      }));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        patchSide((s) => ({
          ...s,
          status: 'stopped',
          latencyMs: Date.now() - startedAt,
        }));
      } else {
        patchSide((s) => ({
          ...s,
          status: 'error',
          error: err instanceof Error ? err.message : '执行失败',
          latencyMs: Date.now() - startedAt,
        }));
      }
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const prompt = promptInput.trim();
    if (!prompt || running || !leftAgent || !rightAgent) return;

    const leftModel = leftModelOverride === 'default' ? leftAgent.model : leftModelOverride;
    const rightModel = rightModelOverride === 'default' ? rightAgent.model : rightModelOverride;

    const leftHistory = turns
      .flatMap((t) => [
        { role: 'user' as const, content: t.prompt },
        ...(t.left.content ? [{ role: 'assistant' as const, content: t.left.content }] : []),
      ])
      .slice(-12);

    const rightHistory = turns
      .flatMap((t) => [
        { role: 'user' as const, content: t.prompt },
        ...(t.right.content ? [{ role: 'assistant' as const, content: t.right.content }] : []),
      ])
      .slice(-12);

    const turnId = `arena_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setTurns((prev) => [
      ...prev,
      {
        id: turnId,
        prompt,
        left: emptySide(leftModel),
        right: emptySide(rightModel),
      },
    ]);
    setPromptInput('');
    setRunning(true);

    const leftCtrl = new AbortController();
    const rightCtrl = new AbortController();
    leftAbortRef.current = leftCtrl;
    rightAbortRef.current = rightCtrl;

    try {
      await Promise.all([
        runSide('left', turnId, leftAgent, leftModelOverride, prompt, leftHistory, leftCtrl),
        runSide('right', turnId, rightAgent, rightModelOverride, prompt, rightHistory, rightCtrl),
      ]);
    } finally {
      setRunning(false);
      leftAbortRef.current = null;
      rightAbortRef.current = null;
    }
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const renderSideCard = (
    label: string,
    agent: AgentConfig | null,
    side: ArenaSideOutput,
    otherSide: ArenaSideOutput,
    copyKey: string,
    accentClass: string
  ) => {
    const isFaster =
      side.status === 'done' &&
      otherSide.status === 'done' &&
      side.latencyMs > 0 &&
      otherSide.latencyMs > 0 &&
      side.latencyMs < otherSide.latencyMs;

    return (
      <div
        className={`flex flex-col rounded-xl border bg-white dark:bg-slate-900 overflow-hidden ${accentClass}`}
      >
        <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/40">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200 shrink-0">
              {label}
            </span>
            {agent && <AgentAvatar name={agent.name} avatarKey={agent.avatarKey} size="sm" />}
            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {agent?.name || 'Agent'}
            </span>
            <span className="text-[11px] font-mono text-slate-400 truncate hidden sm:inline">
              {side.model}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono tabular-nums">
            {side.status === 'streaming' && (
              <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400">
                <Loader2 className="w-3 h-3 animate-spin" />
                生成中
              </span>
            )}
            {side.status === 'done' && (
              <>
                {isFaster && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900">
                    更快
                  </span>
                )}
                <span className="text-slate-500 dark:text-slate-400">{side.latencyMs} ms</span>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <span className="text-slate-500 dark:text-slate-400">{side.content.length} 字</span>
              </>
            )}
            {side.status === 'stopped' && (
              <span className="text-amber-600 dark:text-amber-400">已停止</span>
            )}
            {side.content && (
              <button
                type="button"
                onClick={() => void handleCopy(copyKey, side.content)}
                aria-label="复制输出"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
              >
                {copiedKey === copyKey ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        <div className="p-4 text-sm text-slate-800 dark:text-slate-200 leading-relaxed flex-1 min-h-[100px] max-h-[420px] overflow-y-auto">
          {side.status === 'error' ? (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {side.error || '执行失败'}
            </div>
          ) : side.content ? (
            <div className="prose prose-sm dark:prose-invert max-w-none prose-p:my-1.5 prose-pre:bg-slate-900 prose-pre:text-slate-100">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{side.content}</ReactMarkdown>
            </div>
          ) : (
            <div className="text-xs text-slate-400 dark:text-slate-500 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>等待模型响应…</span>
            </div>
          )}

          {(side.knowledgeCitations.length > 0 || side.citations.length > 0) && (
            <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
              {side.knowledgeCitations.length > 0 && (
                <span>知识库命中 {side.knowledgeCitations.length} 条</span>
              )}
              {side.citations.length > 0 && <span>网页引用 {side.citations.length} 条</span>}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-slate-50 dark:bg-slate-950">
      {/* Arena Side Config Bar */}
      <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-1 md:grid-cols-2 gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-900">
            A
          </span>
          <select
            value={leftAgent?.id || ''}
            disabled={running}
            onChange={(e) => setLeftAgentId(e.target.value)}
            className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select
            value={leftModelOverride}
            disabled={running}
            onChange={(e) => setLeftModelOverride(e.target.value as 'default' | AgentModel)}
            className="px-2 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300"
          >
            <option value="default">默认模型</option>
            <option value="gemini-helium">gemini-helium</option>
            <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
          </select>
          {leftAgent && (
            <button
              type="button"
              onClick={() => onSwitchToSingle(leftAgent)}
              className="p-1.5 text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
              title="切换至 A 的单聊调试"
            >
              <MessageSquare className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-900">
            B
          </span>
          <select
            value={rightAgent?.id || ''}
            disabled={running}
            onChange={(e) => setRightAgentId(e.target.value)}
            className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select
            value={rightModelOverride}
            disabled={running}
            onChange={(e) => setRightModelOverride(e.target.value as 'default' | AgentModel)}
            className="px-2 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300"
          >
            <option value="default">默认模型</option>
            <option value="gemini-helium">gemini-helium</option>
            <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
          </select>
          {rightAgent && (
            <button
              type="button"
              onClick={() => onSwitchToSingle(rightAgent)}
              className="p-1.5 text-slate-400 hover:text-violet-700 dark:hover:text-violet-400 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
              title="切换至 B 的单聊调试"
            >
              <MessageSquare className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Turns Area */}
      <div className="flex-1 overflow-y-auto px-5 py-6 space-y-6">
        {turns.length === 0 ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center max-w-lg mx-auto">
            <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-700 dark:text-blue-300 mb-3">
              <Columns2 className="w-5 h-5" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              同题双 Agent / 双模型并排对比（Arena）
            </h3>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              一次发送问题，左侧 A 与右侧 B 并行流式生成回复。可直观对比不同提示词、工具组合或模型（Helium vs Flash Lite）的回答质量、引用命中与响应速度。
            </p>
          </div>
        ) : (
          turns.map((turn) => (
            <div key={turn.id} className="max-w-6xl mx-auto space-y-3">
              <div className="flex justify-end">
                <div className="max-w-2xl px-4 py-2.5 rounded-2xl rounded-tr-sm bg-blue-700 text-white text-sm whitespace-pre-wrap break-words leading-relaxed">
                  {turn.prompt}
                </div>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {renderSideCard(
                  'A',
                  leftAgent,
                  turn.left,
                  turn.right,
                  `${turn.id}-left`,
                  'border-blue-200/90 dark:border-blue-900/70'
                )}
                {renderSideCard(
                  'B',
                  rightAgent,
                  turn.right,
                  turn.left,
                  `${turn.id}-right`,
                  'border-violet-200/90 dark:border-violet-900/70'
                )}
              </div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {/* Shared Input Bar */}
      <form
        onSubmit={(e) => void handleSend(e)}
        className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0"
      >
        <div className="max-w-6xl mx-auto flex items-end gap-2.5">
          {turns.length > 0 && !running && (
            <button
              type="button"
              onClick={() => setTurns([])}
              title="清空对比记录"
              className="p-2.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 border border-slate-200 dark:border-slate-700 rounded-xl shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <textarea
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            rows={2}
            placeholder="输入同一道测试问题，同时发送给左侧 A 与右侧 B 进行并排对比（Enter 发送，Shift+Enter 换行）..."
            className="flex-1 px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-none"
          />
          {running ? (
            <button
              type="button"
              onClick={stopBoth}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-xl hover:bg-red-100 dark:hover:bg-red-900/60 shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>停止两侧</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!promptInput.trim() || !leftAgent || !rightAgent}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-blue-700 rounded-xl hover:bg-blue-800 disabled:opacity-45 shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>并行对比</span>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
