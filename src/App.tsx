import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  Activity,
  BookOpen,
  Bot,
  FlaskConical,
  GitBranch,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import { auth, googleProvider } from './lib/firebase';
import {
  addMessage,
  createAgent,
  createAgentVersion,
  createConversation,
  createCustomTool,
  createEvalRun,
  createEvalSuite,
  createKnowledge,
  createRunLog,
  createWorkflow,
  createWorkflowRun,
  deleteAgent,
  deleteAgentVersion,
  deleteConversation,
  deleteCustomTool,
  deleteEvalRun,
  deleteEvalSuite,
  deleteKnowledge,
  deleteMessagesByIds,
  deleteRunLog,
  deleteWorkflow,
  deleteWorkflowRun,
  ensureUserProfile,
  getMillis,
  importStarterTemplates,
  listAgents,
  listAgentVersions,
  listConversations,
  listCustomTools,
  listEvalRuns,
  listEvalSuites,
  listKnowledge,
  listMessages,
  listRuns,
  listWorkflowRuns,
  listWorkflows,
  toggleAgentPinned,
  toggleWorkflowPinned,
  updateAgent,
  updateConversationMeta,
  updateCustomTool,
  updateEvalSuite,
  updateKnowledge,
  updateWorkflow,
} from './lib/firestoreService';
import { makeEdgeId, makeStepId } from './lib/workflowGraph';
import { consumeSsePost } from './lib/sse';
import { loadAgentHarness } from './lib/agentHarness';
import {
  buildAgentsExport,
  buildEvalSuitesExport,
  buildWorkflowsExport,
  downloadJsonFile,
  parseAgentsImport,
  parseEvalSuitesImport,
  parseWorkflowsImport,
} from './lib/configPortability';
import {
  AgentConfig,
  AgentDraftInput,
  AgentVersion,
  ChatAttachmentMeta,
  ChatAttachmentPayload,
  ChatMessage,
  CitationItem,
  ConversationSummary,
  CustomTool,
  CustomToolDraftInput,
  EvalCase,
  EvalRun,
  EvalSuite,
  EvalSuiteDraftInput,
  KnowledgeCitation,
  KnowledgeDoc,
  NavSection,
  RunLog,
  TraceStep,
  WorkflowConfig,
  WorkflowDraftInput,
  WorkflowRunRecord,
} from './types/agent';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingView } from './components/LandingView';
import { AgentsView } from './components/AgentsView';
import { AgentEditorDrawer } from './components/AgentEditorDrawer';
import { WorkflowsView } from './components/WorkflowsView';
import { EvalsView } from './components/EvalsView';
import { KnowledgeView } from './components/KnowledgeView';
import { ToolsView } from './components/ToolsView';
import { RunsView } from './components/RunsView';
import { PlaygroundView, type StreamingDraft } from './components/PlaygroundView';
import { CommandPalette } from './components/CommandPalette';
import { SettingsDrawer } from './components/SettingsDrawer';
import {
  WorkspaceSettings,
  loadWorkspaceSettings,
  subscribeWorkspaceSettings,
} from './lib/workspaceSettings';
import { ParsedWorkspaceBackup, resolveBackupWorkflows } from './lib/workspaceBackup';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof Bot }> = [
  { id: 'agents', label: '我的 Agent', icon: Bot },
  { id: 'workflows', label: '协作工作流', icon: GitBranch },
  { id: 'playground', label: '对话调试', icon: MessageSquare },
  { id: 'evals', label: '评测集', icon: FlaskConical },
  { id: 'knowledge', label: '知识库', icon: BookOpen },
  { id: 'tools', label: '工具中心', icon: Wrench },
  { id: 'runs', label: '运行记录', icon: Activity },
];

const SECTION_TITLES: Record<NavSection, string> = {
  agents: '我的 Agent',
  workflows: '协作工作流',
  playground: '对话调试',
  evals: '评测集',
  knowledge: '知识库',
  tools: '工具中心',
  runs: '运行记录',
};

const THEME_STORAGE_KEY = 'lingshu-theme';

function sortPinnedFirst<
  T extends { pinned?: boolean; updatedAt?: { toMillis?: () => number; seconds?: number } },
>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const pa = a.pinned ? 1 : 0;
    const pb = b.pinned ? 1 : 0;
    if (pa !== pb) return pb - pa;
    return getMillis(b.updatedAt) - getMillis(a.updatedAt);
  });
}

function WorkspaceApp() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore storage access issues
    }
    return 'light';
  });
  const isDark = theme === 'dark';

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage write issues
    }
  }, [theme, isDark]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');

  const [section, setSection] = useState<NavSection>('agents');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('lingshu-sidebar-collapsed') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem('lingshu-sidebar-collapsed', sidebarCollapsed ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [sidebarCollapsed]);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workspaceSettings, setWorkspaceSettings] = useState<WorkspaceSettings>(() =>
    loadWorkspaceSettings()
  );

  useEffect(() => {
    return subscribeWorkspaceSettings((next) => setWorkspaceSettings(next));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const [loadingData, setLoadingData] = useState(false);
  const [agents, setAgents] = useState<AgentConfig[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowConfig[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRunRecord[]>([]);
  const [customTools, setCustomTools] = useState<CustomTool[]>([]);
  const [evalSuites, setEvalSuites] = useState<EvalSuite[]>([]);
  const [evalRuns, setEvalRuns] = useState<EvalRun[]>([]);
  const [knowledgeDocs, setKnowledgeDocs] = useState<KnowledgeDoc[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [runs, setRuns] = useState<RunLog[]>([]);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<AgentConfig | null>(null);
  const [agentVersions, setAgentVersions] = useState<AgentVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [savingAgent, setSavingAgent] = useState(false);
  const [importingTemplates, setImportingTemplates] = useState(false);

  const [activeAgentId, setActiveAgentId] = useState<string | null>(null);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [streamingDraft, setStreamingDraft] = useState<StreamingDraft | null>(null);
  const [chatError, setChatError] = useState('');
  const streamAbortRef = useRef<AbortController | null>(null);

  const [toast, setToast] = useState<string>('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? '' : prev)), 2600);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const loadWorkspace = useCallback(
    async (uid: string, currentUser: User) => {
      setLoadingData(true);
      try {
        await ensureUserProfile(currentUser);
        const [
          agentList,
          wfList,
          wfRunList,
          toolList,
          suiteList,
          evalRunList,
          kbList,
          convList,
          runList,
        ] = await Promise.all([
          listAgents(uid),
          listWorkflows(uid),
          listWorkflowRuns(uid),
          listCustomTools(uid),
          listEvalSuites(uid),
          listEvalRuns(uid),
          listKnowledge(uid),
          listConversations(uid),
          listRuns(uid),
        ]);
        setAgents(agentList);
        setWorkflows(wfList);
        setWorkflowRuns(wfRunList);
        setCustomTools(toolList);
        setEvalSuites(suiteList);
        setEvalRuns(evalRunList);
        setKnowledgeDocs(kbList);
        setConversations(convList);
        setRuns(runList);
        if (agentList.length > 0) {
          setActiveAgentId((prev) =>
            prev && agentList.some((a) => a.id === prev) ? prev : agentList[0].id
          );
        }
      } catch (err) {
        console.error('Failed to load workspace:', err);
        showToast('读取云端数据时出错，请刷新重试。');
      } finally {
        setLoadingData(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (!authReady || !user) {
      setAgents([]);
      setWorkflows([]);
      setWorkflowRuns([]);
      setCustomTools([]);
      setEvalSuites([]);
      setEvalRuns([]);
      setKnowledgeDocs([]);
      setConversations([]);
      setRuns([]);
      setMessages([]);
      setAgentVersions([]);
      setActiveConversationId(null);
      setStreamingDraft(null);
      return;
    }
    void loadWorkspace(user.uid, user);
  }, [authReady, user, loadWorkspace]);

  const [editorInitialTab, setEditorInitialTab] = useState<'config' | 'harness' | 'versions'>('config');

  // Load version snapshots whenever opening the editor for an existing agent
  const openEditorForAgent = useCallback(
    async (agent: AgentConfig | null, initialTab: 'config' | 'harness' | 'versions' = 'config') => {
      setEditingAgent(agent);
      setEditorInitialTab(agent ? initialTab : 'config');
      setEditorOpen(true);
      if (!agent || !user) {
        setAgentVersions([]);
        return;
      }
      setLoadingVersions(true);
      try {
        const list = await listAgentVersions(user.uid, agent.id);
        setAgentVersions(list);
      } catch {
        setAgentVersions([]);
      } finally {
        setLoadingVersions(false);
      }
    },
    [user]
  );

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '登录取消或失败，请重试。';
      setAuthError(
        msg.includes('popup-closed-by-user') ? '已取消登录弹窗，请重新点击登录。' : msg
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    streamAbortRef.current?.abort();
    await signOut(auth);
  };

  // --- Agent CRUD + Prompt Version Snapshots ---
  const handleCreateSnapshot = async (
    agentId: string,
    draft: AgentDraftInput,
    note: string
  ) => {
    if (!user) return;
    const nextNum =
      agentVersions.reduce((max, v) => Math.max(max, v.versionNumber || 0), 0) + 1;
    const created = await createAgentVersion(user.uid, agentId, {
      versionNumber: nextNum,
      note,
      systemInstruction: draft.systemInstruction,
      model: draft.model,
      thinkingLevel: draft.thinkingLevel,
      enabledTools: draft.enabledTools,
      customToolIds: draft.customToolIds || [],
    });
    setAgentVersions((prev) => [created, ...prev]);
    showToast(`已保存版本快照 v${created.versionNumber}`);
  };

  const handleDeleteVersion = async (agentId: string, versionId: string) => {
    await deleteAgentVersion(agentId, versionId);
    setAgentVersions((prev) => prev.filter((v) => v.id !== versionId));
    showToast('已删除版本快照');
  };

  const handleSaveAgent = async (
    draft: AgentDraftInput,
    editingId?: string,
    snapshotNote?: string
  ) => {
    if (!user) return;
    setSavingAgent(true);
    try {
      if (editingId) {
        const previous = agents.find((a) => a.id === editingId);
        const promptChanged =
          previous &&
          (previous.systemInstruction !== draft.systemInstruction ||
            previous.model !== draft.model ||
            previous.thinkingLevel !== draft.thinkingLevel ||
            JSON.stringify(previous.enabledTools) !== JSON.stringify(draft.enabledTools) ||
            JSON.stringify(previous.customToolIds || []) !==
              JSON.stringify(draft.customToolIds || []));

        await updateAgent(editingId, draft);

        if (promptChanged || snapshotNote) {
          try {
            const existingVers = await listAgentVersions(user.uid, editingId);
            const nextNum =
              existingVers.reduce((max, v) => Math.max(max, v.versionNumber || 0), 0) + 1;
            const snap = await createAgentVersion(user.uid, editingId, {
              versionNumber: nextNum,
              note: snapshotNote || '更新配置自动归档',
              systemInstruction: draft.systemInstruction,
              model: draft.model,
              thinkingLevel: draft.thinkingLevel,
              enabledTools: draft.enabledTools,
              customToolIds: draft.customToolIds || [],
            });
            setAgentVersions([snap, ...existingVers]);
          } catch {
            // Non-blocking snapshot failure
          }
        }

        setAgents((prev) =>
          prev.map((a) =>
            a.id === editingId
              ? {
                  ...a,
                  ...draft,
                  customToolIds: draft.customToolIds || [],
                  thinkingLevel:
                    draft.model === 'gemini-3.5-flash-lite' ? 'minimal' : draft.thinkingLevel,
                }
              : a
          )
        );
        showToast(promptChanged ? 'Agent 已更新并生成新版本快照' : 'Agent 配置已更新');
      } else {
        const created = await createAgent(user.uid, draft);
        try {
          await createAgentVersion(user.uid, created.id, {
            versionNumber: 1,
            note: '初始创建版本',
            systemInstruction: draft.systemInstruction,
            model: draft.model,
            thinkingLevel: draft.thinkingLevel,
            enabledTools: draft.enabledTools,
            customToolIds: draft.customToolIds || [],
          });
        } catch {
          // Non-blocking snapshot failure
        }
        setAgents((prev) => [created, ...prev]);
        setActiveAgentId(created.id);
        showToast('已创建新的 Agent');
      }
      setEditorOpen(false);
      setEditingAgent(null);
    } finally {
      setSavingAgent(false);
    }
  };

  const handleDuplicateAgent = async (agent: AgentConfig) => {
    if (!user) return;
    const created = await createAgent(user.uid, {
      name: `${agent.name}（副本）`.slice(0, 80),
      description: agent.description,
      category: agent.category,
      avatarKey: agent.avatarKey,
      model: agent.model,
      thinkingLevel: agent.thinkingLevel,
      systemInstruction: agent.systemInstruction,
      enabledTools: [...agent.enabledTools],
      customToolIds: [...(agent.customToolIds || [])],
      knowledgeIds: [...agent.knowledgeIds],
      starterPrompts: [...agent.starterPrompts],
      pinned: false,
    });
    setAgents((prev) => sortPinnedFirst([created, ...prev]));
    showToast('已克隆 Agent');
  };

  const handleTogglePinAgent = async (agent: AgentConfig) => {
    const nextPinned = !agent.pinned;
    try {
      await toggleAgentPinned(agent.id, nextPinned);
      setAgents((prev) =>
        sortPinnedFirst(prev.map((a) => (a.id === agent.id ? { ...a, pinned: nextPinned } : a)))
      );
      showToast(nextPinned ? '已置顶 Agent' : '已取消置顶');
    } catch {
      showToast('更新置顶状态失败，请稍后重试。');
    }
  };

  const handleDeleteAgent = async (agentId: string) => {
    await deleteAgent(agentId);
    setAgents((prev) => {
      const next = prev.filter((a) => a.id !== agentId);
      if (activeAgentId === agentId) {
        setActiveAgentId(next[0]?.id || null);
      }
      return next;
    });
    showToast('已删除 Agent');
  };

  const handleImportTemplates = async () => {
    if (!user || importingTemplates) return;
    setImportingTemplates(true);
    try {
      const created = await importStarterTemplates(user.uid);
      setAgents((prev) => [...created, ...prev]);
      if (!activeAgentId && created[0]) setActiveAgentId(created[0].id);
      showToast(`已导入 ${created.length} 个示例 Agent 模板`);
    } catch {
      showToast('导入模板失败，请稍后重试。');
    } finally {
      setImportingTemplates(false);
    }
  };

  // --- JSON Config Portability (Agents / Workflows / Eval Suites) ---
  const handleExportAgents = () => {
    if (agents.length === 0) return;
    downloadJsonFile('lingshu-agents-export.json', buildAgentsExport(agents));
    showToast(`已导出 ${agents.length} 个 Agent 配置`);
  };

  const handleImportAgents = async (rawJson: string) => {
    if (!user) return;
    const { items, error } = parseAgentsImport(rawJson);
    if (error) {
      showToast(error);
      return;
    }
    const createdList: AgentConfig[] = [];
    for (const draft of items) {
      try {
        const created = await createAgent(user.uid, draft);
        createdList.push(created);
        try {
          await createAgentVersion(user.uid, created.id, {
            versionNumber: 1,
            note: '从 JSON 导入',
            systemInstruction: draft.systemInstruction,
            model: draft.model,
            thinkingLevel: draft.thinkingLevel,
            enabledTools: draft.enabledTools,
            customToolIds: [],
          });
        } catch {
          // Non-blocking snapshot failure
        }
      } catch {
        // Continue remaining items
      }
    }
    if (createdList.length > 0) {
      setAgents((prev) => [...createdList, ...prev]);
      if (!activeAgentId) setActiveAgentId(createdList[0].id);
      showToast(`已从 JSON 导入 ${createdList.length} 个 Agent`);
    } else {
      showToast('导入失败，请检查数据格式或权限。');
    }
  };

  // --- Workflow CRUD ---
  const handleCreateWorkflow = async (input: WorkflowDraftInput) => {
    if (!user) throw new Error('未登录');
    const created = await createWorkflow(user.uid, input);
    setWorkflows((prev) => sortPinnedFirst([created, ...prev]));
    showToast('已创建协作工作流');
    return created;
  };

  const handleUpdateWorkflow = async (id: string, input: WorkflowDraftInput) => {
    await updateWorkflow(id, input);
    setWorkflows((prev) =>
      sortPinnedFirst(prev.map((w) => (w.id === id ? { ...w, ...input } : w)))
    );
    showToast('已更新协作工作流');
  };

  const handleDuplicateWorkflow = async (wf: WorkflowConfig) => {
    if (!user) return;
    try {
      const idMap = new Map<string, string>();
      const clonedSteps = wf.steps.map((s) => {
        const nextId = makeStepId();
        idMap.set(s.id, nextId);
        return {
          ...s,
          id: nextId,
        };
      });
      const clonedEdges = (wf.edges || [])
        .map((e) => {
          const fromStepId = idMap.get(e.fromStepId);
          const toStepId = idMap.get(e.toStepId);
          if (!fromStepId || !toStepId) return null;
          return {
            ...e,
            id: makeEdgeId(),
            fromStepId,
            toStepId,
          };
        })
        .filter((e): e is NonNullable<typeof e> => e !== null);

      const created = await createWorkflow(user.uid, {
        name: `${wf.name}（副本）`.slice(0, 80),
        description: wf.description,
        steps: clonedSteps,
        edges: wf.edges !== undefined ? clonedEdges : undefined,
        pinned: false,
      });
      setWorkflows((prev) => sortPinnedFirst([created, ...prev]));
      showToast('已克隆工作流');
    } catch {
      showToast('克隆工作流失败，请稍后重试。');
    }
  };

  const handleTogglePinWorkflow = async (wf: WorkflowConfig) => {
    const nextPinned = !wf.pinned;
    try {
      await toggleWorkflowPinned(wf.id, nextPinned);
      setWorkflows((prev) =>
        sortPinnedFirst(prev.map((w) => (w.id === wf.id ? { ...w, pinned: nextPinned } : w)))
      );
      showToast(nextPinned ? '已置顶工作流' : '已取消置顶');
    } catch {
      showToast('更新置顶状态失败，请稍后重试。');
    }
  };

  const handleDeleteWorkflow = async (id: string) => {
    await deleteWorkflow(id);
    setWorkflows((prev) => prev.filter((w) => w.id !== id));
    showToast('已删除工作流');
  };

  const handleRecordWorkflowRun = async (payload: {
    workflow: WorkflowConfig;
    prompt: string;
    finalOutput: string;
    status: 'success' | 'error';
    errorMessage: string;
    toolsUsed: string[];
    toolCallCount: number;
    citationCount: number;
    latencyMs: number;
  }) => {
    if (!user) return;
    try {
      const log = await createRunLog(user.uid, {
        agentId: payload.workflow.id,
        agentName: `[工作流] ${payload.workflow.name}`.slice(0, 80),
        model: 'multi-agent',
        status: payload.status,
        promptPreview: payload.prompt,
        outputPreview: payload.finalOutput,
        errorMessage: payload.errorMessage,
        toolsUsed: payload.toolsUsed,
        toolCallCount: payload.toolCallCount,
        citationCount: payload.citationCount,
        latencyMs: payload.latencyMs,
      });
      setRuns((prev) => [log, ...prev]);
    } catch {
      // Non-blocking run log error
    }
  };

  const handleSaveWorkflowRun = async (
    input: Omit<WorkflowRunRecord, 'id' | 'ownerId' | 'createdAt'>
  ) => {
    if (!user) return;
    const saved = await createWorkflowRun(user.uid, input);
    setWorkflowRuns((prev) => [saved, ...prev]);
    return saved;
  };

  const handleDeleteWorkflowRun = async (wfRunId: string) => {
    await deleteWorkflowRun(wfRunId);
    setWorkflowRuns((prev) => prev.filter((r) => r.id !== wfRunId));
    showToast('已删除工作流回放记录');
  };

  const handleExportWorkflows = () => {
    if (workflows.length === 0) return;
    downloadJsonFile(
      'lingshu-workflows-export.json',
      buildWorkflowsExport(workflows, agents)
    );
    showToast(`已导出 ${workflows.length} 条协作工作流`);
  };

  const handleImportWorkflows = async (rawJson: string) => {
    if (!user) return;
    const { items, unmatchedCount, error } = parseWorkflowsImport(rawJson, agents);
    if (error) {
      showToast(error);
      return;
    }
    const createdList: WorkflowConfig[] = [];
    for (const draft of items) {
      try {
        const created = await createWorkflow(user.uid, draft);
        createdList.push(created);
      } catch {
        // Continue remaining items
      }
    }
    if (createdList.length > 0) {
      setWorkflows((prev) => [...createdList, ...prev]);
      showToast(
        unmatchedCount > 0
          ? `已导入 ${createdList.length} 条工作流（${unmatchedCount} 个步骤未匹配同名 Agent，已回退默认 Agent）`
          : `已导入 ${createdList.length} 条协作工作流`
      );
    } else {
      showToast('导入工作流失败，请稍后重试。');
    }
  };

  // --- Custom Webhook Tools CRUD ---
  const handleCreateCustomTool = async (input: CustomToolDraftInput) => {
    if (!user) throw new Error('未登录');
    const created = await createCustomTool(user.uid, input);
    setCustomTools((prev) => [created, ...prev]);
    showToast('已创建自定义 Webhook 工具');
    return created;
  };

  const handleUpdateCustomTool = async (toolId: string, input: CustomToolDraftInput) => {
    await updateCustomTool(toolId, input);
    setCustomTools((prev) =>
      prev.map((t) => (t.id === toolId ? { ...t, ...input } : t))
    );
    showToast('已更新自定义工具');
  };

  const handleDeleteCustomTool = async (toolId: string) => {
    await deleteCustomTool(toolId);
    setCustomTools((prev) => prev.filter((t) => t.id !== toolId));
    showToast('已删除自定义工具');
  };

  // --- Eval Suites & Runs CRUD ---
  const handleCreateEvalSuite = async (input: EvalSuiteDraftInput) => {
    if (!user) throw new Error('未登录');
    const created = await createEvalSuite(user.uid, input);
    setEvalSuites((prev) => [created, ...prev]);
    showToast('已创建评测集');
    return created;
  };

  const handleUpdateEvalSuite = async (suiteId: string, input: EvalSuiteDraftInput) => {
    await updateEvalSuite(suiteId, input);
    setEvalSuites((prev) => prev.map((s) => (s.id === suiteId ? { ...s, ...input } : s)));
    showToast('已更新评测集');
  };

  const handleDeleteEvalSuite = async (suiteId: string) => {
    await deleteEvalSuite(suiteId);
    setEvalSuites((prev) => prev.filter((s) => s.id !== suiteId));
    showToast('已删除评测集');
  };

  const handleCreateEvalRun = async (
    input: Omit<EvalRun, 'id' | 'ownerId' | 'createdAt'>
  ) => {
    if (!user) throw new Error('未登录');
    const saved = await createEvalRun(user.uid, input);
    setEvalRuns((prev) => [saved, ...prev]);
    showToast(`回归评测完成，通过率 ${saved.passRate}%`);
    return saved;
  };

  const handleDeleteEvalRun = async (runId: string) => {
    await deleteEvalRun(runId);
    setEvalRuns((prev) => prev.filter((r) => r.id !== runId));
    showToast('已删除评测记录');
  };

  const handleAddEvalCase = async (suiteId: string, newCase: Omit<EvalCase, 'id'>) => {
    const suite = evalSuites.find((s) => s.id === suiteId);
    if (!suite) throw new Error('目标评测集不存在。');
    if (suite.cases.length >= 25) {
      throw new Error('单个评测集最多支持 25 条用例，请新建评测集。');
    }
    const caseEntry: EvalCase = {
      id: `case_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ...newCase,
    };
    const nextInput: EvalSuiteDraftInput = {
      name: suite.name,
      description: suite.description,
      cases: [...suite.cases, caseEntry],
    };
    await updateEvalSuite(suiteId, nextInput);
    setEvalSuites((prev) =>
      prev.map((s) => (s.id === suiteId ? { ...s, cases: nextInput.cases } : s))
    );
    showToast(`已将用例加入「${suite.name}」`);
  };

  const handleCreateEvalSuiteWithCase = async (
    name: string,
    newCase: Omit<EvalCase, 'id'>
  ) => {
    if (!user) throw new Error('未登录');
    const caseEntry: EvalCase = {
      id: `case_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ...newCase,
    };
    const created = await createEvalSuite(user.uid, {
      name: name.slice(0, 80),
      description: '从对话调试一键转存的回归评测集。',
      cases: [caseEntry],
    });
    setEvalSuites((prev) => [created, ...prev]);
    showToast(`已创建评测集「${created.name}」并添加用例`);
  };

  const handleExportEvalSuites = () => {
    if (evalSuites.length === 0) return;
    downloadJsonFile('lingshu-evals-export.json', buildEvalSuitesExport(evalSuites));
    showToast(`已导出 ${evalSuites.length} 个评测集`);
  };

  const handleImportEvalSuites = async (rawJson: string) => {
    if (!user) return;
    const { items, error } = parseEvalSuitesImport(rawJson);
    if (error) {
      showToast(error);
      return;
    }
    const createdList: EvalSuite[] = [];
    for (const draft of items) {
      try {
        const created = await createEvalSuite(user.uid, draft);
        createdList.push(created);
      } catch {
        // Continue remaining items
      }
    }
    if (createdList.length > 0) {
      setEvalSuites((prev) => [...createdList, ...prev]);
      showToast(`已导入 ${createdList.length} 个评测集`);
    } else {
      showToast('导入评测集失败，请稍后重试。');
    }
  };

  // --- Knowledge Base CRUD ---
  const handleCreateKnowledge = async (input: {
    title: string;
    category: string;
    content: string;
  }) => {
    if (!user) throw new Error('未登录');
    const created = await createKnowledge(user.uid, input);
    setKnowledgeDocs((prev) => [created, ...prev]);
    return created;
  };

  const handleUpdateKnowledge = async (
    docId: string,
    input: { title: string; category: string; content: string }
  ) => {
    await updateKnowledge(docId, input);
    setKnowledgeDocs((prev) =>
      prev.map((d) =>
        d.id === docId
          ? {
              ...d,
              title: input.title,
              category: input.category,
              content: input.content,
              charCount: input.content.trim().length,
            }
          : d
      )
    );
  };

  const handleDeleteKnowledge = async (docId: string) => {
    await deleteKnowledge(docId);
    setKnowledgeDocs((prev) => prev.filter((d) => d.id !== docId));
    showToast('已删除知识库文档');
  };

  // --- Conversations & SSE Streaming Messaging (with Stop / Edit-Resend / Retry) ---
  const handleOpenChatWithAgent = (agent: AgentConfig) => {
    streamAbortRef.current?.abort();
    setActiveAgentId(agent.id);
    setActiveConversationId(null);
    setMessages([]);
    setChatError('');
    setStreamingDraft(null);
    setSection('playground');
  };

  const handleSelectConversation = async (conversationId: string) => {
    if (!user) return;
    streamAbortRef.current?.abort();
    const conv = conversations.find((c) => c.id === conversationId);
    if (conv) setActiveAgentId(conv.agentId);
    setActiveConversationId(conversationId);
    setChatError('');
    setStreamingDraft(null);
    setLoadingMessages(true);
    try {
      const list = await listMessages(user.uid, conversationId);
      setMessages(list);
    } catch {
      setChatError('读取历史消息失败。');
    } finally {
      setLoadingMessages(false);
    }
  };

  const handleNewConversation = () => {
    streamAbortRef.current?.abort();
    setActiveConversationId(null);
    setMessages([]);
    setChatError('');
    setStreamingDraft(null);
  };

  const handleDeleteConversation = async (conversationId: string) => {
    if (!user) return;
    await deleteConversation(user.uid, conversationId);
    setConversations((prev) => prev.filter((c) => c.id !== conversationId));
    if (activeConversationId === conversationId) {
      setActiveConversationId(null);
      setMessages([]);
    }
    showToast('已删除对话记录');
  };

  const handleStopGeneration = useCallback(() => {
    streamAbortRef.current?.abort();
  }, []);

  const runMessageStream = async (
    text: string,
    baseHistory: ChatMessage[],
    options?: {
      skipUserSave?: boolean;
      overrideConvId?: string | null;
      attachments?: ChatAttachmentPayload[];
      jsonMode?: boolean;
      jsonSchema?: string;
      contextCompression?: { summary: string; keepLastMessages: number } | null;
    }
  ) => {
    if (!user || sendingMessage) return;
    const agent = agents.find((a) => a.id === activeAgentId) || agents[0];
    if (!agent) return;

    const controller = new AbortController();
    streamAbortRef.current = controller;

    setSendingMessage(true);
    setChatError('');
    setStreamingDraft({
      content: '',
      model: agent.model,
      traceSteps: [],
      citations: [],
      knowledgeCitations: [],
    });
    const startedAt = Date.now();

    let convId = options?.overrideConvId ?? activeConversationId;
    let convTitle = conversations.find((c) => c.id === convId)?.title || text.slice(0, 32);
    let currentCount = baseHistory.length;

    let partialText = '';
    const collectedTrace: TraceStep[] = [];
    const collectedCitations: CitationItem[] = [];
    let collectedKbCitations: KnowledgeCitation[] = [];

    const attachmentMeta: ChatAttachmentMeta[] | undefined =
      options?.attachments && options.attachments.length > 0
        ? options.attachments.slice(0, 3).map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            kind: a.kind,
            sizeBytes: a.sizeBytes,
          }))
        : undefined;

    const attachmentRequestPayload =
      options?.attachments && options.attachments.length > 0
        ? options.attachments.slice(0, 3).map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            kind: a.kind,
            sizeBytes: a.sizeBytes,
            ...(a.dataBase64 ? { dataBase64: a.dataBase64 } : {}),
            ...(a.textContent !== undefined ? { textContent: a.textContent } : {}),
          }))
        : undefined;

    try {
      if (!convId) {
        const createdConv = await createConversation(user.uid, agent, text.slice(0, 36));
        convId = createdConv.id;
        convTitle = createdConv.title;
        setActiveConversationId(convId);
        setConversations((prev) => [createdConv, ...prev]);
        currentCount = 0;
      }

      const baseSlice = options?.skipUserSave ? baseHistory.slice(0, -1) : baseHistory;
      const keepLimit = options?.contextCompression
        ? Math.max(2, options.contextCompression.keepLastMessages)
        : 16;
      const historyPayload = baseSlice.slice(-keepLimit).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      if (!options?.skipUserSave) {
        const savedUserMsg = await addMessage(user.uid, convId, {
          role: 'user',
          content: text,
          model: agent.model,
          latencyMs: 0,
          citations: [],
          traceSteps: [],
          ...(attachmentMeta ? { attachments: attachmentMeta } : {}),
        });
        setMessages([...baseHistory, savedUserMsg]);
        currentCount = baseHistory.length + 1;
      }

      const attachedDocs = knowledgeDocs
        .filter((d) => agent.knowledgeIds.includes(d.id))
        .map((d) => ({ id: d.id, title: d.title, content: d.content }));

      const attachedCustomTools = customTools.filter((ct) =>
        (agent.customToolIds || []).includes(ct.id)
      );

      interface StreamDonePayload {
        outputText?: string;
        model?: string;
        latencyMs?: number;
        citations?: CitationItem[];
        knowledgeCitations?: KnowledgeCitation[];
        traceSteps?: TraceStep[];
        toolsUsed?: string[];
        toolCallCount?: number;
      }
      const streamState: { done: StreamDonePayload | null; error: string } = {
        done: null,
        error: '',
      };

      await consumeSsePost(
        '/api/agent/stream',
        {
          model: agent.model,
          thinkingLevel: agent.thinkingLevel,
          systemInstruction: (() => {
            let sys = agent.systemInstruction || '';
            if (options?.contextCompression?.summary?.trim()) {
              sys = `${sys}\n\n【历史对话压缩摘要】\n${options.contextCompression.summary.trim()}`.trim();
            }
            if (options?.jsonMode) {
              sys = `${sys}\n\n【结构化输出约束】\n你必须仅返回严格合法的 JSON 对象或数组，不要包含任何额外的解释文本、前言、结语或注释。${
                options.jsonSchema?.trim()
                  ? `\n必须严格遵循以下 JSON 结构/字段要求：\n${options.jsonSchema.trim()}`
                  : ''
              }`.trim();
            }
            return sys;
          })(),
          enabledTools: agent.enabledTools,
          knowledgeDocs: attachedDocs,
          customTools: attachedCustomTools,
          history: historyPayload,
          harness: loadAgentHarness(agent.id),
          prompt: text,
          ...(attachmentRequestPayload ? { attachments: attachmentRequestPayload } : {}),
        },
        ({ event, data }) => {
          const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
          if (event === 'delta') {
            const deltaText = typeof payload.text === 'string' ? payload.text : '';
            if (deltaText) {
              partialText += deltaText;
              setStreamingDraft((prev) =>
                prev ? { ...prev, content: prev.content + deltaText } : prev
              );
            }
          } else if (event === 'trace') {
            const step = payload.step as TraceStep | undefined;
            if (step) {
              collectedTrace.push(step);
              setStreamingDraft((prev) =>
                prev ? { ...prev, traceSteps: [...prev.traceSteps, step].slice(0, 40) } : prev
              );
            }
          } else if (event === 'knowledge_citations') {
            const items = Array.isArray(payload.items)
              ? (payload.items as KnowledgeCitation[]).slice(0, 12)
              : [];
            if (items.length > 0) {
              collectedKbCitations = items;
              setStreamingDraft((prev) =>
                prev ? { ...prev, knowledgeCitations: items } : prev
              );
            }
          } else if (event === 'citation') {
            const cit = payload.citation as CitationItem | undefined;
            if (cit && !collectedCitations.some((c) => c.url === cit.url)) {
              collectedCitations.push(cit);
              setStreamingDraft((prev) =>
                prev && !prev.citations.some((c) => c.url === cit.url)
                  ? { ...prev, citations: [...prev.citations, cit].slice(0, 20) }
                  : prev
              );
            }
          } else if (event === 'done') {
            streamState.done = payload as StreamDonePayload;
          } else if (event === 'error') {
            streamState.error =
              typeof payload.message === 'string' ? payload.message : '流式生成失败';
          }
        },
        controller.signal
      );

      if (streamState.error) {
        throw new Error(streamState.error);
      }

      const doneResult = streamState.done;
      const finalOutput = doneResult?.outputText || partialText || 'Agent 未返回文本内容。';
      const citations = Array.isArray(doneResult?.citations)
        ? doneResult.citations
        : collectedCitations;
      const knowledgeCitations = Array.isArray(doneResult?.knowledgeCitations)
        ? doneResult.knowledgeCitations
        : collectedKbCitations;
      const traceSteps = Array.isArray(doneResult?.traceSteps)
        ? doneResult.traceSteps
        : collectedTrace;
      const latencyMs =
        typeof doneResult?.latencyMs === 'number'
          ? doneResult.latencyMs
          : Date.now() - startedAt;
      const toolsUsed = Array.isArray(doneResult?.toolsUsed) ? doneResult.toolsUsed : [];
      const toolCallCount =
        typeof doneResult?.toolCallCount === 'number' ? doneResult.toolCallCount : 0;

      const savedAssistantMsg = await addMessage(user.uid, convId, {
        role: 'assistant',
        content: finalOutput,
        model: doneResult?.model || agent.model,
        latencyMs,
        citations,
        knowledgeCitations,
        traceSteps,
      });
      setMessages((prev) => [...prev, savedAssistantMsg]);
      setStreamingDraft(null);

      const nextCount = currentCount + 1;
      await updateConversationMeta(convId, {
        title: convTitle,
        agentName: agent.name,
        messageCount: nextCount,
      });
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId ? { ...c, messageCount: nextCount, agentName: agent.name } : c
        )
      );

      const log = await createRunLog(user.uid, {
        agentId: agent.id,
        agentName: agent.name,
        model: doneResult?.model || agent.model,
        status: 'success',
        promptPreview: text,
        outputPreview: finalOutput,
        errorMessage: '',
        toolsUsed,
        toolCallCount,
        citationCount: citations.length,
        latencyMs,
      });
      setRuns((prev) => [log, ...prev]);
    } catch (err) {
      setStreamingDraft(null);
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (convId && partialText.trim()) {
          try {
            const stoppedMsg = await addMessage(user.uid, convId, {
              role: 'assistant',
              content: `${partialText}\n\n（已停止生成）`,
              model: agent.model,
              latencyMs: Date.now() - startedAt,
              citations: collectedCitations,
              knowledgeCitations: collectedKbCitations,
              traceSteps: collectedTrace,
            });
            setMessages((prev) => [...prev, stoppedMsg]);
            const nextCount = currentCount + 1;
            await updateConversationMeta(convId, {
              title: convTitle,
              agentName: agent.name,
              messageCount: nextCount,
            });
            setConversations((prev) =>
              prev.map((c) =>
                c.id === convId ? { ...c, messageCount: nextCount, agentName: agent.name } : c
              )
            );
          } catch {
            // ignore secondary save failure on stop
          }
        }
        showToast('已停止生成');
        return;
      }

      const errMsg = err instanceof Error ? err.message : '执行失败，请稍后重试。';
      setChatError(errMsg);
      try {
        const errLog = await createRunLog(user.uid, {
          agentId: agent.id,
          agentName: agent.name,
          model: agent.model,
          status: 'error',
          promptPreview: text,
          outputPreview: '',
          errorMessage: errMsg,
          toolsUsed: [],
          toolCallCount: 0,
          citationCount: 0,
          latencyMs: Date.now() - startedAt,
        });
        setRuns((prev) => [errLog, ...prev]);
      } catch {
        // Ignore secondary log error
      }
    } finally {
      setSendingMessage(false);
      streamAbortRef.current = null;
    }
  };

  const handleSendMessage = async (
    text: string,
    attachments?: ChatAttachmentPayload[],
    options?: {
      jsonMode?: boolean;
      jsonSchema?: string;
      contextCompression?: { summary: string; keepLastMessages: number } | null;
    }
  ) => {
    await runMessageStream(text, messages, {
      attachments,
      jsonMode: options?.jsonMode,
      jsonSchema: options?.jsonSchema,
      contextCompression: options?.contextCompression,
    });
  };

  const handleEditAndResend = async (messageId: string, newText: string) => {
    if (!user || !activeConversationId || sendingMessage) return;
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return;

    const kept = messages.slice(0, idx);
    const removedIds = messages.slice(idx).map((m) => m.id);
    setMessages(kept);
    try {
      await deleteMessagesByIds(activeConversationId, removedIds);
    } catch {
      // Proceed even if cleanup fails partially
    }
    await runMessageStream(newText, kept, { overrideConvId: activeConversationId });
  };

  const handleRetryLastResponse = async () => {
    if (!user || !activeConversationId || sendingMessage || messages.length === 0) return;

    const lastIdx = messages.length - 1;
    const lastMsg = messages[lastIdx];

    if (lastMsg.role === 'assistant') {
      const prevUserIdx = lastIdx - 1;
      const prevUser = messages[prevUserIdx];
      if (!prevUser || prevUser.role !== 'user') return;

      const kept = messages.slice(0, lastIdx);
      setMessages(kept);
      try {
        await deleteMessagesByIds(activeConversationId, [lastMsg.id]);
      } catch {
        // non-blocking
      }
      await runMessageStream(prevUser.content, kept, {
        skipUserSave: true,
        overrideConvId: activeConversationId,
      });
    } else if (lastMsg.role === 'user') {
      await runMessageStream(lastMsg.content, messages, {
        skipUserSave: true,
        overrideConvId: activeConversationId,
      });
    }
  };

  const handleDeleteRun = async (runId: string) => {
    await deleteRunLog(runId);
    setRuns((prev) => prev.filter((r) => r.id !== runId));
    showToast('已删除执行记录');
  };

  const handleRestoreBackup = async (parsed: ParsedWorkspaceBackup) => {
    if (!user) throw new Error('请先登录后再恢复备份');
    const createdAgents: AgentConfig[] = [];
    for (const draft of parsed.agents) {
      const created = await createAgent(user.uid, draft);
      createdAgents.push(created);
    }
    const allAgentsForResolve = [...agents, ...createdAgents];

    const createdDocs: KnowledgeDoc[] = [];
    for (const doc of parsed.knowledgeDocs) {
      const created = await createKnowledge(user.uid, doc);
      createdDocs.push(created);
    }

    const createdTools: CustomTool[] = [];
    for (const tool of parsed.customTools) {
      const created = await createCustomTool(user.uid, tool);
      createdTools.push(created);
    }

    const createdSuites: EvalSuite[] = [];
    for (const suite of parsed.evalSuites) {
      const created = await createEvalSuite(user.uid, suite);
      createdSuites.push(created);
    }

    const createdWorkflows: WorkflowConfig[] = [];
    if (parsed.workflowsRaw.length > 0 && allAgentsForResolve.length > 0) {
      const wfRes = resolveBackupWorkflows(parsed.workflowsRaw, allAgentsForResolve);
      for (const wf of wfRes.items) {
        const created = await createWorkflow(user.uid, wf);
        createdWorkflows.push(created);
      }
    }

    if (createdAgents.length > 0) {
      setAgents((prev) => sortPinnedFirst([...createdAgents, ...prev]));
    }
    if (createdDocs.length > 0) {
      setKnowledgeDocs((prev) => [...createdDocs, ...prev]);
    }
    if (createdTools.length > 0) {
      setCustomTools((prev) => [...createdTools, ...prev]);
    }
    if (createdSuites.length > 0) {
      setEvalSuites((prev) => [...createdSuites, ...prev]);
    }
    if (createdWorkflows.length > 0) {
      setWorkflows((prev) => sortPinnedFirst([...createdWorkflows, ...prev]));
    }

    showToast('工作区备份已追加恢复');
    return {
      agentsAdded: createdAgents.length,
      workflowsAdded: createdWorkflows.length,
      docsAdded: createdDocs.length,
      suitesAdded: createdSuites.length,
      toolsAdded: createdTools.length,
    };
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="text-sm text-slate-500 dark:text-slate-400">正在初始化工作台...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <LandingView
        signingIn={signingIn}
        authError={authError}
        isDark={isDark}
        onToggleTheme={toggleTheme}
        onSignIn={handleSignIn}
      />
    );
  }

  const renderSidebarContent = (collapsed: boolean) => (
    <div className="flex flex-col h-full">
      <div
        className={`h-16 border-b border-slate-200 dark:border-slate-800 flex items-center shrink-0 ${
          collapsed ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        {!collapsed && (
          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            灵枢 Agent
          </span>
        )}
        <button
          type="button"
          onClick={() => setSidebarCollapsed((v) => !v)}
          title={collapsed ? '展开侧边栏' : '折叠侧边栏为图标栏'}
          aria-label={collapsed ? '展开侧边栏' : '折叠侧边栏'}
          className="hidden lg:inline-flex items-center justify-center p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          {collapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="关闭导航菜单"
          className="lg:hidden p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className={`flex-1 ${collapsed ? 'p-2' : 'p-3'} space-y-1 overflow-y-auto`}>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={collapsed ? item.label : undefined}
              aria-label={item.label}
              onClick={() => {
                setSection(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center rounded-lg transition-colors whitespace-nowrap ${
                collapsed ? 'justify-center p-2.5' : 'gap-3 px-3 py-2.5'
              } text-sm font-medium ${
                active
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/70'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!collapsed && <span>{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <div className={`${collapsed ? 'p-2' : 'p-3'} border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0`}>
        <button
          type="button"
          onClick={toggleTheme}
          title={collapsed ? (isDark ? '切换为浅色模式' : '切换为深色模式') : undefined}
          aria-label={isDark ? '切换为浅色模式' : '切换为深色模式'}
          className={`w-full flex items-center rounded-lg transition-colors text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 ${
            collapsed ? 'justify-center p-2.5' : 'justify-between px-3 py-2'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {!collapsed && <span>{isDark ? '浅色模式' : '深色模式'}</span>}
          </span>
          {!collapsed && (
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              {isDark ? 'Dark' : 'Light'}
            </span>
          )}
        </button>

        {collapsed ? (
          <div className="flex flex-col items-center gap-2 py-1">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || '用户头像'}
                title={user.displayName || '工作台用户'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full border border-slate-200 dark:border-slate-700 object-cover shrink-0"
              />
            ) : (
              <div
                title={user.displayName || '工作台用户'}
                className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center shrink-0"
              >
                {(user.displayName || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
            <button
              type="button"
              onClick={handleSignOut}
              title="退出登录"
              aria-label="退出登录"
              className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 px-2 py-2">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || '用户头像'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full border border-slate-200 dark:border-slate-700 object-cover shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center shrink-0">
                {(user.displayName || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                {user.displayName || '工作台用户'}
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
              >
                <LogOut className="w-3 h-3" />
                <span>退出登录</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 sticky top-0 h-screen transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/30 dark:bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[80vw] bg-white dark:bg-slate-900 h-full border-r border-slate-200 dark:border-slate-800 z-10">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 px-5 lg:px-8 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 sticky top-0 z-20 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="打开导航菜单"
              className="lg:hidden p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate whitespace-nowrap">
              {SECTION_TITLES[section]}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              aria-label="打开全局快速搜索"
              className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg hover:text-slate-900 dark:hover:text-slate-100 hover:border-slate-300 dark:hover:border-slate-600 transition-colors whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">搜索</span>
              <kbd className="hidden md:inline-block px-1.5 py-0.5 text-[10px] font-mono leading-none text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded">
                ⌘K
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="打开工作区设置与备份"
              title="工作区设置、预算告警与全量备份"
              className="inline-flex items-center justify-center p-2 text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg hover:text-slate-900 dark:hover:text-slate-100 hover:border-slate-300 dark:hover:border-slate-600 transition-colors shrink-0"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
            {section !== 'playground' && section !== 'workflows' && section !== 'evals' && (
              <button
                type="button"
                onClick={() => void openEditorForAgent(null)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新建 Agent</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 min-w-0">
          {section === 'agents' && (
            <AgentsView
              agents={agents}
              runs={runs}
              loading={loadingData}
              importing={importingTemplates}
              onCreateNew={() => void openEditorForAgent(null)}
              onEdit={(agent) => void openEditorForAgent(agent)}
              onDuplicate={handleDuplicateAgent}
              onTogglePin={(agent) => void handleTogglePinAgent(agent)}
              onDelete={handleDeleteAgent}
              onChat={handleOpenChatWithAgent}
              onImportTemplates={handleImportTemplates}
              onExportAgents={handleExportAgents}
              onImportAgents={handleImportAgents}
            />
          )}

          {section === 'workflows' && (
            <WorkflowsView
              workflows={workflows}
              workflowRuns={workflowRuns}
              agents={agents}
              knowledgeDocs={knowledgeDocs}
              customTools={customTools}
              loading={loadingData}
              onCreateWorkflow={handleCreateWorkflow}
              onUpdateWorkflow={handleUpdateWorkflow}
              onDeleteWorkflow={handleDeleteWorkflow}
              onDuplicateWorkflow={handleDuplicateWorkflow}
              onTogglePinWorkflow={handleTogglePinWorkflow}
              onSaveWorkflowRun={handleSaveWorkflowRun}
              onDeleteWorkflowRun={handleDeleteWorkflowRun}
              onRecordWorkflowRun={handleRecordWorkflowRun}
              onGoToAgents={() => setSection('agents')}
              onExportWorkflows={handleExportWorkflows}
              onImportWorkflows={handleImportWorkflows}
            />
          )}

          {section === 'playground' && (
            <PlaygroundView
              agents={agents}
              knowledgeDocs={knowledgeDocs}
              customTools={customTools}
              evalSuites={evalSuites}
              conversations={conversations}
              activeAgentId={activeAgentId}
              activeConversationId={activeConversationId}
              messages={messages}
              loadingMessages={loadingMessages}
              sending={sendingMessage}
              streamingDraft={streamingDraft}
              chatError={chatError}
              onSelectAgent={(agentId) => {
                streamAbortRef.current?.abort();
                setActiveAgentId(agentId);
                setActiveConversationId(null);
                setMessages([]);
                setChatError('');
                setStreamingDraft(null);
              }}
              onSelectConversation={handleSelectConversation}
              onNewConversation={handleNewConversation}
              onDeleteConversation={handleDeleteConversation}
              onSendMessage={handleSendMessage}
              onStopGeneration={handleStopGeneration}
              onEditAndResend={handleEditAndResend}
              onRetryLastResponse={handleRetryLastResponse}
              onAddEvalCase={handleAddEvalCase}
              onCreateEvalSuiteWithCase={handleCreateEvalSuiteWithCase}
              onEditAgent={(agent, initialTab) => void openEditorForAgent(agent, initialTab)}
              onGoToAgents={() => setSection('agents')}
              onGoToEvals={() => setSection('evals')}
            />
          )}

          {section === 'evals' && (
            <EvalsView
              suites={evalSuites}
              evalRuns={evalRuns}
              agents={agents}
              knowledgeDocs={knowledgeDocs}
              customTools={customTools}
              loading={loadingData}
              onCreateSuite={handleCreateEvalSuite}
              onUpdateSuite={handleUpdateEvalSuite}
              onDeleteSuite={handleDeleteEvalSuite}
              onCreateEvalRun={handleCreateEvalRun}
              onDeleteEvalRun={handleDeleteEvalRun}
              onGoToAgents={() => setSection('agents')}
              onExportSuites={handleExportEvalSuites}
              onImportSuites={handleImportEvalSuites}
              onApplyAgentPrompt={async (agentId, nextPrompt, note) => {
                const target = agents.find((a) => a.id === agentId);
                if (!target) throw new Error('目标 Agent 不存在');
                await handleSaveAgent(
                  {
                    name: target.name,
                    description: target.description,
                    category: target.category,
                    avatarKey: target.avatarKey,
                    model: target.model,
                    thinkingLevel: target.thinkingLevel,
                    systemInstruction: nextPrompt,
                    enabledTools: [...target.enabledTools],
                    customToolIds: [...(target.customToolIds || [])],
                    knowledgeIds: [...target.knowledgeIds],
                    starterPrompts: [...target.starterPrompts],
                    pinned: target.pinned,
                  },
                  target.id,
                  note
                );
              }}
            />
          )}

          {section === 'knowledge' && (
            <KnowledgeView
              docs={knowledgeDocs}
              agents={agents}
              evalSuites={evalSuites}
              loading={loadingData}
              onCreate={handleCreateKnowledge}
              onUpdate={handleUpdateKnowledge}
              onDelete={handleDeleteKnowledge}
              onCreateEvalSuite={handleCreateEvalSuite}
              onUpdateEvalSuite={handleUpdateEvalSuite}
              onGoToEvals={() => setSection('evals')}
            />
          )}

          {section === 'tools' && (
            <ToolsView
              customTools={customTools}
              loading={loadingData}
              onCreateCustomTool={handleCreateCustomTool}
              onUpdateCustomTool={handleUpdateCustomTool}
              onDeleteCustomTool={handleDeleteCustomTool}
            />
          )}

          {section === 'runs' && (
            <RunsView
              runs={runs}
              loading={loadingData}
              isDark={isDark}
              onDeleteRun={handleDeleteRun}
            />
          )}
        </main>
      </div>

      <AgentEditorDrawer
        open={editorOpen}
        editingAgent={editingAgent}
        initialTab={editorInitialTab}
        knowledgeDocs={knowledgeDocs}
        customTools={customTools}
        versions={agentVersions}
        loadingVersions={loadingVersions}
        saving={savingAgent}
        onClose={() => {
          setEditorOpen(false);
          setEditingAgent(null);
        }}
        onSave={handleSaveAgent}
        onCreateSnapshot={handleCreateSnapshot}
        onDeleteVersion={handleDeleteVersion}
      />

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        isDark={isDark}
        agents={agents}
        workflows={workflows}
        knowledgeDocs={knowledgeDocs}
        evalSuites={evalSuites}
        customTools={customTools}
        onNavigate={(next) => {
          setSection(next);
          setMobileMenuOpen(false);
        }}
        onNewAgent={() => void openEditorForAgent(null)}
        onToggleTheme={toggleTheme}
        onChatWithAgent={handleOpenChatWithAgent}
        onEditAgent={(agent) => void openEditorForAgent(agent)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        isDark={isDark}
        onToggleTheme={toggleTheme}
        settings={workspaceSettings}
        onSettingsChange={setWorkspaceSettings}
        agents={agents}
        workflows={workflows}
        knowledgeDocs={knowledgeDocs}
        evalSuites={evalSuites}
        customTools={customTools}
        runs={runs}
        onRestoreBackup={handleRestoreBackup}
      />

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-lg shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceApp />
    </ErrorBoundary>
  );
}
