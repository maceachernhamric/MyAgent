import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  BookOpen,
  Braces,
  Check,
  Columns2,
  Copy,
  ExternalLink,
  FileDown,
  FileJson,
  FileText,
  FlaskConical,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Mic,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AgentConfig,
  ChatAttachmentPayload,
  ChatMessage,
  CitationItem,
  ConversationSummary,
  CustomTool,
  EvalCase,
  EvalSuite,
  KnowledgeCitation,
  KnowledgeDoc,
  TraceStep,
} from '../types/agent';
import { CATEGORY_LABELS, TOOL_NAME_MAP } from '../lib/toolsCatalog';
import { highlightSegments } from '../lib/kbRetrieval';
import { AgentAvatar } from './AgentAvatar';
import { ArenaComparePanel } from './ArenaComparePanel';
import { PromptTemplateDrawer } from './PromptTemplateDrawer';
import {
  ContextCompressModal,
  loadContextCompression,
  saveContextCompression,
  type ContextCompressionState,
} from './ContextCompressModal';
import { estimateTextTokens, formatTokenCount } from '../lib/tokenCost';
import {
  getHarnessBadgeLabel,
  loadAgentHarness,
  subscribeAgentHarness,
} from '../lib/agentHarness';

export interface StreamingDraft {
  content: string;
  model: string;
  traceSteps: TraceStep[];
  citations: CitationItem[];
  knowledgeCitations: KnowledgeCitation[];
}

interface PlaygroundViewProps {
  agents: AgentConfig[];
  knowledgeDocs: KnowledgeDoc[];
  customTools?: CustomTool[];
  evalSuites: EvalSuite[];
  conversations: ConversationSummary[];
  activeAgentId: string | null;
  activeConversationId: string | null;
  messages: ChatMessage[];
  loadingMessages: boolean;
  sending: boolean;
  streamingDraft: StreamingDraft | null;
  chatError: string;
  onSelectAgent: (agentId: string) => void;
  onSelectConversation: (conversationId: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (conversationId: string) => void;
  onSendMessage: (
    text: string,
    attachments?: ChatAttachmentPayload[],
    options?: {
      jsonMode?: boolean;
      jsonSchema?: string;
      contextCompression?: { summary: string; keepLastMessages: number } | null;
    }
  ) => Promise<void>;
  onStopGeneration: () => void;
  onEditAndResend: (messageId: string, newText: string) => Promise<void>;
  onRetryLastResponse: () => Promise<void>;
  onAddEvalCase: (suiteId: string, newCase: Omit<EvalCase, 'id'>) => Promise<void>;
  onCreateEvalSuiteWithCase: (name: string, newCase: Omit<EvalCase, 'id'>) => Promise<void>;
  onEditAgent: (agent: AgentConfig, initialTab?: 'config' | 'harness' | 'versions') => void;
  onGoToAgents: () => void;
  onGoToEvals: () => void;
}

const TRACE_LABEL_MAP: Record<TraceStep['kind'], string> = {
  thought: '推理摘要',
  search: '搜索调用',
  url: '网页读取',
  tool_call: '函数调用',
  tool_result: '函数返回',
};

const MAX_ATTACHMENTS = 3;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const TEXT_EXT_RE = /\.(txt|md|markdown|json|csv)$/i;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function inspectJsonResponse(content: string): { isJson: boolean; valid: boolean; formatted: string } {
  const trimmed = String(content || '').trim();
  if (!trimmed) return { isJson: false, valid: false, formatted: '' };
  const fenceMatch = trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  if (!(candidate.startsWith('{') || candidate.startsWith('['))) {
    return { isJson: false, valid: false, formatted: '' };
  }
  try {
    const parsed = JSON.parse(candidate);
    return { isJson: true, valid: true, formatted: JSON.stringify(parsed, null, 2) };
  } catch {
    return { isJson: true, valid: false, formatted: '' };
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error(`读取文件「${file.name}」失败`));
    reader.readAsDataURL(file);
  });
}

export function PlaygroundView({
  agents,
  knowledgeDocs,
  customTools = [],
  evalSuites,
  conversations,
  activeAgentId,
  activeConversationId,
  messages,
  loadingMessages,
  sending,
  streamingDraft,
  chatError,
  onSelectAgent,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onSendMessage,
  onStopGeneration,
  onEditAndResend,
  onRetryLastResponse,
  onAddEvalCase,
  onCreateEvalSuiteWithCase,
  onEditAgent,
  onGoToAgents,
  onGoToEvals,
}: PlaygroundViewProps) {
  const [input, setInput] = useState('');
  const [traceOpen, setTraceOpen] = useState(true);
  const [arenaMode, setArenaMode] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [jsonMode, setJsonMode] = useState(false);
  const [jsonSchemaOpen, setJsonSchemaOpen] = useState(false);
  const [jsonSchema, setJsonSchema] = useState('');
  const [compressOpen, setCompressOpen] = useState(false);
  const [compressionState, setCompressionState] = useState<ContextCompressionState | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [selectedMsgId, setSelectedMsgId] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [convSearch, setConvSearch] = useState('');
  const [pinnedConvIds, setPinnedConvIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('lingshu-conv-pins');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [convTitleOverrides, setConvTitleOverrides] = useState<Record<string, string>>(() => {
    try {
      const raw = window.localStorage.getItem('lingshu-conv-titles');
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, string>)
        : {};
    } catch {
      return {};
    }
  });
  const [renamingConvId, setRenamingConvId] = useState<string | null>(null);
  const [renamingText, setRenamingText] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const togglePinConv = (id: string) => {
    setPinnedConvIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev];
      try {
        window.localStorage.setItem('lingshu-conv-pins', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const commitRenameConv = (id: string) => {
    const trimmed = renamingText.trim().slice(0, 60);
    setRenamingConvId(null);
    setRenamingText('');
    setConvTitleOverrides((prev) => {
      const next = { ...prev };
      if (trimmed) next[id] = trimmed;
      else delete next[id];
      try {
        window.localStorage.setItem('lingshu-conv-titles', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const getConvDisplayTitle = (conv: ConversationSummary) =>
    convTitleOverrides[conv.id]?.trim() || conv.title;

  const visibleConversations = useMemo(() => {
    const q = convSearch.trim().toLowerCase();
    const pinnedSet = new Set(pinnedConvIds);
    const filtered = conversations.filter((conv) => {
      if (!q) return true;
      const title = (convTitleOverrides[conv.id]?.trim() || conv.title).toLowerCase();
      return title.includes(q) || conv.agentName.toLowerCase().includes(q);
    });
    return [...filtered].sort((a, b) => {
      const ap = pinnedSet.has(a.id) ? 1 : 0;
      const bp = pinnedSet.has(b.id) ? 1 : 0;
      return bp - ap;
    });
  }, [conversations, convSearch, pinnedConvIds, convTitleOverrides]);

  // Multimodal attachment state
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachmentPayload[]>([]);
  const [attachmentError, setAttachmentError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // One-click convert Q&A to eval case modal state
  const [evalModalOpen, setEvalModalOpen] = useState(false);
  const [evalPrompt, setEvalPrompt] = useState('');
  const [evalSuiteId, setEvalSuiteId] = useState<string>('');
  const [newSuiteName, setNewSuiteName] = useState('');
  const [evalKeywords, setEvalKeywords] = useState('');
  const [evalCriteria, setEvalCriteria] = useState('');
  const [evalSaving, setEvalSaving] = useState(false);
  const [evalError, setEvalError] = useState('');
  const [evalSavedHint, setEvalSavedHint] = useState(false);

  // Voice input (MediaRecorder -> /api/audio/transcribe) state
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voiceNotice, setVoiceNotice] = useState('');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<number | null>(null);

  // Neural TTS read-aloud (/api/audio/tts) state
  const [ttsLoadingMsgId, setTtsLoadingMsgId] = useState<string | null>(null);
  const [ttsPlayingMsgId, setTtsPlayingMsgId] = useState<string | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const ttsCacheRef = useRef<Map<string, string>>(new Map());

  const activeAgent = useMemo(
    () => agents.find((a) => a.id === activeAgentId) || agents[0] || null,
    [agents, activeAgentId]
  );

  const [harnessRev, setHarnessRev] = useState(0);
  useEffect(() => {
    return subscribeAgentHarness((changedId) => {
      if (!changedId || changedId === activeAgent?.id) {
        setHarnessRev((r) => r + 1);
      }
    });
  }, [activeAgent?.id]);

  const activeHarness = useMemo(
    () => loadAgentHarness(activeAgent?.id),
    [activeAgent?.id, activeAgent?.updatedAt, harnessRev]
  );

  const attachedDocs = useMemo(() => {
    if (!activeAgent) return [];
    const set = new Set(activeAgent.knowledgeIds);
    return knowledgeDocs.filter((d) => set.has(d.id));
  }, [activeAgent, knowledgeDocs]);

  const assistantMessages = useMemo(
    () => messages.filter((m) => m.role === 'assistant'),
    [messages]
  );

  const lastMessageId = messages[messages.length - 1]?.id || null;
  const hasUserMessage = messages.some((m) => m.role === 'user');

  const inspectedMessage = useMemo(() => {
    if (sending && streamingDraft) return null;
    if (selectedMsgId) {
      const found = assistantMessages.find((m) => m.id === selectedMsgId);
      if (found) return found;
    }
    return assistantMessages[assistantMessages.length - 1] || null;
  }, [assistantMessages, selectedMsgId, sending, streamingDraft]);

  const liveTraceSteps =
    sending && streamingDraft ? streamingDraft.traceSteps : inspectedMessage?.traceSteps || [];
  const liveKbCitations =
    sending && streamingDraft
      ? streamingDraft.knowledgeCitations
      : inspectedMessage?.knowledgeCitations || [];
  const traceSubtitle =
    sending && streamingDraft
      ? `${streamingDraft.model} · 实时执行中`
      : inspectedMessage
        ? `${inspectedMessage.model} · ${inspectedMessage.latencyMs} ms`
        : '点击任意回复查看步骤详情';

  useEffect(() => {
    setCompressionState(loadContextCompression(activeConversationId));
  }, [activeConversationId]);

  const estContextTokens = useMemo(() => {
    if (messages.length === 0) return 0;
    if (compressionState) {
      const kept = messages.slice(-compressionState.keepLastMessages);
      return (
        estimateTextTokens(compressionState.summary) +
        kept.reduce((sum, m) => sum + estimateTextTokens(m.content), 0)
      );
    }
    return messages.reduce((sum, m) => sum + estimateTextTokens(m.content), 0);
  }, [messages, compressionState]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending, streamingDraft?.content]);

  const stopTtsPlayback = () => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
      audioElRef.current = null;
    }
    setTtsPlayingMsgId(null);
  };

  useEffect(() => {
    stopTtsPlayback();
  }, [activeConversationId]);

  useEffect(() => {
    return () => {
      if (voiceTimerRef.current !== null) {
        window.clearInterval(voiceTimerRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
    };
  }, []);

  const stopRecordingTracks = () => {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
  };

  const transcribeRecordedBlob = async (blob: Blob, mimeType: string) => {
    if (blob.size === 0) {
      setVoiceNotice('未录制到有效音频，请重试。');
      return;
    }
    setTranscribing(true);
    setVoiceNotice('');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('读取录音数据失败'));
        reader.readAsDataURL(blob);
      });
      const commaIdx = dataUrl.indexOf(',');
      const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
      if (!dataBase64) throw new Error('音频编码失败');

      const res = await fetch('/api/audio/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataBase64, mimeType }),
      });
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || '语音识别失败');
      }
      const text = (data.text || '').trim();
      if (!text) {
        setVoiceNotice('未识别到清晰语音内容，请靠近麦克风重试。');
        return;
      }
      setInput((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
    } catch (err) {
      setVoiceNotice(err instanceof Error ? err.message : '语音识别失败，请稍后重试。');
    } finally {
      setTranscribing(false);
    }
  };

  const handleToggleVoiceInput = async () => {
    if (transcribing) return;
    if (recording) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setRecording(false);
      stopRecordingTracks();
      return;
    }

    setVoiceNotice('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceNotice('当前浏览器环境不支持麦克风录音。');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(
        (m) => MediaRecorder.isTypeSupported(m)
      );
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      const effectiveMime = (recorder.mimeType || preferredMime || 'audio/webm').split(';')[0];

      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };
      recorder.onstop = () => {
        const blob = new Blob(audioChunksRef.current, { type: effectiveMime });
        audioChunksRef.current = [];
        stopRecordingTracks();
        setRecording(false);
        setVoiceSeconds(0);
        void transcribeRecordedBlob(blob, effectiveMime);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setVoiceSeconds(0);
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceSeconds((prev) => {
          if (prev >= 59) {
            if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
              mediaRecorderRef.current.stop();
            }
            return 60;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err) {
      stopRecordingTracks();
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? '未获得麦克风权限，请在浏览器地址栏允许访问麦克风。'
          : '无法启动麦克风录音，请检查设备权限。';
      setVoiceNotice(msg);
    }
  };

  const handleToggleTts = async (msgId: string, content: string) => {
    if (ttsPlayingMsgId === msgId) {
      stopTtsPlayback();
      return;
    }
    stopTtsPlayback();
    setVoiceNotice('');

    const cachedSrc = ttsCacheRef.current.get(msgId);
    const playAudioSrc = async (src: string) => {
      const audio = new Audio(src);
      audioElRef.current = audio;
      audio.onended = () => {
        setTtsPlayingMsgId((prev) => (prev === msgId ? null : prev));
        audioElRef.current = null;
      };
      audio.onerror = () => {
        setTtsPlayingMsgId(null);
        setVoiceNotice('音频播放失败，请重试。');
        audioElRef.current = null;
      };
      setTtsPlayingMsgId(msgId);
      await audio.play();
    };

    if (cachedSrc) {
      try {
        await playAudioSrc(cachedSrc);
      } catch {
        setTtsPlayingMsgId(null);
      }
      return;
    }

    setTtsLoadingMsgId(msgId);
    try {
      const res = await fetch('/api/audio/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: content, voice: 'Kore' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || '语音合成失败');
      }
      const src = `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`;
      ttsCacheRef.current.set(msgId, src);
      await playAudioSrc(src);
    } catch (err) {
      setVoiceNotice(err instanceof Error ? err.message : '语音合成失败，请稍后重试。');
    } finally {
      setTtsLoadingMsgId((prev) => (prev === msgId ? null : prev));
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsgId(id);
      setTimeout(() => setCopiedMsgId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const handleExportMarkdown = () => {
    if (!activeAgent || messages.length === 0) return;
    const activeConv = conversations.find((c) => c.id === activeConversationId);
    const convTitle =
      (activeConv ? getConvDisplayTitle(activeConv) : '') ||
      messages[0]?.content.slice(0, 40) ||
      `${activeAgent.name} 对话记录`;
    const exportedAt = new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());

    const lines: string[] = [
      `# ${convTitle}`,
      '',
      `- **Agent**：${activeAgent.name}`,
      `- **模型**：\`${activeAgent.model}\``,
      `- **导出时间**：${exportedAt}`,
      `- **消息轮次**：${messages.length} 条`,
      '',
      '---',
      '',
    ];

    messages.forEach((msg) => {
      const heading = msg.role === 'user' ? '### 用户' : `### ${activeAgent.name}`;
      const metaParts: string[] = [];
      if (msg.role === 'assistant' && msg.latencyMs > 0) {
        metaParts.push(`${msg.latencyMs} ms`);
      }
      if (msg.role === 'assistant' && msg.model) {
        metaParts.push(msg.model);
      }
      lines.push(metaParts.length > 0 ? `${heading}（${metaParts.join(' · ')}）` : heading);
      lines.push('');

      if (msg.attachments && msg.attachments.length > 0) {
        const names = msg.attachments.map((a) => `\`${a.name}\``).join('、');
        lines.push(`> 附件：${names}`);
        lines.push('');
      }

      lines.push(msg.content || '（空消息）');
      lines.push('');

      if (msg.knowledgeCitations && msg.knowledgeCitations.length > 0) {
        lines.push('**知识库引用：**');
        msg.knowledgeCitations.forEach((kc) => {
          lines.push(`- 《${kc.docTitle}》：${kc.content.replace(/\s+/g, ' ').trim()}`);
        });
        lines.push('');
      }

      if (msg.citations && msg.citations.length > 0) {
        lines.push('**网页来源引用：**');
        msg.citations.forEach((c) => {
          lines.push(`- [${c.title || c.url}](${c.url})`);
        });
        lines.push('');
      }

      lines.push('---');
      lines.push('');
    });

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = `${activeAgent.name}-${new Date().toISOString().slice(0, 10)}`
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .slice(0, 64);
    link.href = url;
    link.download = `${safeName}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const appendFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setAttachmentError('');

    const remaining = MAX_ATTACHMENTS - pendingAttachments.length;
    if (remaining <= 0) {
      setAttachmentError(`单条消息最多添加 ${MAX_ATTACHMENTS} 个附件。`);
      return;
    }

    const accepted: ChatAttachmentPayload[] = [];
    const errors: string[] = [];

    for (const file of files.slice(0, remaining)) {
      const mime = (file.type || '').toLowerCase();
      if (ALLOWED_IMAGE_TYPES.has(mime)) {
        if (file.size > MAX_IMAGE_BYTES) {
          errors.push(`图片「${file.name}」超过 4 MB 限制。`);
          continue;
        }
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const commaIdx = dataUrl.indexOf(',');
          const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
          if (!dataBase64) throw new Error('编码失败');
          accepted.push({
            name: file.name || 'clipboard-image.png',
            mimeType: mime,
            kind: 'image',
            sizeBytes: file.size,
            dataBase64,
            previewUrl: dataUrl,
          });
        } catch {
          errors.push(`无法读取图片「${file.name}」。`);
        }
      } else if (mime === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        if (file.size > MAX_PDF_BYTES) {
          errors.push(`PDF「${file.name}」超过 5 MB 限制。`);
          continue;
        }
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const commaIdx = dataUrl.indexOf(',');
          const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
          if (!dataBase64) throw new Error('编码失败');
          accepted.push({
            name: file.name,
            mimeType: 'application/pdf',
            kind: 'pdf',
            sizeBytes: file.size,
            dataBase64,
          });
        } catch {
          errors.push(`无法读取 PDF「${file.name}」。`);
        }
      } else if (
        mime.startsWith('text/') ||
        mime === 'application/json' ||
        TEXT_EXT_RE.test(file.name)
      ) {
        if (file.size > MAX_TEXT_BYTES) {
          errors.push(`文本文件「${file.name}」超过 2 MB 限制。`);
          continue;
        }
        try {
          const textContent = (await file.text()).slice(0, 24000);
          accepted.push({
            name: file.name,
            mimeType: mime || 'text/plain',
            kind: 'text',
            sizeBytes: file.size,
            textContent,
          });
        } catch {
          errors.push(`无法读取文本文件「${file.name}」。`);
        }
      } else {
        errors.push(`不支持的文件格式：${file.name}（支持 PNG/JPEG/WebP、PDF 及 TXT/MD/JSON/CSV）。`);
      }
    }

    if (files.length > remaining) {
      errors.push(`最多同时附加 ${MAX_ATTACHMENTS} 个文件，超出的已自动忽略。`);
    }
    if (accepted.length > 0) {
      setPendingAttachments((prev) => [...prev, ...accepted].slice(0, MAX_ATTACHMENTS));
    }
    if (errors.length > 0) {
      setAttachmentError(errors.join(' '));
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    void appendFiles(list);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void appendFiles(files);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLFormElement>) => {
    e.preventDefault();
    setDragOver(false);
    const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
    void appendFiles(files);
  };

  const openConvertToEvalModal = (assistantMsgIndex: number) => {
    let promptText = '';
    for (let i = assistantMsgIndex - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        promptText = messages[i].content;
        break;
      }
    }
    const targetSuite = evalSuites[0]?.id || '__new__';
    setEvalPrompt(promptText);
    setEvalSuiteId(targetSuite);
    setNewSuiteName(activeAgent ? `${activeAgent.name} 回归集` : '对话转存评测集');
    setEvalKeywords('');
    setEvalCriteria('');
    setEvalError('');
    setEvalSavedHint(false);
    setEvalModalOpen(true);
  };

  const handleSaveEvalCase = async (e: React.FormEvent) => {
    e.preventDefault();
    const promptTrimmed = evalPrompt.trim();
    if (!promptTrimmed) {
      setEvalError('请输入测试问题。');
      return;
    }
    if (evalSuiteId === '__new__' && !newSuiteName.trim()) {
      setEvalError('请输入新建评测集的名称。');
      return;
    }
    const keywords = evalKeywords
      .split(/[,，、\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);

    const newCase: Omit<EvalCase, 'id'> = {
      prompt: promptTrimmed.slice(0, 4000),
      expectedKeywords: keywords,
      judgeCriteria: evalCriteria.trim().slice(0, 1000),
    };

    setEvalSaving(true);
    setEvalError('');
    try {
      if (evalSuiteId === '__new__') {
        await onCreateEvalSuiteWithCase(newSuiteName.trim(), newCase);
      } else {
        await onAddEvalCase(evalSuiteId, newCase);
      }
      setEvalSavedHint(true);
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : '保存评测用例失败');
    } finally {
      setEvalSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if ((!trimmed && pendingAttachments.length === 0) || sending || !activeAgent) return;
    const toSend = pendingAttachments;
    const finalPrompt = trimmed || '请分析附件内容。';
    setInput('');
    setPendingAttachments([]);
    setAttachmentError('');
    setSelectedMsgId(null);
    await onSendMessage(finalPrompt, toSend.length > 0 ? toSend : undefined, {
      jsonMode,
      jsonSchema: jsonMode ? jsonSchema : undefined,
      contextCompression: compressionState
        ? {
            summary: compressionState.summary,
            keepLastMessages: compressionState.keepLastMessages,
          }
        : null,
    });
  };

  const slashQueryMatch = !slashDismissed ? input.match(/^\/([^\s]*)$/) : null;
  const slashQuery = slashQueryMatch ? slashQueryMatch[1].toLowerCase() : null;
  const slashCommands = useMemo(() => {
    const items = [
      {
        cmd: '/tpl',
        alias: ['template', '模板'],
        label: '变量模板库',
        desc: '表单化填充常用提示词模板',
        disabled: sending,
        run: () => setTemplateOpen(true),
      },
      {
        cmd: '/json',
        alias: ['schema', '结构化'],
        label: jsonMode ? '关闭 JSON 模式' : '开启 JSON 模式',
        desc: '切换强制结构化 JSON 输出与校验',
        disabled: sending,
        run: () => {
          const next = !jsonMode;
          setJsonMode(next);
          setJsonSchemaOpen(next);
        },
      },
      {
        cmd: '/compress',
        alias: ['summary', '压缩'],
        label: '上下文压缩',
        desc: `将早期对话压缩为摘要（当前约 ${formatTokenCount(estContextTokens)} Token）`,
        disabled: messages.length === 0,
        run: () => setCompressOpen(true),
      },
      {
        cmd: '/arena',
        alias: ['compare', '对比'],
        label: 'Arena 双模型对比',
        desc: '并排比较两个 Agent 或模型回答',
        disabled: false,
        run: () => setArenaMode(true),
      },
      {
        cmd: '/export',
        alias: ['md', '导出'],
        label: '导出 Markdown',
        desc: '下载当前会话为 .md 文档',
        disabled: messages.length === 0,
        run: () => handleExportMarkdown(),
      },
      {
        cmd: '/harness',
        alias: ['guard', '护栏', '校验'],
        label: 'Harness 护栏配置',
        desc: '调整轮次上限、防死循环、引用约束与核验环',
        disabled: !activeAgent,
        run: () => activeAgent && onEditAgent(activeAgent, 'harness'),
      },
      {
        cmd: '/new',
        alias: ['reset', '新建'],
        label: '新建会话',
        desc: '开启全新的多轮调试对话',
        disabled: sending,
        run: () => onNewConversation(),
      },
      {
        cmd: '/clear',
        alias: ['清空'],
        label: '清空输入框',
        desc: '移除当前输入的草稿文本',
        disabled: false,
        run: () => setInput(''),
      },
    ];
    if (slashQuery === null) return [];
    if (!slashQuery) return items;
    return items.filter(
      (it) =>
        it.cmd.slice(1).includes(slashQuery) ||
        it.label.toLowerCase().includes(slashQuery) ||
        it.alias.some((a) => a.toLowerCase().includes(slashQuery))
    );
  }, [slashQuery, sending, jsonMode, estContextTokens, messages.length, onNewConversation]);

  const executeSlashItem = (item: (typeof slashCommands)[number]) => {
    if (item.disabled) return;
    setInput('');
    setSlashDismissed(false);
    setSlashIndex(0);
    item.run();
  };

  const handleConfirmEdit = async (messageId: string) => {
    const trimmed = editingText.trim();
    if (!trimmed || sending) return;
    setEditingMsgId(null);
    setEditingText('');
    setSelectedMsgId(null);
    await onEditAndResend(messageId, trimmed);
  };

  if (agents.length === 0) {
    return (
      <div className="p-8 max-w-2xl mx-auto">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            请先创建一个 Agent
          </h3>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            前往「我的 Agent」新建或一键导入模板，即可在此进行多轮流式对话调试与执行轨迹审查。
          </p>
          <button
            type="button"
            onClick={onGoToAgents}
            className="mt-5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
          >
            前往 Agent 工坊
          </button>
        </div>
      </div>
    );
  }

  const tracePanelContent = (
    <div className="flex flex-col h-full">
      <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">执行轨迹</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate tabular-nums">
            {traceSubtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setTraceOpen(false)}
          aria-label="关闭轨迹面板"
          className="xl:hidden p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {attachedDocs.length > 0 && (
          <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              当前挂载知识库
            </p>
            <ul className="space-y-1">
              {attachedDocs.map((doc) => (
                <li key={doc.id} className="text-xs text-slate-700 dark:text-slate-300 truncate">
                  {doc.title} ·{' '}
                  <span className="tabular-nums text-slate-500 dark:text-slate-400">
                    {doc.charCount} 字
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {liveKbCitations.length > 0 && (
          <div className="pb-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>检索命中片段</span>
              </span>
              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {liveKbCitations.length} 段
              </span>
            </div>
            <div className="space-y-1.5">
              {liveKbCitations.map((kc) => (
                <div
                  key={kc.snippetId}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2 text-slate-800 dark:text-slate-200">
                    <span className="font-mono font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                      [{kc.snippetId}]
                    </span>
                    <span className="truncate flex-1">{kc.docTitle}</span>
                    <span className="font-mono text-slate-400 tabular-nums shrink-0">
                      {kc.score}
                    </span>
                  </div>
                  {kc.heading && (
                    <div className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      § {kc.heading}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {!sending && !inspectedMessage ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            发送消息后，这里会实时流式展示模型推理摘要、工具调用参数、返回结果与网页来源。
          </p>
        ) : liveTraceSteps.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {sending
              ? '正在等待模型输出推理或工具调用步骤...'
              : '本次回复未产生额外的推理摘要或工具调用步骤。'}
          </p>
        ) : (
          <div className="space-y-3">
            {liveTraceSteps.map((step, idx) => (
              <div
                key={`${idx}-${step.kind}`}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {step.title}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 shrink-0">
                    {TRACE_LABEL_MAP[step.kind]}
                  </span>
                </div>
                <pre className="mt-2 text-[11px] font-mono text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-words leading-relaxed max-h-40 overflow-y-auto">
                  {step.detail}
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  if (arenaMode) {
    return (
      <div className="h-[calc(100vh-4rem)] flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950">
        <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-3 shrink-0">
          <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setArenaMode(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>单聊调试</span>
            </button>
            <button
              type="button"
              onClick={() => setArenaMode(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>Arena 对比</span>
            </button>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
            并行流式输出对比不同 Agent 或模型的效果与耗时
          </span>
        </div>
        <ArenaComparePanel
          agents={agents}
          knowledgeDocs={knowledgeDocs}
          customTools={customTools}
          onSwitchToSingle={(agent) => {
            onSelectAgent(agent.id);
            setArenaMode(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-4rem)] flex overflow-hidden bg-slate-50 dark:bg-slate-950 relative">
      {/* Left Conversation History Pane */}
      <aside className="hidden md:flex w-60 xl:w-64 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex-col shrink-0">
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
            当前调试 Agent
          </label>
          <select
            value={activeAgent?.id || ''}
            onChange={(e) => onSelectAgent(e.target.value)}
            className="w-full px-2.5 py-2 text-sm font-medium bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onNewConversation}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新建对话</span>
          </button>

          {conversations.length > 0 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={convSearch}
                onChange={(e) => setConvSearch(e.target.value)}
                placeholder="搜索历史会话..."
                className="w-full pl-8 pr-6 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              {convSearch && (
                <button
                  type="button"
                  onClick={() => setConvSearch('')}
                  aria-label="清空搜索"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {conversations.length === 0 ? (
            <p className="px-3 py-4 text-xs text-slate-400 dark:text-slate-500 text-center">
              暂无历史对话，发送首条消息后自动保存。
            </p>
          ) : visibleConversations.length === 0 ? (
            <p className="px-3 py-4 text-xs text-slate-400 dark:text-slate-500 text-center">
              未找到匹配的历史会话。
            </p>
          ) : (
            visibleConversations.map((conv) => {
              const active = conv.id === activeConversationId;
              const isPinned = pinnedConvIds.includes(conv.id);
              const isRenaming = renamingConvId === conv.id;
              const displayTitle = getConvDisplayTitle(conv);
              return (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-200'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                  onClick={() => {
                    if (!isRenaming) onSelectConversation(conv.id);
                  }}
                >
                  <div className="min-w-0 flex-1">
                    {isRenaming ? (
                      <input
                        type="text"
                        autoFocus
                        value={renamingText}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenamingText(e.target.value)}
                        onBlur={() => commitRenameConv(conv.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitRenameConv(conv.id);
                          } else if (e.key === 'Escape') {
                            setRenamingConvId(null);
                            setRenamingText('');
                          }
                        }}
                        className="w-full px-1.5 py-0.5 text-xs bg-white dark:bg-slate-900 border border-blue-500 rounded text-slate-900 dark:text-slate-100 focus:outline-none"
                      />
                    ) : (
                      <div className="flex items-center gap-1 min-w-0">
                        {isPinned && (
                          <Pin className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                        )}
                        <span className="text-xs font-medium truncate">{displayTitle}</span>
                      </div>
                    )}
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {conv.agentName} ·{' '}
                      <span className="tabular-nums">{conv.messageCount} 条</span>
                    </div>
                  </div>
                  {!isRenaming && (
                    <div
                      className={`flex items-center shrink-0 transition-opacity ${
                        active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          togglePinConv(conv.id);
                        }}
                        title={isPinned ? '取消置顶' : '置顶会话'}
                        aria-label={isPinned ? `取消置顶 ${displayTitle}` : `置顶 ${displayTitle}`}
                        className={`p-1 transition-colors ${
                          isPinned
                            ? 'text-blue-600 dark:text-blue-400 hover:text-slate-600 dark:hover:text-slate-300'
                            : 'text-slate-400 hover:text-blue-700 dark:hover:text-blue-400'
                        }`}
                      >
                        {isPinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenamingConvId(conv.id);
                          setRenamingText(displayTitle);
                        }}
                        title="重命名会话"
                        aria-label={`重命名会话 ${displayTitle}`}
                        className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteConversation(conv.id);
                        }}
                        title="删除对话"
                        aria-label={`删除对话 ${displayTitle}`}
                        className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Center Chat Viewport */}
      <div className="flex-1 flex flex-col min-w-0 bg-white dark:bg-slate-950">
        {activeAgent && (
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <AgentAvatar name={activeAgent.name} avatarKey={activeAgent.avatarKey} size="sm" />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {activeAgent.name}
                  </span>
                  <span className="hidden sm:inline text-xs text-slate-400">·</span>
                  <span className="hidden sm:inline text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {activeAgent.model}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {CATEGORY_LABELS[activeAgent.category]}
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span className="tabular-nums">{activeAgent.enabledTools.length} 项工具</span>
                  {attachedDocs.length > 0 && (
                    <>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span className="tabular-nums">{attachedDocs.length} 篇知识文档</span>
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onEditAgent(activeAgent, 'harness')}
                title="点击配置此 Agent 的 Harness 运行时护栏（轮次/防死循环/引用/核验环）"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  activeHarness.enabled
                    ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50'
                    : 'text-slate-600 dark:text-slate-300 border-transparent hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">{getHarnessBadgeLabel(activeHarness)}</span>
                <span className="lg:hidden hidden sm:inline">Harness</span>
              </button>
              <button
                type="button"
                onClick={() => setArenaMode(true)}
                title="切换到双 Agent / 双模型并排对比对话（Arena）"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 hover:bg-blue-100 dark:hover:bg-blue-900/50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Arena 对比</span>
              </button>
              <button
                type="button"
                disabled={messages.length === 0}
                onClick={() => setCompressOpen(true)}
                title={
                  compressionState
                    ? `已启用上下文压缩（保留最近 ${Math.round(compressionState.keepLastMessages / 2)} 轮，约 ${formatTokenCount(estContextTokens)} Token）`
                    : `压缩早期历史对话为摘要以节省 Token（当前约 ${formatTokenCount(estContextTokens)} Token）`
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 border ${
                  compressionState
                    ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50'
                    : 'text-slate-600 dark:text-slate-300 border-transparent hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {compressionState ? '已压缩' : '上下文压缩'}
                </span>
                {messages.length > 0 && (
                  <span className="font-mono text-[10px] opacity-80 tabular-nums hidden md:inline">
                    {formatTokenCount(estContextTokens)}
                  </span>
                )}
              </button>
              <button
                type="button"
                disabled={messages.length === 0}
                onClick={handleExportMarkdown}
                title="导出当前对话为 Markdown 文档"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">导出 MD</span>
              </button>
              <button
                type="button"
                onClick={() => onEditAgent(activeAgent)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">配置</span>
              </button>
              <button
                type="button"
                onClick={() => setTraceOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {traceOpen ? (
                  <PanelRightClose className="w-3.5 h-3.5" />
                ) : (
                  <PanelRightOpen className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">轨迹</span>
                {liveTraceSteps.length > 0 && (
                  <span className="font-mono text-[11px] text-blue-700 dark:text-blue-400 tabular-nums">
                    ({liveTraceSteps.length})
                  </span>
                )}
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-6">
          {loadingMessages ? (
            <div className="max-w-3xl mx-auto space-y-4">
              <div className="h-14 bg-slate-100 dark:bg-slate-800 rounded-xl w-2/3 ml-auto animate-pulse" />
              <div className="h-24 bg-slate-100 dark:bg-slate-800 rounded-xl w-4/5 animate-pulse" />
            </div>
          ) : messages.length === 0 && !sending ? (
            <div className="max-w-2xl mx-auto pt-8 text-center">
              {activeAgent && (
                <>
                  <div className="flex justify-center">
                    <AgentAvatar
                      name={activeAgent.name}
                      avatarKey={activeAgent.avatarKey}
                      size="lg"
                    />
                  </div>
                  <h3 className="mt-4 text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {activeAgent.name}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-lg mx-auto">
                    {activeAgent.description || '发送一条消息开始流式调试当前智能体。'}
                  </p>
                  {activeAgent.enabledTools.length > 0 && (
                    <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                      已启用：
                      {activeAgent.enabledTools.map((id) => TOOL_NAME_MAP[id] || id).join(' · ')}
                    </p>
                  )}

                  {activeAgent.starterPrompts.length > 0 && (
                    <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                      {activeAgent.starterPrompts.map((prompt, idx) => (
                        <button
                          key={`${idx}-${prompt}`}
                          type="button"
                          onClick={() => void onSendMessage(prompt)}
                          className="p-3.5 text-sm text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl hover:border-blue-300 dark:hover:border-blue-700 hover:bg-blue-50/40 dark:hover:bg-blue-950/40 transition-colors leading-relaxed"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-6">
              {messages.map((msg, msgIndex) => {
                const isUser = msg.role === 'user';
                const isInspected = !isUser && !sending && inspectedMessage?.id === msg.id;
                const isLastMessage = msg.id === lastMessageId;
                const isEditing = editingMsgId === msg.id;

                if (isUser) {
                  return (
                    <div key={msg.id} className="group flex flex-col items-end gap-1.5">
                      {isEditing ? (
                        <div className="w-full max-w-[85%] bg-white dark:bg-slate-900 border border-blue-400 dark:border-blue-600 rounded-xl p-3 space-y-2.5">
                          <textarea
                            rows={3}
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            className="w-full text-sm bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none resize-y leading-relaxed"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(null);
                                setEditingText('');
                              }}
                              className="px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              disabled={!editingText.trim() || sending}
                              onClick={() => void handleConfirmEdit(msg.id)}
                              className="px-3 py-1 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
                            >
                              保存并重发
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="flex flex-wrap justify-end gap-1.5 max-w-[82%]">
                              {msg.attachments.map((att, idx) => (
                                <span
                                  key={`${msg.id}-att-${idx}`}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-md"
                                >
                                  {att.kind === 'image' ? (
                                    <ImageIcon className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                                  ) : (
                                    <FileText className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                                  )}
                                  <span className="max-w-[160px] truncate">{att.name}</span>
                                  <span className="text-slate-400 tabular-nums shrink-0">
                                    {formatBytes(att.sizeBytes)}
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="max-w-[82%] px-4 py-3 text-sm leading-relaxed text-white bg-blue-700 rounded-2xl rounded-tr-sm whitespace-pre-wrap">
                            {msg.content}
                          </div>
                          {!sending && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(msg.id);
                                setEditingText(msg.content);
                              }}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-opacity"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>编辑重发</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  );
                }

                return (
                  <div
                    key={msg.id}
                    onClick={() => setSelectedMsgId(msg.id)}
                    className={`rounded-xl border p-5 transition-colors cursor-pointer ${
                      isInspected
                        ? 'border-blue-200 dark:border-blue-800 bg-blue-50/20 dark:bg-blue-950/25'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100 dark:border-slate-800">
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          {activeAgent?.name || 'Agent'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{msg.model}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{msg.latencyMs} ms</span>
                        {msg.traceSteps.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{msg.traceSteps.length} 步轨迹</span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-3 shrink-0 flex-wrap justify-end">
                        <button
                          type="button"
                          disabled={ttsLoadingMsgId === msg.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleToggleTts(msg.id, msg.content);
                          }}
                          title={ttsPlayingMsgId === msg.id ? '停止朗读' : '语音朗读回复'}
                          className={`inline-flex items-center gap-1 text-xs whitespace-nowrap transition-colors ${
                            ttsPlayingMsgId === msg.id
                              ? 'text-blue-700 dark:text-blue-400 font-medium'
                              : 'text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400'
                          }`}
                        >
                          {ttsLoadingMsgId === msg.id ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span className="hidden sm:inline">合成中</span>
                            </>
                          ) : ttsPlayingMsgId === msg.id ? (
                            <>
                              <VolumeX className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">停止朗读</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">朗读</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openConvertToEvalModal(msgIndex);
                          }}
                          className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 whitespace-nowrap"
                        >
                          <FlaskConical className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">转为评测用例</span>
                        </button>
                        {isLastMessage && !sending && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onRetryLastResponse();
                            }}
                            className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>重新生成</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleCopy(msg.id, msg.content);
                          }}
                          className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                        >
                          {copiedMsgId === msg.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                              <span className="text-emerald-700 dark:text-emerald-400">已复制</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>复制</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {(() => {
                      const jsonCheck = inspectJsonResponse(msg.content);
                      if (!jsonCheck.isJson) return null;
                      return (
                        <div
                          className={`mb-3 px-3 py-1.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                            jsonCheck.valid
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300'
                              : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300'
                          }`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <FileJson className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {jsonCheck.valid ? 'JSON 结构化校验通过' : '检测到 JSON 片段，但语法解析未通过'}
                            </span>
                          </span>
                          {jsonCheck.valid && (
                            <button
                              type="button"
                              onClick={() => void handleCopy(`${msg.id}-json`, jsonCheck.formatted)}
                              className="font-medium hover:underline"
                            >
                              {copiedMsgId === `${msg.id}-json` ? '已复制格式化 JSON' : '复制格式化 JSON'}
                            </button>
                          )}
                        </div>
                      );
                    })()}

                    <div className="agent-markdown break-words">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                    </div>

                    {msg.knowledgeCitations && msg.knowledgeCitations.length > 0 && (
                      <div
                        className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <p className="text-xs font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                          <span>知识库引用片段（{msg.knowledgeCitations.length}）</span>
                        </p>
                        <div className="space-y-2">
                          {msg.knowledgeCitations.map((kc) => (
                            <details
                              key={`${msg.id}-${kc.snippetId}`}
                              className="group bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg"
                            >
                              <summary className="px-3 py-2 cursor-pointer flex flex-wrap items-center gap-2 text-xs select-none">
                                <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                                  [{kc.snippetId}]
                                </span>
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  《{kc.docTitle}》
                                </span>
                                {kc.heading && (
                                  <span className="text-slate-500 dark:text-slate-400">
                                    § {kc.heading}
                                  </span>
                                )}
                                <span className="ml-auto font-mono text-[11px] text-slate-400 tabular-nums">
                                  相关度 {kc.score}
                                </span>
                              </summary>
                              <div className="px-3 pb-3 pt-1 border-t border-slate-200/70 dark:border-slate-700 space-y-2">
                                {kc.matchedTerms.length > 0 && (
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                    命中词：{kc.matchedTerms.join(' · ')}
                                  </p>
                                )}
                                <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">
                                  {highlightSegments(kc.content, kc.matchedTerms).map((seg, i) =>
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
                              </div>
                            </details>
                          ))}
                        </div>
                      </div>
                    )}

                    {msg.citations.length > 0 && (
                      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                        <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                          来源引用
                        </p>
                        <ul className="space-y-1">
                          {msg.citations.map((cit, idx) => (
                            <li key={`${cit.url}-${idx}`}>
                              <a
                                href={cit.url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1.5 text-xs text-blue-700 dark:text-blue-400 hover:underline break-all"
                              >
                                <ExternalLink className="w-3 h-3 shrink-0" />
                                <span>{cit.title || cit.url}</span>
                              </a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Live Streaming Assistant Bubble */}
              {sending && streamingDraft && (
                <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/20 dark:bg-blue-950/25 p-5">
                  <div className="flex items-center gap-2 pb-3 mb-3 border-b border-blue-100 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-300">
                    <span className="font-medium">{activeAgent?.name || 'Agent'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{streamingDraft.model}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {streamingDraft.content ? '正在流式生成...' : '正在推理与调度工具...'}
                    </span>
                  </div>

                  {streamingDraft.content ? (
                    <div className="agent-markdown break-words">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {streamingDraft.content}
                      </ReactMarkdown>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="h-3.5 bg-slate-200/80 dark:bg-slate-800 rounded w-3/4 animate-pulse" />
                      <div className="h-3.5 bg-slate-200/80 dark:bg-slate-800 rounded w-1/2 animate-pulse" />
                    </div>
                  )}

                  {streamingDraft.knowledgeCitations.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-blue-100 dark:border-blue-900 space-y-2">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        <span>已检索引用片段（{streamingDraft.knowledgeCitations.length}）</span>
                      </p>
                      <div className="space-y-1.5">
                        {streamingDraft.knowledgeCitations.map((kc) => (
                          <details
                            key={`stream-${kc.snippetId}`}
                            className="bg-white/70 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 rounded-lg"
                          >
                            <summary className="px-3 py-1.5 cursor-pointer flex flex-wrap items-center gap-2 text-xs select-none">
                              <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                                [{kc.snippetId}]
                              </span>
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                《{kc.docTitle}》
                              </span>
                              {kc.heading && (
                                <span className="text-slate-500 dark:text-slate-400">
                                  § {kc.heading}
                                </span>
                              )}
                            </summary>
                            <p className="px-3 pb-2.5 pt-1 border-t border-slate-200/70 dark:border-slate-700 text-xs leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">
                              {highlightSegments(kc.content, kc.matchedTerms).map((seg, i) =>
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
                          </details>
                        ))}
                      </div>
                    </div>
                  )}

                  {streamingDraft.citations.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-blue-100 dark:border-blue-900">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                        实时捕获来源
                      </p>
                      <ul className="space-y-1">
                        {streamingDraft.citations.map((cit, idx) => (
                          <li key={`${cit.url}-${idx}`}>
                            <a
                              href={cit.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs text-blue-700 dark:text-blue-400 hover:underline break-all"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              <span>{cit.title || cit.url}</span>
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {chatError && (
                <div className="p-4 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-xl flex items-center justify-between gap-4">
                  <span>{chatError}</span>
                  {hasUserMessage && !sending && (
                    <button
                      type="button"
                      onClick={() => void onRetryLastResponse()}
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-md hover:bg-red-50 dark:hover:bg-red-950 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>重试</span>
                    </button>
                  )}
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragOver) setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className={`px-5 py-4 border-t transition-colors shrink-0 ${
            dragOver
              ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
              : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900'
          }`}
        >
          <div className="max-w-3xl mx-auto space-y-2.5">
            {pendingAttachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {pendingAttachments.map((att, idx) => (
                  <div
                    key={`pending-${idx}-${att.name}`}
                    className="inline-flex items-center gap-2 pl-2 pr-1.5 py-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-700 dark:text-slate-200"
                  >
                    {att.kind === 'image' && att.previewUrl ? (
                      <img
                        src={att.previewUrl}
                        alt={att.name}
                        className="w-7 h-7 rounded object-cover border border-slate-200 dark:border-slate-600 shrink-0"
                      />
                    ) : (
                      <FileText className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="max-w-[140px] truncate font-medium">{att.name}</div>
                      <div className="text-[10px] text-slate-400 tabular-nums">
                        {formatBytes(att.sizeBytes)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`移除附件 ${att.name}`}
                      className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {attachmentError && (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg">
                <span>{attachmentError}</span>
                <button
                  type="button"
                  onClick={() => setAttachmentError('')}
                  className="text-red-500 hover:text-red-700 dark:hover:text-red-200 shrink-0"
                  aria-label="关闭提示"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {voiceNotice && (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-lg">
                <span>{voiceNotice}</span>
                <button
                  type="button"
                  onClick={() => setVoiceNotice('')}
                  className="text-amber-600 hover:text-amber-800 dark:hover:text-amber-200 shrink-0"
                  aria-label="关闭语音提示"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {jsonMode && jsonSchemaOpen && (
              <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/70 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-blue-800 dark:text-blue-300">
                  <span>可选 JSON 字段结构要求（留空则由模型自动设计结构）</span>
                  <button
                    type="button"
                    onClick={() => setJsonSchemaOpen(false)}
                    className="text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    收起
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={jsonSchema}
                  onChange={(e) => setJsonSchema(e.target.value)}
                  placeholder='{"summary": "一句话总结", "highlights": ["要点1"], "score": 0-100}'
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
            )}

            <div className="flex items-end gap-2.5">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,application/pdf,.txt,.md,.markdown,.json,.csv"
                onChange={handleFileInputChange}
                className="hidden"
              />
              <button
                type="button"
                disabled={sending || pendingAttachments.length >= MAX_ATTACHMENTS}
                onClick={() => fileInputRef.current?.click()}
                title="上传图片、PDF 或文本文件（最多 3 个，支持粘贴图片或拖拽）"
                aria-label="上传附件"
                className="inline-flex items-center justify-center w-11 h-11 text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors shrink-0"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={sending || transcribing}
                onClick={() => void handleToggleVoiceInput()}
                title={recording ? '停止录音并转写' : transcribing ? '正在识别语音...' : '语音输入提问'}
                aria-label={recording ? '停止录音' : '语音输入'}
                className={`inline-flex items-center justify-center gap-1 h-11 px-3 border rounded-xl transition-colors shrink-0 ${
                  recording
                    ? 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border-red-300 dark:border-red-800 animate-pulse'
                    : 'text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50'
                }`}
              >
                {transcribing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : recording ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span className="text-xs font-mono tabular-nums">{voiceSeconds}s</span>
                  </>
                ) : (
                  <Mic className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => setTemplateOpen(true)}
                title="打开变量模板库（表单化填充再发送）"
                aria-label="变量模板库"
                className="inline-flex items-center justify-center w-11 h-11 text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors shrink-0"
              >
                <Braces className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => {
                  const next = !jsonMode;
                  setJsonMode(next);
                  setJsonSchemaOpen(next);
                }}
                title={jsonMode ? '已开启强制结构化 JSON 输出模式（点击关闭）' : '开启强制结构化 JSON 输出模式'}
                aria-label="结构化 JSON 模式"
                className={`inline-flex items-center justify-center gap-1 h-11 px-2.5 border rounded-xl text-xs font-mono transition-colors shrink-0 ${
                  jsonMode
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50'
                }`}
              >
                <FileJson className="w-4 h-4" />
                <span className="hidden sm:inline">JSON</span>
              </button>
              <div className="relative flex-1 min-w-0">
                {slashQuery !== null && slashCommands.length > 0 && (
                  <div
                    role="listbox"
                    aria-label="斜杠快捷指令"
                    className="absolute bottom-full left-0 right-0 mb-2 z-30 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg overflow-hidden"
                  >
                    <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>快捷斜杠指令</span>
                      <span className="font-mono">↑↓ 选择 · Enter 执行 · Esc 关闭</span>
                    </div>
                    <div className="max-h-60 overflow-y-auto py-1">
                      {slashCommands.map((item, idx) => {
                        const active = idx === slashIndex % slashCommands.length;
                        return (
                          <button
                            key={item.cmd}
                            type="button"
                            disabled={item.disabled}
                            onMouseEnter={() => setSlashIndex(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              executeSlashItem(item);
                            }}
                            className={`w-full px-3 py-2 flex items-center justify-between gap-3 text-left text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                              active
                                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-200'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="font-mono font-semibold text-blue-700 dark:text-blue-400 shrink-0">
                                {item.cmd}
                              </span>
                              <span className="font-medium shrink-0">{item.label}</span>
                            </div>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {item.desc}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <textarea
                  rows={2}
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    setSlashDismissed(false);
                    setSlashIndex(0);
                  }}
                  onPaste={handlePaste}
                  onKeyDown={(e) => {
                    if (slashQuery !== null && slashCommands.length > 0) {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setSlashIndex((i) => (i + 1) % slashCommands.length);
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setSlashIndex((i) => (i - 1 + slashCommands.length) % slashCommands.length);
                        return;
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setSlashDismissed(true);
                        return;
                      }
                      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
                        e.preventDefault();
                        const pick = slashCommands[slashIndex % slashCommands.length];
                        if (pick && !pick.disabled) executeSlashItem(pick);
                        return;
                      }
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSubmit(e);
                    }
                  }}
                  placeholder="输入问题，输入 / 呼出快捷指令（Enter 发送）"
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-none"
                />
              </div>
              {sending ? (
                <button
                  type="button"
                  onClick={onStopGeneration}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-xl hover:bg-red-100 dark:hover:bg-red-900/60 transition-colors whitespace-nowrap shrink-0 h-11"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>停止生成</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim() && pendingAttachments.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-xl hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 h-11"
                >
                  <Send className="w-4 h-4" />
                  <span>发送</span>
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              支持语音转写提问、回复语音朗读，以及 PNG/JPEG/WebP（≤4 MB）、PDF（≤5 MB）、TXT/MD/JSON/CSV（≤2 MB），单条最多 3 个附件。
            </p>
          </div>
        </form>
      </div>

      {/* Desktop Trace Sidebar */}
      {traceOpen && (
        <aside className="hidden xl:flex w-80 border-l border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex-col shrink-0">
          {tracePanelContent}
        </aside>
      )}

      {/* Mobile/Tablet Trace Drawer */}
      {traceOpen && (
        <div className="xl:hidden fixed inset-0 z-40 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/25 dark:bg-black/60"
            onClick={() => setTraceOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-80 max-w-[90vw] h-full bg-slate-50 dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 z-10 shadow-xl">
            {tracePanelContent}
          </aside>
        </div>
      )}

      {/* Convert Q&A to Eval Case Modal */}
      {evalModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/40 dark:bg-black/65 backdrop-blur-[1px]"
            onClick={() => !evalSaving && setEvalModalOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  转为评测用例
                </h3>
              </div>
              <button
                type="button"
                disabled={evalSaving}
                onClick={() => setEvalModalOpen(false)}
                aria-label="关闭"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {evalSavedHint ? (
              <div className="p-6 text-center space-y-4">
                <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400">
                  <Check className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    已成功加入评测集
                  </h4>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    你可以在「评测集」中立即对该用例发起批量回归测试。
                  </p>
                </div>
                <div className="flex items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setEvalModalOpen(false)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    继续调试
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEvalModalOpen(false);
                      onGoToEvals();
                    }}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800"
                  >
                    前往评测集
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSaveEvalCase} className="p-5 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    目标评测集
                  </label>
                  <select
                    value={evalSuiteId}
                    onChange={(e) => setEvalSuiteId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    {evalSuites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}（{s.cases.length}/25 条用例）
                      </option>
                    ))}
                    <option value="__new__">+ 新建评测集...</option>
                  </select>
                </div>

                {evalSuiteId === '__new__' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      新评测集名称 <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={newSuiteName}
                      onChange={(e) => setNewSuiteName(e.target.value)}
                      placeholder="例如：核心问答回归集"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    测试问题（Prompt）<span className="text-red-600">*</span>
                  </label>
                  <textarea
                    rows={3}
                    maxLength={4000}
                    value={evalPrompt}
                    onChange={(e) => setEvalPrompt(e.target.value)}
                    placeholder="输入待回归测试的用户提问..."
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    期望关键词（可选，逗号分隔）
                  </label>
                  <input
                    type="text"
                    value={evalKeywords}
                    onChange={(e) => setEvalKeywords(e.target.value)}
                    placeholder="例如：风险, 方案, 预算"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    评分标准（可选）
                  </label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={evalCriteria}
                    onChange={(e) => setEvalCriteria(e.target.value)}
                    placeholder="例如：需准确引用数据并给出至少 3 条可执行建议"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
                  />
                </div>

                {evalError && (
                  <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
                    {evalError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    disabled={evalSaving}
                    onClick={() => setEvalModalOpen(false)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={evalSaving}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
                  >
                    {evalSaving ? '保存中...' : '保存为评测用例'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <PromptTemplateDrawer
        open={templateOpen}
        onClose={() => setTemplateOpen(false)}
        disabled={sending}
        onInsert={(rendered) => setInput(rendered)}
        onSendNow={(rendered) => {
          void onSendMessage(rendered, undefined, {
            jsonMode,
            jsonSchema: jsonMode ? jsonSchema : undefined,
            contextCompression: compressionState
              ? {
                  summary: compressionState.summary,
                  keepLastMessages: compressionState.keepLastMessages,
                }
              : null,
          });
          setInput('');
        }}
      />

      <ContextCompressModal
        key={`${activeConversationId || 'new'}-${compressOpen ? 'open' : 'closed'}`}
        open={compressOpen}
        onClose={() => setCompressOpen(false)}
        messages={messages}
        model={activeAgent?.model || 'gemini-3.5-flash-lite'}
        current={compressionState}
        onApply={(next) => {
          setCompressionState(next);
          saveContextCompression(activeConversationId, next);
        }}
      />
    </div>
  );
}
