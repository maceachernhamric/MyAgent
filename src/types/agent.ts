export type AgentCategory =
  | 'research'
  | 'engineering'
  | 'product'
  | 'writing'
  | 'data'
  | 'custom';

export type AgentModel = 'gemini-helium' | 'gemini-3.5-flash-lite';

export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export type ToolId =
  | 'google_search'
  | 'url_context'
  | 'calculate_expression'
  | 'get_current_datetime'
  | 'analyze_text_stats'
  | 'format_json_schema';

export type NavSection =
  | 'agents'
  | 'workflows'
  | 'playground'
  | 'evals'
  | 'knowledge'
  | 'tools'
  | 'runs';

export interface TimestampLike {
  toMillis?: () => number;
  seconds?: number;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  photoURL: string;
  seededTemplates: boolean;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface AgentConfig {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  category: AgentCategory;
  avatarKey: string;
  model: AgentModel;
  thinkingLevel: ThinkingLevel;
  systemInstruction: string;
  enabledTools: ToolId[];
  customToolIds?: string[];
  knowledgeIds: string[];
  starterPrompts: string[];
  pinned?: boolean;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface AgentVersion {
  id: string;
  ownerId: string;
  agentId: string;
  versionNumber: number;
  note: string;
  systemInstruction: string;
  model: AgentModel;
  thinkingLevel: ThinkingLevel;
  enabledTools: ToolId[];
  customToolIds?: string[];
  createdAt?: TimestampLike;
}

export type WorkflowEdgeConditionType = 'always' | 'contains' | 'not_contains' | 'ai_condition';

export interface WorkflowEdge {
  id: string;
  fromStepId: string;
  toStepId: string;
  conditionType: WorkflowEdgeConditionType;
  conditionValue: string;
  label?: string;
}

export interface WorkflowStep {
  id: string;
  agentId: string;
  label: string;
  instructionTemplate: string;
  x?: number;
  y?: number;
}

export interface WorkflowConfig {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  steps: WorkflowStep[];
  edges?: WorkflowEdge[];
  pinned?: boolean;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface WorkflowDraftInput {
  name: string;
  description: string;
  steps: WorkflowStep[];
  edges?: WorkflowEdge[];
  pinned?: boolean;
}

export interface KnowledgeDoc {
  id: string;
  ownerId: string;
  title: string;
  category: string;
  content: string;
  charCount: number;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface CitationItem {
  url: string;
  title: string;
}

export interface TraceStep {
  kind: 'thought' | 'search' | 'url' | 'tool_call' | 'tool_result';
  title: string;
  detail: string;
}

export interface KnowledgeCitation {
  snippetId: string;
  docId: string;
  docTitle: string;
  heading: string;
  content: string;
  score: number;
  matchedTerms: string[];
}

export interface ConversationSummary {
  id: string;
  ownerId: string;
  agentId: string;
  agentName: string;
  title: string;
  messageCount: number;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface ChatAttachmentMeta {
  name: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'text';
  sizeBytes: number;
}

export interface ChatAttachmentPayload extends ChatAttachmentMeta {
  dataBase64?: string;
  textContent?: string;
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  ownerId: string;
  role: 'user' | 'assistant';
  content: string;
  model: string;
  latencyMs: number;
  citations: CitationItem[];
  traceSteps: TraceStep[];
  knowledgeCitations?: KnowledgeCitation[];
  attachments?: ChatAttachmentMeta[];
  createdAt?: TimestampLike;
}

export interface RunLog {
  id: string;
  ownerId: string;
  agentId: string;
  agentName: string;
  model: string;
  status: 'success' | 'error';
  promptPreview: string;
  outputPreview: string;
  errorMessage: string;
  toolsUsed: string[];
  toolCallCount: number;
  citationCount: number;
  latencyMs: number;
  createdAt?: TimestampLike;
}

export interface AgentDraftInput {
  name: string;
  description: string;
  category: AgentCategory;
  avatarKey: string;
  model: AgentModel;
  thinkingLevel: ThinkingLevel;
  systemInstruction: string;
  enabledTools: ToolId[];
  customToolIds?: string[];
  knowledgeIds: string[];
  starterPrompts: string[];
  pinned?: boolean;
}

export interface EvalCase {
  id: string;
  prompt: string;
  expectedKeywords: string[];
  judgeCriteria: string;
}

export interface EvalSuite {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  cases: EvalCase[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface EvalSuiteDraftInput {
  name: string;
  description: string;
  cases: EvalCase[];
}

export interface EvalCaseResult {
  caseId: string;
  prompt: string;
  expectedKeywords: string[];
  matchedKeywords: string[];
  missingKeywords: string[];
  judgeCriteria: string;
  actualOutput: string;
  passed: boolean;
  score: number;
  reason: string;
  latencyMs: number;
  errorMessage: string;
}

export interface EvalRun {
  id: string;
  ownerId: string;
  suiteId: string;
  suiteName: string;
  agentId: string;
  agentName: string;
  model: string;
  totalCases: number;
  passedCases: number;
  passRate: number;
  avgLatencyMs: number;
  results: EvalCaseResult[];
  createdAt?: TimestampLike;
}

export interface CustomToolHeader {
  key: string;
  value: string;
}

export interface CustomToolParam {
  name: string;
  type: 'string' | 'number' | 'boolean';
  description: string;
  required: boolean;
}

export interface CustomTool {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT';
  url: string;
  headers: CustomToolHeader[];
  parameters: CustomToolParam[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface CustomToolDraftInput {
  name: string;
  slug: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT';
  url: string;
  headers: CustomToolHeader[];
  parameters: CustomToolParam[];
}

export interface WorkflowRunStepRecord {
  stepIndex: number;
  stepId?: string;
  label: string;
  agentName: string;
  status: 'done' | 'error' | 'skipped';
  outputText: string;
  latencyMs: number;
  traceSteps: TraceStep[];
  citations: CitationItem[];
}

export interface WorkflowRunRecord {
  id: string;
  ownerId: string;
  workflowId: string;
  workflowName: string;
  inputPrompt: string;
  status: 'success' | 'error';
  totalLatencyMs: number;
  stepCount: number;
  finalOutputPreview: string;
  errorMessage: string;
  steps: WorkflowRunStepRecord[];
  createdAt?: TimestampLike;
}
