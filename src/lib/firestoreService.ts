import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import { LIMITS, STARTER_AGENT_TEMPLATES } from './toolsCatalog';
import {
  AgentConfig,
  AgentDraftInput,
  AgentVersion,
  ChatAttachmentMeta,
  ChatMessage,
  CitationItem,
  ConversationSummary,
  CustomTool,
  CustomToolDraftInput,
  EvalRun,
  EvalSuite,
  EvalSuiteDraftInput,
  KnowledgeCitation,
  KnowledgeDoc,
  RunLog,
  TimestampLike,
  TraceStep,
  UserProfile,
  WorkflowConfig,
  WorkflowDraftInput,
  WorkflowRunRecord,
} from '../types/agent';

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function clamp(text: string, maxLen: number): string {
  const trimmed = text.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function getMillis(ts?: TimestampLike): number {
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  return 0;
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const payload = {
      uid: user.uid,
      displayName: clamp(user.displayName || 'Workspace User', 100) || 'Workspace User',
      photoURL: clamp(user.photoURL || '', 500),
      seededTemplates: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      uid: payload.uid,
      displayName: payload.displayName,
      photoURL: payload.photoURL,
      seededTemplates: false,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listAgents(uid: string): Promise<AgentConfig[]> {
  try {
    const q = query(
      collection(db, 'agents'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AgentConfig, 'id'>) }))
      .sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
        return getMillis(b.updatedAt) - getMillis(a.updatedAt);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'agents');
  }
}

export async function createAgent(uid: string, input: AgentDraftInput): Promise<AgentConfig> {
  const id = makeSafeId('agent');
  const path = `agents/${id}`;
  const data = {
    ownerId: uid,
    name: clamp(input.name, LIMITS.AGENT_NAME) || '未命名 Agent',
    description: clamp(input.description, LIMITS.AGENT_DESC),
    category: input.category,
    avatarKey: clamp(input.avatarKey, 200),
    model: input.model,
    thinkingLevel: input.model === 'gemini-3.5-flash-lite' ? 'minimal' : input.thinkingLevel,
    systemInstruction: clamp(input.systemInstruction, LIMITS.SYSTEM_INSTRUCTION),
    enabledTools: input.enabledTools.slice(0, 10),
    customToolIds: (input.customToolIds || []).slice(0, 10),
    knowledgeIds: input.knowledgeIds.slice(0, 20),
    starterPrompts: input.starterPrompts
      .map((p) => clamp(p, 200))
      .filter(Boolean)
      .slice(0, 6),
    ...(typeof input.pinned === 'boolean' ? { pinned: input.pinned } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'agents', id), data);
    return {
      id,
      ...data,
      createdAt: { seconds: Math.floor(Date.now() / 1000) },
      updatedAt: { seconds: Math.floor(Date.now() / 1000) },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAgent(
  agentId: string,
  input: AgentDraftInput
): Promise<void> {
  const path = `agents/${agentId}`;
  const updateData = {
    name: clamp(input.name, LIMITS.AGENT_NAME) || '未命名 Agent',
    description: clamp(input.description, LIMITS.AGENT_DESC),
    category: input.category,
    avatarKey: clamp(input.avatarKey, 200),
    model: input.model,
    thinkingLevel: input.model === 'gemini-3.5-flash-lite' ? 'minimal' : input.thinkingLevel,
    systemInstruction: clamp(input.systemInstruction, LIMITS.SYSTEM_INSTRUCTION),
    enabledTools: input.enabledTools.slice(0, 10),
    customToolIds: (input.customToolIds || []).slice(0, 10),
    knowledgeIds: input.knowledgeIds.slice(0, 20),
    starterPrompts: input.starterPrompts
      .map((p) => clamp(p, 200))
      .filter(Boolean)
      .slice(0, 6),
    ...(typeof input.pinned === 'boolean' ? { pinned: input.pinned } : {}),
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(db, 'agents', agentId), updateData);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleAgentPinned(agentId: string, pinned: boolean): Promise<void> {
  const path = `agents/${agentId}`;
  try {
    await updateDoc(doc(db, 'agents', agentId), {
      pinned,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAgent(agentId: string): Promise<void> {
  const path = `agents/${agentId}`;
  try {
    await deleteDoc(doc(db, 'agents', agentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function importStarterTemplates(uid: string): Promise<AgentConfig[]> {
  try {
    const batch = writeBatch(db);
    const created: AgentConfig[] = [];
    const nowSec = Math.floor(Date.now() / 1000);
    for (const tpl of STARTER_AGENT_TEMPLATES) {
      const id = makeSafeId('tpl');
      const data = {
        ownerId: uid,
        ...tpl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, 'agents', id), data);
      created.push({
        id,
        ...tpl,
        ownerId: uid,
        createdAt: { seconds: nowSec },
        updatedAt: { seconds: nowSec },
      });
    }
    batch.update(doc(db, 'users', uid), {
      seededTemplates: true,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'agents');
  }
}

// --- Knowledge Base ---
export async function listKnowledge(uid: string): Promise<KnowledgeDoc[]> {
  try {
    const q = query(
      collection(db, 'knowledge'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<KnowledgeDoc, 'id'>) }))
      .sort((a, b) => getMillis(b.updatedAt) - getMillis(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'knowledge');
  }
}

export async function createKnowledge(
  uid: string,
  input: { title: string; category: string; content: string }
): Promise<KnowledgeDoc> {
  const id = makeSafeId('kb');
  const content = clamp(input.content, LIMITS.KB_CONTENT);
  const data = {
    ownerId: uid,
    title: clamp(input.title, LIMITS.KB_TITLE) || '未命名文档',
    category: clamp(input.category, LIMITS.KB_CATEGORY) || '产品规范',
    content,
    charCount: content.length,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'knowledge', id), data);
    const nowSec = Math.floor(Date.now() / 1000);
    return {
      id,
      ...data,
      createdAt: { seconds: nowSec },
      updatedAt: { seconds: nowSec },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `knowledge/${id}`);
  }
}

export async function updateKnowledge(
  docId: string,
  input: { title: string; category: string; content: string }
): Promise<void> {
  const content = clamp(input.content, LIMITS.KB_CONTENT);
  try {
    await updateDoc(doc(db, 'knowledge', docId), {
      title: clamp(input.title, LIMITS.KB_TITLE) || '未命名文档',
      category: clamp(input.category, LIMITS.KB_CATEGORY) || '产品规范',
      content,
      charCount: content.length,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `knowledge/${docId}`);
  }
}

export async function deleteKnowledge(docId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'knowledge', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `knowledge/${docId}`);
  }
}

// --- Conversations & Messages ---
export async function listConversations(uid: string): Promise<ConversationSummary[]> {
  try {
    const q = query(
      collection(db, 'conversations'),
      where('ownerId', '==', uid),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ConversationSummary, 'id'>) }))
      .sort((a, b) => getMillis(b.updatedAt) - getMillis(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'conversations');
  }
}

export async function createConversation(
  uid: string,
  agent: AgentConfig,
  title: string
): Promise<ConversationSummary> {
  const id = makeSafeId('conv');
  const data = {
    ownerId: uid,
    agentId: agent.id,
    agentName: clamp(agent.name, LIMITS.AGENT_NAME),
    title: clamp(title, LIMITS.CONVERSATION_TITLE) || '新对话',
    messageCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'conversations', id), data);
    const nowSec = Math.floor(Date.now() / 1000);
    return {
      id,
      ...data,
      createdAt: { seconds: nowSec },
      updatedAt: { seconds: nowSec },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `conversations/${id}`);
  }
}

export async function updateConversationMeta(
  conversationId: string,
  patch: { title: string; agentName: string; messageCount: number }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      title: clamp(patch.title, LIMITS.CONVERSATION_TITLE),
      agentName: clamp(patch.agentName, LIMITS.AGENT_NAME),
      messageCount: Math.min(1000, Math.max(0, patch.messageCount)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function listMessages(uid: string, conversationId: string): Promise<ChatMessage[]> {
  const path = `conversations/${conversationId}/messages`;
  try {
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) }))
      .sort((a, b) => getMillis(a.createdAt) - getMillis(b.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function addMessage(
  uid: string,
  conversationId: string,
  input: {
    role: 'user' | 'assistant';
    content: string;
    model: string;
    latencyMs: number;
    citations: CitationItem[];
    traceSteps: TraceStep[];
    knowledgeCitations?: KnowledgeCitation[];
    attachments?: ChatAttachmentMeta[];
  }
): Promise<ChatMessage> {
  const id = makeSafeId('msg');
  const path = `conversations/${conversationId}/messages/${id}`;
  const cleanKnowledgeCitations = (input.knowledgeCitations || []).slice(0, 12).map((kc) => ({
    snippetId: String(kc.snippetId || '').slice(0, 16),
    docId: String(kc.docId || '').slice(0, 128),
    docTitle: String(kc.docTitle || '').slice(0, 120),
    heading: String(kc.heading || '').slice(0, 80),
    content: String(kc.content || '').slice(0, 800),
    score: Math.max(0, Math.round((Number(kc.score) || 0) * 10) / 10),
    matchedTerms: (kc.matchedTerms || []).slice(0, 8).map((t) => String(t).slice(0, 32)),
  }));
  const cleanAttachments: ChatAttachmentMeta[] = (input.attachments || []).slice(0, 3).map((att) => ({
    name: String(att.name || '附件').slice(0, 120),
    mimeType: String(att.mimeType || 'application/octet-stream').slice(0, 80),
    kind: att.kind === 'image' || att.kind === 'pdf' ? att.kind : 'text',
    sizeBytes: Math.min(20_000_000, Math.max(0, Math.round(Number(att.sizeBytes) || 0))),
  }));
  const data = {
    ownerId: uid,
    role: input.role,
    content: input.content.slice(0, LIMITS.MESSAGE_CONTENT),
    model: input.model.slice(0, 60),
    latencyMs: Math.min(600000, Math.max(0, Math.round(input.latencyMs))),
    citations: input.citations.slice(0, 20).map((c) => ({
      url: String(c.url || '').slice(0, 500),
      title: String(c.title || '').slice(0, 120),
    })),
    traceSteps: input.traceSteps.slice(0, 40).map((s) => ({
      kind: s.kind,
      title: String(s.title || '').slice(0, 120),
      detail: String(s.detail || '').slice(0, 1200),
    })),
    ...(cleanKnowledgeCitations.length > 0 ? { knowledgeCitations: cleanKnowledgeCitations } : {}),
    ...(cleanAttachments.length > 0 ? { attachments: cleanAttachments } : {}),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'conversations', conversationId, 'messages', id), data);
    return {
      id,
      ...data,
      createdAt: { seconds: Math.floor(Date.now() / 1000) },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteMessagesByIds(
  conversationId: string,
  messageIds: string[]
): Promise<void> {
  if (messageIds.length === 0) return;
  try {
    for (const msgId of messageIds) {
      await deleteDoc(doc(db, 'conversations', conversationId, 'messages', msgId));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `conversations/${conversationId}/messages`);
  }
}

export async function deleteConversation(uid: string, conversationId: string): Promise<void> {
  try {
    const msgs = await listMessages(uid, conversationId);
    for (const msg of msgs) {
      await deleteDoc(doc(db, 'conversations', conversationId, 'messages', msg.id));
    }
    await deleteDoc(doc(db, 'conversations', conversationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `conversations/${conversationId}`);
  }
}

// --- Execution Logs ---
export async function listRuns(uid: string): Promise<RunLog[]> {
  try {
    const q = query(
      collection(db, 'runs'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<RunLog, 'id'>) }))
      .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'runs');
  }
}

export async function createRunLog(
  uid: string,
  input: Omit<RunLog, 'id' | 'ownerId' | 'createdAt'>
): Promise<RunLog> {
  const id = makeSafeId('run');
  const data = {
    ownerId: uid,
    agentId: input.agentId,
    agentName: clamp(input.agentName, LIMITS.AGENT_NAME) || '未命名 Agent',
    model: input.model.slice(0, 60),
    status: input.status,
    promptPreview: input.promptPreview.slice(0, LIMITS.PROMPT_PREVIEW),
    outputPreview: input.outputPreview.slice(0, LIMITS.OUTPUT_PREVIEW),
    errorMessage: input.errorMessage.slice(0, LIMITS.ERROR_PREVIEW),
    toolsUsed: input.toolsUsed.slice(0, 12),
    toolCallCount: Math.min(100, Math.max(0, Math.round(input.toolCallCount))),
    citationCount: Math.min(50, Math.max(0, Math.round(input.citationCount))),
    latencyMs: Math.min(600000, Math.max(0, Math.round(input.latencyMs))),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'runs', id), data);
    return {
      id,
      ...data,
      createdAt: { seconds: Math.floor(Date.now() / 1000) },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `runs/${id}`);
  }
}

export async function deleteRunLog(runId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'runs', runId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `runs/${runId}`);
  }
}

// --- Agent Prompt Version Snapshots ---
export async function listAgentVersions(
  uid: string,
  agentId: string
): Promise<AgentVersion[]> {
  const path = `agents/${agentId}/versions`;
  try {
    const q = query(
      collection(db, 'agents', agentId, 'versions'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AgentVersion, 'id'>) }))
      .sort((a, b) => (b.versionNumber || 0) - (a.versionNumber || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createAgentVersion(
  uid: string,
  agentId: string,
  input: {
    versionNumber: number;
    note: string;
    systemInstruction: string;
    model: AgentConfig['model'];
    thinkingLevel: AgentConfig['thinkingLevel'];
    enabledTools: AgentConfig['enabledTools'];
    customToolIds?: string[];
  }
): Promise<AgentVersion> {
  const id = makeSafeId('ver');
  const path = `agents/${agentId}/versions/${id}`;
  const data = {
    ownerId: uid,
    agentId,
    versionNumber: Math.max(1, Math.min(10000, Math.round(input.versionNumber))),
    note: clamp(input.note, LIMITS.VERSION_NOTE),
    systemInstruction: clamp(input.systemInstruction, LIMITS.SYSTEM_INSTRUCTION),
    model: input.model,
    thinkingLevel: input.model === 'gemini-3.5-flash-lite' ? 'minimal' : input.thinkingLevel,
    enabledTools: input.enabledTools.slice(0, 10),
    customToolIds: (input.customToolIds || []).slice(0, 10),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'agents', agentId, 'versions', id), data);
    return {
      id,
      ...data,
      createdAt: { seconds: Math.floor(Date.now() / 1000) },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteAgentVersion(agentId: string, versionId: string): Promise<void> {
  const path = `agents/${agentId}/versions/${versionId}`;
  try {
    await deleteDoc(doc(db, 'agents', agentId, 'versions', versionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Multi-Agent Workflows ---
export async function listWorkflows(uid: string): Promise<WorkflowConfig[]> {
  try {
    const q = query(
      collection(db, 'workflows'),
      where('ownerId', '==', uid),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<WorkflowConfig, 'id'>) }))
      .sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
        return getMillis(b.updatedAt) - getMillis(a.updatedAt);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'workflows');
  }
}

function sanitizeWorkflowSteps(steps: WorkflowDraftInput['steps']) {
  return steps.slice(0, 8).map((s, idx) => {
    const cleanStep: {
      id: string;
      agentId: string;
      label: string;
      instructionTemplate: string;
      x?: number;
      y?: number;
    } = {
      id: clamp(s.id || `step_${idx}`, 64),
      agentId: clamp(s.agentId, 128),
      label: clamp(s.label || `步骤 ${idx + 1}`, 80),
      instructionTemplate: clamp(s.instructionTemplate || '{{input}}', 4000),
    };
    if (typeof s.x === 'number' && Number.isFinite(s.x)) {
      cleanStep.x = Math.max(0, Math.min(4000, Math.round(s.x)));
    }
    if (typeof s.y === 'number' && Number.isFinite(s.y)) {
      cleanStep.y = Math.max(0, Math.min(4000, Math.round(s.y)));
    }
    return cleanStep;
  });
}

function sanitizeWorkflowEdges(
  steps: Array<{ id: string }>,
  edges?: WorkflowDraftInput['edges']
) {
  if (!edges) return undefined;
  const validIds = new Set(steps.map((s) => s.id));
  const seen = new Set<string>();
  const cleaned: Array<{
    id: string;
    fromStepId: string;
    toStepId: string;
    conditionType: 'always' | 'contains' | 'not_contains' | 'ai_condition';
    conditionValue: string;
    label?: string;
  }> = [];
  for (const e of edges.slice(0, 24)) {
    if (!e || !validIds.has(e.fromStepId) || !validIds.has(e.toStepId)) continue;
    if (e.fromStepId === e.toStepId) continue;
    const key = `${e.fromStepId}-->${e.toStepId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const conditionType: 'always' | 'contains' | 'not_contains' | 'ai_condition' =
      e.conditionType === 'contains' ||
      e.conditionType === 'not_contains' ||
      e.conditionType === 'ai_condition'
        ? e.conditionType
        : 'always';
    const item: {
      id: string;
      fromStepId: string;
      toStepId: string;
      conditionType: 'always' | 'contains' | 'not_contains' | 'ai_condition';
      conditionValue: string;
      label?: string;
    } = {
      id: clamp(e.id || makeSafeId('edge'), 64),
      fromStepId: clamp(e.fromStepId, 64),
      toStepId: clamp(e.toStepId, 64),
      conditionType,
      conditionValue: clamp(e.conditionValue || '', 200),
    };
    if (e.label && e.label.trim()) {
      item.label = clamp(e.label, 40);
    }
    cleaned.push(item);
  }
  return cleaned;
}

export async function createWorkflow(
  uid: string,
  input: WorkflowDraftInput
): Promise<WorkflowConfig> {
  const id = makeSafeId('wf');
  const cleanSteps = sanitizeWorkflowSteps(input.steps);
  const cleanEdges = sanitizeWorkflowEdges(cleanSteps, input.edges);
  const data = {
    ownerId: uid,
    name: clamp(input.name, LIMITS.WORKFLOW_NAME) || '未命名工作流',
    description: clamp(input.description, LIMITS.WORKFLOW_DESC),
    steps: cleanSteps,
    ...(cleanEdges !== undefined ? { edges: cleanEdges } : {}),
    ...(typeof input.pinned === 'boolean' ? { pinned: input.pinned } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'workflows', id), data);
    const nowSec = Math.floor(Date.now() / 1000);
    return {
      id,
      ...data,
      createdAt: { seconds: nowSec },
      updatedAt: { seconds: nowSec },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `workflows/${id}`);
  }
}

export async function updateWorkflow(
  workflowId: string,
  input: WorkflowDraftInput
): Promise<void> {
  const cleanSteps = sanitizeWorkflowSteps(input.steps);
  const cleanEdges = sanitizeWorkflowEdges(cleanSteps, input.edges);
  const updateData = {
    name: clamp(input.name, LIMITS.WORKFLOW_NAME) || '未命名工作流',
    description: clamp(input.description, LIMITS.WORKFLOW_DESC),
    steps: cleanSteps,
    ...(cleanEdges !== undefined ? { edges: cleanEdges } : {}),
    ...(typeof input.pinned === 'boolean' ? { pinned: input.pinned } : {}),
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(db, 'workflows', workflowId), updateData);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workflows/${workflowId}`);
  }
}

export async function toggleWorkflowPinned(
  workflowId: string,
  pinned: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'workflows', workflowId), {
      pinned,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workflows/${workflowId}`);
  }
}

export async function deleteWorkflow(workflowId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'workflows', workflowId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `workflows/${workflowId}`);
  }
}

// --- Evaluation Suites & Runs ---
export async function listEvalSuites(uid: string): Promise<EvalSuite[]> {
  try {
    const q = query(
      collection(db, 'evalSuites'),
      where('ownerId', '==', uid),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<EvalSuite, 'id'>) }))
      .sort((a, b) => getMillis(b.updatedAt) - getMillis(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'evalSuites');
  }
}

export async function createEvalSuite(
  uid: string,
  input: EvalSuiteDraftInput
): Promise<EvalSuite> {
  const id = makeSafeId('evalsuite');
  const data = {
    ownerId: uid,
    name: clamp(input.name, LIMITS.EVAL_NAME) || '未命名评测集',
    description: clamp(input.description, LIMITS.EVAL_DESC),
    cases: input.cases.slice(0, 25).map((c, idx) => ({
      id: clamp(c.id || `case_${idx + 1}`, 64),
      prompt: clamp(c.prompt, 4000),
      expectedKeywords: c.expectedKeywords
        .map((k) => clamp(k, 80))
        .filter(Boolean)
        .slice(0, 12),
      judgeCriteria: clamp(c.judgeCriteria || '', 1000),
    })),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'evalSuites', id), data);
    const nowSec = Math.floor(Date.now() / 1000);
    return {
      id,
      ...data,
      createdAt: { seconds: nowSec },
      updatedAt: { seconds: nowSec },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `evalSuites/${id}`);
  }
}

export async function updateEvalSuite(
  suiteId: string,
  input: EvalSuiteDraftInput
): Promise<void> {
  const updateData = {
    name: clamp(input.name, LIMITS.EVAL_NAME) || '未命名评测集',
    description: clamp(input.description, LIMITS.EVAL_DESC),
    cases: input.cases.slice(0, 25).map((c, idx) => ({
      id: clamp(c.id || `case_${idx + 1}`, 64),
      prompt: clamp(c.prompt, 4000),
      expectedKeywords: c.expectedKeywords
        .map((k) => clamp(k, 80))
        .filter(Boolean)
        .slice(0, 12),
      judgeCriteria: clamp(c.judgeCriteria || '', 1000),
    })),
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(db, 'evalSuites', suiteId), updateData);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `evalSuites/${suiteId}`);
  }
}

export async function deleteEvalSuite(suiteId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'evalSuites', suiteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `evalSuites/${suiteId}`);
  }
}

export async function listEvalRuns(uid: string): Promise<EvalRun[]> {
  try {
    const q = query(
      collection(db, 'evalRuns'),
      where('ownerId', '==', uid),
      limit(80)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<EvalRun, 'id'>) }))
      .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'evalRuns');
  }
}

export async function createEvalRun(
  uid: string,
  input: Omit<EvalRun, 'id' | 'ownerId' | 'createdAt'>
): Promise<EvalRun> {
  const id = makeSafeId('evalrun');
  const clampedResults = input.results.slice(0, 25);
  const totalCases = Math.max(1, Math.min(25, Math.round(input.totalCases || clampedResults.length || 1)));
  const passedCases = Math.max(0, Math.min(totalCases, Math.round(input.passedCases || 0)));
  const data = {
    ownerId: uid,
    suiteId: input.suiteId,
    suiteName: clamp(input.suiteName, LIMITS.EVAL_NAME) || '未命名评测集',
    agentId: input.agentId,
    agentName: clamp(input.agentName, LIMITS.AGENT_NAME) || 'Agent',
    model: input.model.slice(0, 60),
    totalCases,
    passedCases,
    passRate: Math.max(0, Math.min(100, Math.round((input.passRate || 0) * 10) / 10)),
    avgLatencyMs: Math.max(0, Math.min(600000, Math.round(input.avgLatencyMs || 0))),
    results: clampedResults,
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'evalRuns', id), data);
    return {
      id,
      ...data,
      createdAt: { seconds: Math.floor(Date.now() / 1000) },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `evalRuns/${id}`);
  }
}

export async function deleteEvalRun(evalRunId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'evalRuns', evalRunId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `evalRuns/${evalRunId}`);
  }
}

// --- Custom HTTP / Webhook Tools ---
function sanitizeCustomToolSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+/, '');
  const withPrefix = !cleaned || !/^[a-z]/.test(cleaned) ? `tool_${cleaned || 'webhook'}` : cleaned;
  return withPrefix.slice(0, LIMITS.CUSTOM_TOOL_SLUG);
}

function normalizeCustomToolPayload(input: CustomToolDraftInput) {
  return {
    name: clamp(input.name, LIMITS.CUSTOM_TOOL_NAME) || '未命名工具',
    slug: sanitizeCustomToolSlug(input.slug || input.name),
    description: clamp(input.description, LIMITS.CUSTOM_TOOL_DESC),
    method: input.method,
    url: clamp(input.url, LIMITS.CUSTOM_TOOL_URL),
    headers: (input.headers || [])
      .map((h) => ({
        key: clamp(h.key, 64),
        value: clamp(h.value, 300),
      }))
      .filter((h) => h.key.length > 0)
      .slice(0, 8),
    parameters: (input.parameters || [])
      .map((p) => ({
        name: clamp(p.name, 48).replace(/[^a-zA-Z0-9_]/g, ''),
        type: p.type,
        description: clamp(p.description, 200),
        required: Boolean(p.required),
      }))
      .filter((p) => p.name.length > 0)
      .slice(0, 10),
  };
}

export async function listCustomTools(uid: string): Promise<CustomTool[]> {
  try {
    const q = query(
      collection(db, 'customTools'),
      where('ownerId', '==', uid),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CustomTool, 'id'>) }))
      .sort((a, b) => getMillis(b.updatedAt) - getMillis(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'customTools');
  }
}

export async function createCustomTool(
  uid: string,
  input: CustomToolDraftInput
): Promise<CustomTool> {
  const id = makeSafeId('ctool');
  const normalized = normalizeCustomToolPayload(input);
  const data = {
    ownerId: uid,
    ...normalized,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'customTools', id), data);
    const nowSec = Math.floor(Date.now() / 1000);
    return {
      id,
      ...data,
      createdAt: { seconds: nowSec },
      updatedAt: { seconds: nowSec },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `customTools/${id}`);
  }
}

export async function updateCustomTool(
  toolId: string,
  input: CustomToolDraftInput
): Promise<CustomToolDraftInput> {
  const normalized = normalizeCustomToolPayload(input);
  try {
    await updateDoc(doc(db, 'customTools', toolId), {
      ...normalized,
      updatedAt: serverTimestamp(),
    });
    return normalized;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `customTools/${toolId}`);
  }
}

export async function deleteCustomTool(toolId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'customTools', toolId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `customTools/${toolId}`);
  }
}

// --- Workflow Execution History (Replay) ---
export async function listWorkflowRuns(uid: string): Promise<WorkflowRunRecord[]> {
  try {
    const q = query(
      collection(db, 'workflowRuns'),
      where('ownerId', '==', uid),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<WorkflowRunRecord, 'id'>) }))
      .sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'workflowRuns');
  }
}

export async function createWorkflowRun(
  uid: string,
  input: Omit<WorkflowRunRecord, 'id' | 'ownerId' | 'createdAt'>
): Promise<WorkflowRunRecord> {
  const id = makeSafeId('wfrun');
  const clampedSteps = (input.steps || []).slice(0, 8).map((st, idx) => ({
    stepIndex: typeof st.stepIndex === 'number' ? st.stepIndex : idx,
    ...(st.stepId ? { stepId: clamp(st.stepId, 64) } : {}),
    label: clamp(st.label || `步骤 ${idx + 1}`, 80),
    agentName: clamp(st.agentName || 'Agent', 80),
    status:
      st.status === 'error'
        ? ('error' as const)
        : st.status === 'skipped'
          ? ('skipped' as const)
          : ('done' as const),
    outputText: String(st.outputText || '').slice(0, 8000),
    latencyMs: Math.max(0, Math.min(600000, Math.round(st.latencyMs || 0))),
    traceSteps: (st.traceSteps || []).slice(0, 20).map((t) => ({
      kind: t.kind,
      title: String(t.title || '').slice(0, 120),
      detail: String(t.detail || '').slice(0, 800),
    })),
    citations: (st.citations || []).slice(0, 12).map((c) => ({
      url: String(c.url || '').slice(0, 500),
      title: String(c.title || '').slice(0, 120),
    })),
  }));

  const data = {
    ownerId: uid,
    workflowId: input.workflowId,
    workflowName: clamp(input.workflowName, LIMITS.WORKFLOW_NAME) || '未命名工作流',
    inputPrompt: String(input.inputPrompt || '').slice(0, 4000),
    status: input.status,
    totalLatencyMs: Math.max(0, Math.min(600000, Math.round(input.totalLatencyMs || 0))),
    stepCount: clampedSteps.length,
    finalOutputPreview: String(input.finalOutputPreview || '').slice(0, 1000),
    errorMessage: String(input.errorMessage || '').slice(0, 500),
    steps: clampedSteps,
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'workflowRuns', id), data);
    return {
      id,
      ...data,
      createdAt: { seconds: Math.floor(Date.now() / 1000) },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `workflowRuns/${id}`);
  }
}

export async function deleteWorkflowRun(wfRunId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'workflowRuns', wfRunId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `workflowRuns/${wfRunId}`);
  }
}


