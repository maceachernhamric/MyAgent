import { useState } from 'react';
import { CheckCircle2, Loader2, Sparkles, X } from 'lucide-react';
import type { EvalCase, EvalSuite, EvalSuiteDraftInput } from '../types/agent';
import { consumeSsePost } from '../lib/sse';

interface GeneratedCaseDraft {
  id: string;
  selected: boolean;
  prompt: string;
  expectedKeywordsText: string;
  judgeCriteria: string;
}

interface KnowledgeEvalGenModalProps {
  open: boolean;
  onClose: () => void;
  docTitle: string;
  docContent: string;
  evalSuites: EvalSuite[];
  onCreateSuite: (input: EvalSuiteDraftInput) => Promise<EvalSuite>;
  onUpdateSuite: (suiteId: string, input: EvalSuiteDraftInput) => Promise<void>;
  onGoToEvals?: () => void;
}

function makeDraftId(idx: number): string {
  return `kbqa_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
}

function extractKeywordsFromText(text: string): string[] {
  const tokens = text
    .replace(/[`*_#>\[\]()（）《》：:，,。.；;！!？?"'“”‘’]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && t.length <= 16);
  const stop = new Set([
    '我们',
    '可以',
    '需要',
    '进行',
    '通过',
    '以及',
    '包括',
    '如果',
    '或者',
    '支持',
    '使用',
    '相关',
    '内容',
    '文档',
    '说明',
  ]);
  const unique: string[] = [];
  for (const tk of tokens) {
    if (stop.has(tk) || /^\d+$/.test(tk)) continue;
    if (!unique.includes(tk)) unique.push(tk);
    if (unique.length >= 4) break;
  }
  return unique;
}

function buildLocalFallbackCases(
  docTitle: string,
  docContent: string,
  count: number
): GeneratedCaseDraft[] {
  const lines = docContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const headings: Array<{ title: string; body: string }> = [];
  let currentHeading = docTitle || '核心要点';
  let currentBody: string[] = [];

  for (const line of lines) {
    const hMatch = line.match(/^#{1,4}\s+(.+)/);
    if (hMatch) {
      if (currentBody.length > 0) {
        headings.push({ title: currentHeading, body: currentBody.join(' ') });
      }
      currentHeading = hMatch[1].trim();
      currentBody = [];
    } else {
      currentBody.push(line.replace(/^[-*•\d.]+\s*/, ''));
    }
  }
  if (currentBody.length > 0) {
    headings.push({ title: currentHeading, body: currentBody.join(' ') });
  }

  const drafts: GeneratedCaseDraft[] = [];
  for (let i = 0; i < Math.min(count, Math.max(1, headings.length)); i++) {
    const sec = headings[i];
    const kws = extractKeywordsFromText(`${sec.title} ${sec.body}`);
    drafts.push({
      id: makeDraftId(i),
      selected: true,
      prompt: `根据《${docTitle}》，请准确说明「${sec.title}」的关键要求或核心结论。`,
      expectedKeywordsText: kws.join('，'),
      judgeCriteria: `回答需严格依据《${docTitle}》中「${sec.title}」的事实信息，不得编造未提及的条款或数据。`,
    });
  }

  while (drafts.length < count) {
    const idx = drafts.length;
    const templates = [
      {
        prompt: `请结合《${docTitle}》列出执行过程中最需要注意的 3 个关键限制或风险点。`,
        criteria: '须覆盖文档中的具体约束、边界条件或注意事项，表述清晰可核查。',
      },
      {
        prompt: `如果用户只问《${docTitle}》的核心摘要，请用不超过 150 字给出准确概括。`,
        criteria: '摘要应忠实覆盖主题与核心事实，无臆测或多余套话。',
      },
      {
        prompt: `《${docTitle}》是否包含未明确说明的场景？遇到此类问题应如何合规答复？`,
        criteria: '回答需明确区分文档已覆盖与未覆盖内容，并给出拒答或人工核实建议。',
      },
    ];
    const pick = templates[idx % templates.length];
    drafts.push({
      id: makeDraftId(idx),
      selected: true,
      prompt: pick.prompt,
      expectedKeywordsText: extractKeywordsFromText(docTitle).join('，'),
      judgeCriteria: pick.criteria,
    });
  }

  return drafts.slice(0, count);
}

function parseGeneratedJson(raw: string): GeneratedCaseDraft[] | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1].trim() : trimmed;
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    if (!Array.isArray(parsed)) return null;
    const list: GeneratedCaseDraft[] = [];
    parsed.forEach((item, idx) => {
      if (!item || typeof item !== 'object') return;
      const obj = item as Record<string, unknown>;
      const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : '';
      if (!prompt) return;
      const kws = Array.isArray(obj.expectedKeywords)
        ? obj.expectedKeywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
        : [];
      const judgeCriteria =
        typeof obj.judgeCriteria === 'string' ? obj.judgeCriteria.trim() : '';
      list.push({
        id: makeDraftId(idx),
        selected: true,
        prompt: prompt.slice(0, 4000),
        expectedKeywordsText: kws.slice(0, 8).join('，'),
        judgeCriteria: judgeCriteria.slice(0, 1000),
      });
    });
    return list.length > 0 ? list : null;
  } catch {
    return null;
  }
}

export function KnowledgeEvalGenModal({
  open,
  onClose,
  docTitle,
  docContent,
  evalSuites,
  onCreateSuite,
  onUpdateSuite,
  onGoToEvals,
}: KnowledgeEvalGenModalProps) {
  const [count, setCount] = useState<number>(5);
  const [targetSuiteId, setTargetSuiteId] = useState<string>('__new__');
  const [newSuiteName, setNewSuiteName] = useState<string>(
    `${(docTitle || '知识库文档').slice(0, 24)} · 回归测试集`
  );
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [drafts, setDrafts] = useState<GeneratedCaseDraft[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [savedSuiteName, setSavedSuiteName] = useState('');

  if (!open) return null;

  const selectedCount = drafts.filter((d) => d.selected && d.prompt.trim()).length;

  const handleGenerate = async () => {
    if (!docContent.trim()) {
      setError('当前文档正文为空，请先填写或导入文档内容。');
      return;
    }
    setGenerating(true);
    setError('');
    setNotice('');
    setSavedSuiteName('');

    const excerpt = docContent.trim().slice(0, 8000);
    let outputText = '';

    try {
      await consumeSsePost(
        '/api/agent/stream',
        {
          model: 'gemini-3.5-flash-lite',
          thinkingLevel: 'low',
          systemInstruction:
            '你是资深 AI Agent 评测工程师。请严格依据用户提供的知识库文档内容，生成高质量、可核验的回归测试问答用例。仅返回纯 JSON 数组，不要包含多余说明文字。数组每项结构为：{"prompt":"测试问题","expectedKeywords":["关键词1","关键词2"],"judgeCriteria":"客观评分标准"}。',
          enabledTools: [],
          knowledgeDocs: [],
          customTools: [],
          history: [],
          prompt: `文档标题：${docTitle || '未命名文档'}\n需要生成数量：${count} 条（请覆盖核心事实、边界条件或容易产生幻觉的细节）。\n\n文档内容：\n${excerpt}`,
        },
        ({ event, data }) => {
          const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
          if (event === 'delta' && typeof payload.text === 'string') {
            outputText += payload.text;
          } else if (event === 'done' && typeof payload.outputText === 'string' && !outputText) {
            outputText = payload.outputText;
          }
        }
      );

      const parsed = parseGeneratedJson(outputText);
      if (parsed) {
        setDrafts(parsed);
        setNotice(`已由模型基于文档生成 ${parsed.length} 条评测用例，可自由编辑勾选后写入。`);
      } else {
        const fallback = buildLocalFallbackCases(docTitle, docContent, count);
        setDrafts(fallback);
        setNotice(`模型返回格式未解析成功，已自动使用本地规则提取 ${fallback.length} 条草稿用例供你微调。`);
      }
    } catch {
      const fallback = buildLocalFallbackCases(docTitle, docContent, count);
      setDrafts(fallback);
      setNotice(`模型服务当前不可用，已切换为本地章节提取生成 ${fallback.length} 条草稿用例，可继续编辑并保存。`);
    } finally {
      setGenerating(false);
    }
  };

  const handleSave = async () => {
    const picked = drafts.filter((d) => d.selected && d.prompt.trim());
    if (picked.length === 0) {
      setError('请至少保留并勾选 1 条有效测试问题。');
      return;
    }

    const toEvalCase = (d: GeneratedCaseDraft, idx: number): EvalCase => ({
      id: `case_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
      prompt: d.prompt.trim().slice(0, 4000),
      expectedKeywords: d.expectedKeywordsText
        .split(/[,，、\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12),
      judgeCriteria: d.judgeCriteria.trim().slice(0, 1000),
    });

    setSaving(true);
    setError('');
    try {
      if (targetSuiteId === '__new__') {
        const finalName = newSuiteName.trim() || `${(docTitle || '知识库').slice(0, 20)} 测试集`;
        const cases = picked.slice(0, 25).map(toEvalCase);
        await onCreateSuite({
          name: finalName,
          description: `由知识库文档《${docTitle || '未命名'}》自动生成的回归评测集`,
          cases,
        });
        setSavedSuiteName(finalName);
      } else {
        const target = evalSuites.find((s) => s.id === targetSuiteId);
        if (!target) throw new Error('目标评测集不存在');
        const remain = Math.max(0, 25 - target.cases.length);
        if (remain === 0) {
          throw new Error('目标评测集已达 25 条上限，请改为新建评测集。');
        }
        const appended = picked.slice(0, remain).map(toEvalCase);
        await onUpdateSuite(target.id, {
          name: target.name,
          description: target.description,
          cases: [...target.cases, ...appended],
        });
        setSavedSuiteName(target.name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '写入评测集失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/40 dark:bg-black/65"
        onClick={() => !generating && !saving && onClose()}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-2xl max-h-[88vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>从知识库生成评测问答</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              来源文档：《{docTitle || '未命名文档'}》（{docContent.trim().length} 字符）
            </p>
          </div>
          <button
            type="button"
            disabled={generating || saving}
            onClick={onClose}
            aria-label="关闭弹窗"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {savedSuiteName ? (
            <div className="py-8 text-center space-y-3">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 dark:text-emerald-400 mx-auto" />
              <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                已写入评测集「{savedSuiteName}」
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                共写入 {selectedCount} 条测试问答，可立即前往评测集运行回归打分。
              </p>
              <div className="flex items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  留在知识库
                </button>
                {onGoToEvals && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onGoToEvals();
                    }}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800"
                  >
                    前往评测集
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    生成用例数量
                  </label>
                  <div className="inline-flex w-full rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800">
                    {[3, 5, 8].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setCount(n)}
                        className={`flex-1 py-2 text-xs font-medium transition-colors ${
                          count === n
                            ? 'bg-blue-700 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {n} 条
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    写入目标评测集
                  </label>
                  <select
                    value={targetSuiteId}
                    onChange={(e) => setTargetSuiteId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value="__new__">＋ 新建评测集</option>
                    {evalSuites.map((s) => (
                      <option key={s.id} value={s.id}>
                        追加到：{s.name}（{s.cases.length}/25）
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {targetSuiteId === '__new__' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    新评测集名称
                  </label>
                  <input
                    type="text"
                    value={newSuiteName}
                    onChange={(e) => setNewSuiteName(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => void handleGenerate()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
                >
                  {generating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{generating ? '生成中…' : drafts.length > 0 ? '重新生成草稿' : '一键生成测试问答'}</span>
                </button>
                {drafts.length > 0 && (
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    已选 {selectedCount} / {drafts.length} 条
                  </span>
                )}
              </div>

              {notice && (
                <p className="text-xs text-blue-800 dark:text-blue-200 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-lg px-3 py-2">
                  {notice}
                </p>
              )}

              {error && (
                <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
                  {error}
                </p>
              )}

              {drafts.length > 0 && (
                <div className="space-y-3">
                  {drafts.map((item, idx) => (
                    <div
                      key={item.id}
                      className={`p-3.5 rounded-xl border space-y-2.5 transition-colors ${
                        item.selected
                          ? 'bg-slate-50/70 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                          : 'bg-white dark:bg-slate-900 border-slate-100 dark:border-slate-800 opacity-60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            onChange={(e) =>
                              setDrafts((prev) =>
                                prev.map((d) =>
                                  d.id === item.id ? { ...d, selected: e.target.checked } : d
                                )
                              )
                            }
                            className="rounded border-slate-300 dark:border-slate-600 accent-blue-700"
                          />
                          <span>用例 {idx + 1}</span>
                        </label>
                      </div>
                      <textarea
                        rows={2}
                        value={item.prompt}
                        onChange={(e) =>
                          setDrafts((prev) =>
                            prev.map((d) =>
                              d.id === item.id ? { ...d, prompt: e.target.value } : d
                            )
                          )
                        }
                        placeholder="测试问题"
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={item.expectedKeywordsText}
                          onChange={(e) =>
                            setDrafts((prev) =>
                              prev.map((d) =>
                                d.id === item.id
                                  ? { ...d, expectedKeywordsText: e.target.value }
                                  : d
                              )
                            )
                          }
                          placeholder="期望关键词（逗号分隔）"
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                        />
                        <input
                          type="text"
                          value={item.judgeCriteria}
                          onChange={(e) =>
                            setDrafts((prev) =>
                              prev.map((d) =>
                                d.id === item.id ? { ...d, judgeCriteria: e.target.value } : d
                              )
                            )
                          }
                          placeholder="评分标准"
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {!savedSuiteName && (
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              disabled={generating || saving}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving || generating || selectedCount === 0}
              onClick={() => void handleSave()}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
            >
              {saving ? '写入中…' : `写入评测集 (${selectedCount})`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
