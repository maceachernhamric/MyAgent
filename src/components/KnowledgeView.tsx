import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Globe, Layers, Plus, Search, Sparkles, Trash2, Upload } from 'lucide-react';
import { AgentConfig, EvalSuite, EvalSuiteDraftInput, KnowledgeDoc } from '../types/agent';
import { KNOWLEDGE_PRESET_CATEGORIES, LIMITS } from '../lib/toolsCatalog';
import { chunkKnowledgeDocs, highlightSegments, retrieveRelevantChunks } from '../lib/kbRetrieval';
import {
  loadWorkspaceSettings,
  saveWorkspaceSettings,
  subscribeWorkspaceSettings,
} from '../lib/workspaceSettings';
import { KnowledgeEvalGenModal } from './KnowledgeEvalGenModal';

interface KnowledgeViewProps {
  docs: KnowledgeDoc[];
  agents: AgentConfig[];
  evalSuites?: EvalSuite[];
  loading: boolean;
  onCreate: (input: { title: string; category: string; content: string }) => Promise<KnowledgeDoc>;
  onUpdate: (docId: string, input: { title: string; category: string; content: string }) => Promise<void>;
  onDelete: (docId: string) => Promise<void>;
  onCreateEvalSuite?: (input: EvalSuiteDraftInput) => Promise<EvalSuite>;
  onUpdateEvalSuite?: (suiteId: string, input: EvalSuiteDraftInput) => Promise<void>;
  onGoToEvals?: () => void;
}

const ACCEPTED_EXT = '.txt,.md,.markdown,.json,.csv,.pdf';

export function KnowledgeView({
  docs,
  agents,
  evalSuites = [],
  loading,
  onCreate,
  onUpdate,
  onDelete,
  onCreateEvalSuite,
  onUpdateEvalSuite,
  onGoToEvals,
}: KnowledgeViewProps) {
  const [search, setSearch] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [refStatusFilter, setRefStatusFilter] = useState<'all' | 'referenced' | 'unbound'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('产品规范');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [parsingFile, setParsingFile] = useState(false);
  const [fetchUrl, setFetchUrl] = useState('');
  const [fetchingUrl, setFetchingUrl] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [retrievalOpen, setRetrievalOpen] = useState(false);
  const [retrievalQuery, setRetrievalQuery] = useState('');
  const [retrievalAgentId, setRetrievalAgentId] = useState<string>('all');
  const [wsDefaults, setWsDefaults] = useState(() => loadWorkspaceSettings());
  const [retrievalTopK, setRetrievalTopK] = useState<number>(() => loadWorkspaceSettings().kbTopK);
  const [chunkSize, setChunkSize] = useState<number>(() => loadWorkspaceSettings().kbChunkSize);
  const [chunkOverlap, setChunkOverlap] = useState<number>(() => loadWorkspaceSettings().kbChunkOverlap);
  const [editorMode, setEditorMode] = useState<'edit' | 'chunks'>('edit');
  const [evalGenOpen, setEvalGenOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return subscribeWorkspaceSettings((next) => {
      setWsDefaults(next);
      setRetrievalTopK(next.kbTopK);
      setChunkSize(next.kbChunkSize);
      setChunkOverlap(next.kbChunkOverlap);
    });
  }, []);

  const persistChunkDefaults = (nextSize: number, nextOverlap: number, nextTopK: number) => {
    saveWorkspaceSettings({
      ...wsDefaults,
      kbChunkSize: nextSize,
      kbChunkOverlap: nextOverlap,
      kbTopK: nextTopK,
    });
  };

  const docChunksPreview = useMemo(() => {
    if (!content.trim()) return [];
    return chunkKnowledgeDocs(
      [{ id: selectedId || 'draft', title: title || '当前文档', content }],
      { maxChunkChars: chunkSize, overlapChars: chunkOverlap }
    );
  }, [selectedId, title, content, chunkSize, chunkOverlap]);

  const retrievalScopeDocs = useMemo(() => {
    if (retrievalAgentId === 'all') return docs;
    const ag = agents.find((a) => a.id === retrievalAgentId);
    if (!ag) return docs;
    return docs.filter((d) => ag.knowledgeIds.includes(d.id));
  }, [docs, agents, retrievalAgentId]);

  const retrievalPreview = useMemo(() => {
    const q = retrievalQuery.trim();
    if (!q || retrievalScopeDocs.length === 0) return [];
    return retrieveRelevantChunks(
      retrievalScopeDocs.map((d) => ({ id: d.id, title: d.title, content: d.content })),
      q,
      {
        topK: retrievalTopK,
        maxTotalChars: 6400,
        maxChunkChars: chunkSize,
        overlapChars: chunkOverlap,
      }
    );
  }, [retrievalScopeDocs, retrievalQuery, retrievalTopK, chunkSize, chunkOverlap]);

  const refCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const agent of agents) {
      for (const kid of agent.knowledgeIds) {
        map.set(kid, (map.get(kid) || 0) + 1);
      }
    }
    return map;
  }, [agents]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const d of docs) {
      if (d.category) set.add(d.category);
    }
    return Array.from(set);
  }, [docs]);

  const unboundCount = useMemo(
    () => docs.filter((d) => (refCountMap.get(d.id) || 0) === 0).length,
    [docs, refCountMap]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs.filter((d) => {
      if (selectedCategories.length > 0 && !selectedCategories.includes(d.category)) {
        return false;
      }
      const refs = refCountMap.get(d.id) || 0;
      if (refStatusFilter === 'referenced' && refs === 0) return false;
      if (refStatusFilter === 'unbound' && refs > 0) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q) ||
        d.content.toLowerCase().includes(q)
      );
    });
  }, [docs, search, selectedCategories, refStatusFilter, refCountMap]);

  const openCreate = () => {
    setSelectedId(null);
    setCreating(true);
    setTitle('');
    setCategory('产品规范');
    setContent('');
    setError('');
    setSavedNotice('');
    setConfirmDelete(false);
  };

  const openDoc = (doc: KnowledgeDoc) => {
    setCreating(false);
    setSelectedId(doc.id);
    setTitle(doc.title);
    setCategory(doc.category);
    setContent(doc.content);
    setError('');
    setSavedNotice('');
    setConfirmDelete(false);
  };

  const handleFetchUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = fetchUrl.trim();
    if (!target || fetchingUrl) return;
    setError('');
    setSavedNotice('');
    setFetchingUrl(true);
    try {
      const resp = await fetch('/api/knowledge/fetch-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: target }),
      });
      const data = (await resp.json()) as {
        title?: string;
        content?: string;
        truncated?: boolean;
        error?: string;
      };
      if (!resp.ok || !data.content) {
        throw new Error(data.error || '网页正文抓取失败');
      }
      setSelectedId(null);
      setCreating(true);
      setTitle((data.title || '网页文档').slice(0, LIMITS.KB_TITLE));
      setContent(data.content);
      setFetchUrl('');
      setSavedNotice(
        data.truncated
          ? '已抓取网页正文并截取前 20,000 字，核对后点击「保存文档」入库。'
          : '已成功抓取网页正文并整理为 Markdown，核对后点击「保存文档」入库。'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '抓取网页失败，请检查链接是否可公开访问。');
    } finally {
      setFetchingUrl(false);
    }
  };

  const processFile = async (file: File) => {
    setError('');
    setSavedNotice('');

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const baseName = file.name.replace(/\.[^/.]+$/, '').slice(0, LIMITS.KB_TITLE);

    if (ext === 'pdf' || file.type === 'application/pdf') {
      if (file.size > 5 * 1024 * 1024) {
        setError('PDF 文件大小不能超过 5 MB。');
        return;
      }
      setParsingFile(true);
      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        const dataBase64 = btoa(binary);

        const resp = await fetch('/api/knowledge/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: file.name,
            mimeType: 'application/pdf',
            dataBase64,
          }),
        });
        const data = (await resp.json()) as {
          content?: string;
          truncated?: boolean;
          error?: string;
        };
        if (!resp.ok || !data.content) {
          throw new Error(data.error || 'PDF 解析失败');
        }
        setSelectedId(null);
        setCreating(true);
        setTitle(baseName || '导入的 PDF 文档');
        setContent(data.content);
        setSavedNotice(
          data.truncated
            ? 'PDF 已解析并截取前 20,000 字，核对后点击「保存文档」入库。'
            : 'PDF 已成功解析为 Markdown，核对后点击「保存文档」入库。'
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'PDF 解析失败，请重试。');
      } finally {
        setParsingFile(false);
      }
      return;
    }

    if (['txt', 'md', 'markdown', 'json', 'csv'].includes(ext)) {
      if (file.size > 2 * 1024 * 1024) {
        setError('文本文件大小不能超过 2 MB。');
        return;
      }
      try {
        let text = await file.text();
        if (ext === 'json') {
          try {
            text = JSON.stringify(JSON.parse(text), null, 2);
          } catch {
            // Keep raw JSON text if invalid
          }
        }
        const truncated = text.length > LIMITS.KB_CONTENT;
        const clamped = truncated ? text.slice(0, LIMITS.KB_CONTENT) : text;
        setSelectedId(null);
        setCreating(true);
        setTitle(baseName || '导入的文档');
        setContent(clamped);
        setSavedNotice(
          truncated
            ? `已读取「${file.name}」并截取前 ${LIMITS.KB_CONTENT} 字，确认后保存即可入库。`
            : `已读取「${file.name}」，确认后点击「保存文档」入库。`
        );
      } catch {
        setError('无法读取该文件内容，请确认文件为 UTF-8 编码。');
      }
      return;
    }

    setError('暂不支持此文件格式。请上传 .txt、.md、.json、.csv 或 .pdf 文件。');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) {
      setError('请填写文档标题和正文内容。');
      return;
    }
    setSaving(true);
    setError('');
    setSavedNotice('');
    try {
      if (creating || !selectedId) {
        const created = await onCreate({ title, category, content });
        setCreating(false);
        setSelectedId(created.id);
        setSavedNotice('文档已保存并可用于挂载。');
      } else {
        await onUpdate(selectedId, { title, category, content });
        setSavedNotice('修改已同步至云端。');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败。');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedId) return;
    setSaving(true);
    try {
      await onDelete(selectedId);
      setSelectedId(null);
      setCreating(false);
      setTitle('');
      setContent('');
      setConfirmDelete(false);
    } finally {
      setSaving(false);
    }
  };

  const activeEditor = creating || Boolean(selectedId);

  return (
    <div className="h-[calc(100vh-4rem)] flex flex-col lg:flex-row overflow-hidden">
      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_EXT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void processFile(file);
          e.target.value = '';
        }}
      />

      {/* Left List Pane */}
      <div className="w-full lg:w-80 xl:w-96 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col shrink-0">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              共 {docs.length} 篇文档
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={parsingFile}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{parsingFile ? '解析中...' : '上传'}</span>
              </button>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新建</span>
              </button>
            </div>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="检索标题或内容..."
              className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-800 focus:bg-white dark:focus:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          {docs.length > 0 && (
            <div className="space-y-2">
              {/* Reference status segmented control */}
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px]">
                {[
                  { id: 'all' as const, label: `全部 ${docs.length}` },
                  { id: 'referenced' as const, label: `已引用 ${docs.length - unboundCount}` },
                  { id: 'unbound' as const, label: `未绑定 ${unboundCount}` },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRefStatusFilter(opt.id)}
                    className={`flex-1 py-1 px-1.5 rounded-md font-medium transition-colors whitespace-nowrap tabular-nums ${
                      refStatusFilter === opt.id
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                        : opt.id === 'unbound' && unboundCount > 0
                          ? 'text-amber-700 dark:text-amber-400 hover:bg-white/60 dark:hover:bg-slate-700/50'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Multi-tag category chips */}
              {availableCategories.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {availableCategories.map((cat) => {
                    const active = selectedCategories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() =>
                          setSelectedCategories((prev) =>
                            prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
                          )
                        }
                        className={`px-2 py-0.5 text-[11px] rounded-full border transition-colors ${
                          active
                            ? 'bg-blue-700 border-blue-700 text-white font-medium'
                            : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                  {selectedCategories.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedCategories([])}
                      className="px-1.5 py-0.5 text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      清空标签
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 max-h-56 lg:max-h-none">
          {loading ? (
            <div className="p-4 space-y-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-14 bg-slate-100 dark:bg-slate-800 rounded-lg animate-pulse"
                />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
              {docs.length === 0 ? '暂无知识库文档，可上传、抓取网页或新建。' : '未匹配到相关文档。'}
            </div>
          ) : (
            filtered.map((doc) => {
              const active = !creating && selectedId === doc.id;
              const refs = refCountMap.get(doc.id) || 0;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => openDoc(doc)}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    active
                      ? 'bg-blue-50/70 dark:bg-blue-950/50'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {doc.title}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                    <span>{doc.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{doc.charCount} 字</span>
                    <span aria-hidden="true">·</span>
                    {refs > 0 ? (
                      <span className="tabular-nums text-blue-700 dark:text-blue-400">
                        {refs} 个 Agent 引用
                      </span>
                    ) : (
                      <span className="text-amber-700 dark:text-amber-400">
                        未绑定 Agent
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Editor / Dropzone / URL Fetch Pane */}
      <div
        className="flex-1 bg-slate-50 dark:bg-slate-950 overflow-y-auto p-6 lg:p-8"
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file) void processFile(file);
        }}
      >
        <div className="max-w-3xl mx-auto space-y-4 mb-5">
          {/* Web URL Fetch Bar */}
          <form
            onSubmit={handleFetchUrl}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center gap-2.5"
          >
            <div className="flex items-center gap-2.5 flex-1 min-w-0">
              <Globe className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0 ml-1" />
              <input
                type="url"
                value={fetchUrl}
                onChange={(e) => setFetchUrl(e.target.value)}
                placeholder="粘贴公开网页链接（https://...），自动抓取正文入库"
                className="flex-1 min-w-0 px-2 py-1.5 text-sm bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={fetchingUrl || !fetchUrl.trim()}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {fetchingUrl ? '正在抓取...' : '抓取网页正文'}
            </button>
          </form>

          {/* Upload Dropzone Strip */}
          <div
            onClick={() => !parsingFile && fileInputRef.current?.click()}
            className={`border border-dashed rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer transition-colors ${
              dragOver
                ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/50'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-400 dark:hover:border-slate-600'
            }`}
          >
            <div className="flex items-center gap-3">
              <Upload className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {parsingFile ? '正在使用模型解析 PDF 文档...' : '拖拽或点击上传本地文档自动解析'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  支持 .pdf（≤5 MB，提取为 Markdown）、.md、.txt、.json、.csv（≤2 MB）
                </p>
              </div>
            </div>
            <span className="text-xs font-medium text-blue-700 dark:text-blue-400 whitespace-nowrap shrink-0">
              选择文件
            </span>
          </div>

          {/* Live Smart Chunk Retrieval Test Panel */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setRetrievalOpen((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Search className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  检索调试沙盒
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  按文档范围与 Top-K 实时预览 Agent 召回切片、相关度分数与命中高亮
                </span>
              </div>
              {retrievalOpen ? (
                <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              )}
            </button>

            {retrievalOpen && (
              <div className="px-4 pb-4 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <div className="inline-flex items-center gap-1.5">
                    <span className="text-slate-500 dark:text-slate-400">范围</span>
                    <select
                      value={retrievalAgentId}
                      onChange={(e) => setRetrievalAgentId(e.target.value)}
                      className="px-2.5 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200"
                    >
                      <option value="all">全部知识库文档（{docs.length} 篇）</option>
                      {agents.map((ag) => (
                        <option key={ag.id} value={ag.id}>
                          Agent：{ag.name}（{ag.knowledgeIds.filter((id) => docs.some((d) => d.id === id)).length} 篇）
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="inline-flex items-center gap-1.5">
                    <span className="text-slate-500 dark:text-slate-400">Top-K</span>
                    <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800">
                      {[3, 6, 10].map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setRetrievalTopK(k)}
                          className={`px-2 py-1 font-mono text-[11px] transition-colors ${
                            retrievalTopK === k
                              ? 'bg-blue-700 text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                          }`}
                        >
                          {k}
                        </button>
                      ))}
                    </div>
                  </div>
                  {retrievalQuery.trim() && (
                    <span className="ml-auto font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      命中 {retrievalPreview.length} / 范围 {retrievalScopeDocs.length} 篇
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={retrievalQuery}
                    onChange={(e) => setRetrievalQuery(e.target.value)}
                    placeholder="输入用户提问，实时预览命中的分段（按标题与段落智能切分）..."
                    className="flex-1 px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  {retrievalQuery && (
                    <button
                      type="button"
                      onClick={() => setRetrievalQuery('')}
                      className="px-3 py-2 text-xs text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0"
                    >
                      清空
                    </button>
                  )}
                </div>

                {retrievalScopeDocs.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {docs.length === 0
                      ? '暂无可检索文档，请先上传、抓取网页或新建文档。'
                      : '当前所选 Agent 尚未绑定任何知识库文档，请切换为「全部知识库文档」或先在 Agent 配置中绑定。'}
                  </p>
                ) : !retrievalQuery.trim() ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    输入任意关键词或自然语言问题，系统将在 {retrievalScopeDocs.length} 篇文档中按相关度召回 Top {retrievalTopK} 分段并高亮命中词。
                  </p>
                ) : retrievalPreview.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    未找到匹配片段，请尝试更换查询词。
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                    {retrievalPreview.map((chunk) => {
                      const sourceDoc = docs.find((d) => d.id === chunk.docId);
                      const maxScore = Math.max(...retrievalPreview.map((c) => c.score), 1);
                      const pct = Math.max(6, Math.min(100, Math.round((chunk.score / maxScore) * 100)));
                      return (
                        <div
                          key={`${chunk.snippetId}-${chunk.docId}`}
                          className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                              [{chunk.snippetId}]
                            </span>
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              《{chunk.docTitle}》
                            </span>
                            {chunk.heading && (
                              <span className="text-slate-500 dark:text-slate-400">
                                § {chunk.heading}
                              </span>
                            )}
                            <span className="ml-auto inline-flex items-center gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              <span>{chunk.content.length} 字</span>
                              <span>·</span>
                              <span className="text-amber-700 dark:text-amber-400 font-semibold">
                                相关度 {chunk.score}
                              </span>
                            </span>
                          </div>
                          <div className="h-1 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-amber-500 dark:bg-amber-400 rounded-full transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          {chunk.matchedTerms.length > 0 && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              命中词：{chunk.matchedTerms.join(' · ')}
                            </p>
                          )}
                          <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">
                            {highlightSegments(chunk.content, chunk.matchedTerms).map((seg, i) =>
                              seg.hit ? (
                                <mark
                                  key={i}
                                  className="bg-amber-200/80 dark:bg-amber-500/30 text-slate-900 dark:text-amber-100 rounded px-0.5 font-medium"
                                >
                                  {seg.text}
                                </mark>
                              ) : (
                                <span key={i}>{seg.text}</span>
                              )
                            )}
                          </p>
                          {sourceDoc && (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => openDoc(sourceDoc)}
                                className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline"
                              >
                                打开原文档编辑
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {!activeEditor ? (
          <div className="max-w-md mx-auto pt-8 text-center">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              选择、上传或抓取知识库文档
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              支持直接粘贴公开网页链接自动提取正文、拖拽上传本地文档，或手动录入产品规范与 FAQ。
            </p>
            <div className="mt-5 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>手动新建文档</span>
              </button>
            </div>
            {error && (
              <p className="mt-4 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3.5 py-2.5 text-left">
                {error}
              </p>
            )}
          </div>
        ) : (
          <form
            onSubmit={handleSave}
            className="max-w-3xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
          >
            <div className="flex items-center justify-between gap-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {creating ? '新建知识库文档' : '编辑知识库文档'}
              </h3>
              {!creating && selectedId && (
                <div className="flex items-center gap-2">
                  {onCreateEvalSuite && onUpdateEvalSuite && (
                    <button
                      type="button"
                      disabled={!content.trim()}
                      onClick={() => setEvalGenOpen(true)}
                      title="基于当前文档内容一键生成测试问答并写入评测集"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:opacity-40 transition-colors whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>生成评测问答</span>
                    </button>
                  )}
                  {confirmDelete ? (
                    <>
                      <button
                        type="button"
                        onClick={handleDelete}
                        disabled={saving}
                        className="px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 rounded-md hover:bg-red-100 dark:hover:bg-red-900/60"
                      >
                        确认删除
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-2 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>删除</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  文档标题
                </label>
                <input
                  type="text"
                  maxLength={LIMITS.KB_TITLE}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="例如：2026 产品发布检查清单"
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  分类
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                >
                  {KNOWLEDGE_PRESET_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setEditorMode('edit')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                      editorMode === 'edit'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    编辑正文
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorMode('chunks')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                      editorMode === 'chunks'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>切片预览（{docChunksPreview.length}）</span>
                  </button>
                </div>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {content.length} / {LIMITS.KB_CONTENT}
                </span>
              </div>

              {editorMode === 'edit' ? (
                <textarea
                  rows={13}
                  maxLength={LIMITS.KB_CONTENT}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="输入可被 Agent 检索参考的背景信息，或上传文件 / 抓取网页..."
                  className="w-full px-3.5 py-3 text-sm leading-relaxed border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-sans focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
                />
              ) : (
                <div className="space-y-4">
                  {/* Chunking tuning bar */}
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-slate-600 dark:text-slate-300">切片长度</span>
                        <span className="font-mono text-slate-800 dark:text-slate-100 tabular-nums">
                          {chunkSize} 字
                        </span>
                      </div>
                      <input
                        type="range"
                        min={240}
                        max={1200}
                        step={40}
                        value={chunkSize}
                        onChange={(e) => {
                          const nextSize = Number(e.target.value);
                          const nextOverlap = Math.min(chunkOverlap, Math.max(0, nextSize - 80));
                          setChunkSize(nextSize);
                          setChunkOverlap(nextOverlap);
                          persistChunkDefaults(nextSize, nextOverlap, retrievalTopK);
                        }}
                        className="w-full accent-blue-600"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-slate-600 dark:text-slate-300">重叠窗口</span>
                        <span className="font-mono text-slate-800 dark:text-slate-100 tabular-nums">
                          {chunkOverlap} 字
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={240}
                        step={20}
                        value={chunkOverlap}
                        onChange={(e) => {
                          const nextOverlap = Number(e.target.value);
                          setChunkOverlap(nextOverlap);
                          persistChunkDefaults(chunkSize, nextOverlap, retrievalTopK);
                        }}
                        className="w-full accent-blue-600"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-slate-600 dark:text-slate-300">检索 Top-K</span>
                        <span className="font-mono text-slate-800 dark:text-slate-100 tabular-nums">
                          Top {retrievalTopK}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={12}
                        step={1}
                        value={retrievalTopK}
                        onChange={(e) => {
                          const nextK = Number(e.target.value);
                          setRetrievalTopK(nextK);
                          persistChunkDefaults(chunkSize, chunkOverlap, nextK);
                        }}
                        className="w-full accent-blue-600"
                      />
                    </div>
                  </div>

                  {/* Summary bar */}
                  {docChunksPreview.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                      当前文档正文为空，切换到「编辑正文」录入内容后即可实时预览切片效果。
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span>共切分为 {docChunksPreview.length} 个片段</span>
                        <span>
                          平均长度{' '}
                          {Math.round(
                            docChunksPreview.reduce((sum, c) => sum + c.content.length, 0) /
                              docChunksPreview.length
                          )}{' '}
                          字
                        </span>
                        <span>
                          最大 {Math.max(...docChunksPreview.map((c) => c.content.length))} 字
                        </span>
                        <span className="text-emerald-700 dark:text-emerald-400 font-sans">
                          参数已同步至检索沙盒与全局设置
                        </span>
                      </div>
                      <div className="space-y-2.5 max-h-[26rem] overflow-y-auto pr-1">
                        {docChunksPreview.map((chunk) => {
                          const ratio = Math.min(
                            100,
                            Math.round((chunk.content.length / Math.max(1, chunkSize)) * 100)
                          );
                          return (
                            <div
                              key={chunk.id}
                              className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="font-mono font-semibold text-blue-700 dark:text-blue-400 shrink-0 tabular-nums">
                                    #{String(chunk.sectionIndex).padStart(2, '0')}
                                  </span>
                                  <span className="text-slate-600 dark:text-slate-300 truncate">
                                    § {chunk.heading}
                                  </span>
                                </div>
                                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                                  {chunk.content.length} / {chunkSize} 字
                                </span>
                              </div>
                              <div className="h-1 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-blue-600 dark:bg-blue-400 rounded-full"
                                  style={{ width: `${Math.max(4, ratio)}%` }}
                                />
                              </div>
                              <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">
                                {chunk.content}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {error && (
              <p className="text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3.5 py-2.5">
                {error}
              </p>
            )}
            {savedNotice && (
              <p className="text-sm text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-lg px-3.5 py-2.5">
                {savedNotice}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="submit"
                disabled={saving || parsingFile || fetchingUrl}
                className="px-5 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
              >
                {saving ? '保存中...' : '保存文档'}
              </button>
            </div>
          </form>
        )}
      </div>

      {onCreateEvalSuite && onUpdateEvalSuite && (
        <KnowledgeEvalGenModal
          key={`${selectedId || 'new'}-${evalGenOpen ? 'open' : 'closed'}`}
          open={evalGenOpen}
          onClose={() => setEvalGenOpen(false)}
          docTitle={title}
          docContent={content}
          evalSuites={evalSuites}
          onCreateSuite={onCreateEvalSuite}
          onUpdateSuite={onUpdateEvalSuite}
          onGoToEvals={onGoToEvals}
        />
      )}
    </div>
  );
}
