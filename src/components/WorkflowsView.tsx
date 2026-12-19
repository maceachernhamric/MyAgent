import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileJson,
  GitBranch,
  GitCompare,
  History,
  Layers,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  AgentConfig,
  CitationItem,
  CustomTool,
  KnowledgeDoc,
  TraceStep,
  WorkflowConfig,
  WorkflowDraftInput,
  WorkflowEdge,
  WorkflowRunRecord,
  WorkflowRunStepRecord,
  WorkflowStep,
} from '../types/agent';
import { consumeSsePost } from '../lib/sse';
import { getMillis } from '../lib/firestoreService';
import { LIMITS } from '../lib/toolsCatalog';
import {
  autoLayoutWorkflow,
  deriveWorkflowEdges,
  ensureNodePositions,
  getTopologySummary,
  makeEdgeId,
  makeStepId,
  validateDag,
} from '../lib/workflowGraph';
import { WorkflowCanvas, type CanvasEdgeRuntime } from './WorkflowCanvas';
import { WorkflowRunDiffModal } from './WorkflowRunDiffModal';
import { WorkflowBatchModal, type BatchPreparedStep } from './WorkflowBatchModal';

interface WorkflowsViewProps {
  workflows: WorkflowConfig[];
  workflowRuns: WorkflowRunRecord[];
  agents: AgentConfig[];
  knowledgeDocs: KnowledgeDoc[];
  customTools: CustomTool[];
  loading: boolean;
  onCreateWorkflow: (input: WorkflowDraftInput) => Promise<WorkflowConfig>;
  onUpdateWorkflow: (id: string, input: WorkflowDraftInput) => Promise<void>;
  onDeleteWorkflow: (id: string) => Promise<void>;
  onDuplicateWorkflow: (wf: WorkflowConfig) => Promise<void>;
  onTogglePinWorkflow: (wf: WorkflowConfig) => Promise<void>;
  onSaveWorkflowRun: (
    input: Omit<WorkflowRunRecord, 'id' | 'ownerId' | 'createdAt'>
  ) => Promise<WorkflowRunRecord | void>;
  onDeleteWorkflowRun: (wfRunId: string) => Promise<void>;
  onRecordWorkflowRun: (payload: {
    workflow: WorkflowConfig;
    prompt: string;
    finalOutput: string;
    status: 'success' | 'error';
    errorMessage: string;
    toolsUsed: string[];
    toolCallCount: number;
    citationCount: number;
    latencyMs: number;
  }) => Promise<void>;
  onGoToAgents: () => void;
  onExportWorkflows: () => void;
  onImportWorkflows: (rawJson: string) => Promise<void>;
}

interface StepRuntimeState {
  stepId: string;
  stepIndex: number;
  label: string;
  agentName: string;
  status: 'pending' | 'running' | 'done' | 'error' | 'skipped';
  outputText: string;
  latencyMs: number;
  traceSteps: TraceStep[];
  citations: CitationItem[];
  parallelCount?: number;
}

function formatTime(ts?: { toMillis?: () => number; seconds?: number }): string {
  const ms = getMillis(ts);
  if (!ms) return '刚刚';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

export function WorkflowsView({
  workflows,
  workflowRuns,
  agents,
  knowledgeDocs,
  customTools,
  loading,
  onCreateWorkflow,
  onUpdateWorkflow,
  onDeleteWorkflow,
  onDuplicateWorkflow,
  onTogglePinWorkflow,
  onSaveWorkflowRun,
  onDeleteWorkflowRun,
  onRecordWorkflowRun,
  onGoToAgents,
  onExportWorkflows,
  onImportWorkflows,
}: WorkflowsViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<'canvas' | 'run' | 'history'>('canvas');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingWorkflow, setEditingWorkflow] = useState<WorkflowConfig | null>(null);

  // Visual Canvas draft topology state
  const [draftSteps, setDraftSteps] = useState<WorkflowStep[]>([]);
  const [draftEdges, setDraftEdges] = useState<WorkflowEdge[]>([]);
  const [graphDirty, setGraphDirty] = useState(false);
  const [savingGraph, setSavingGraph] = useState(false);
  const syncedWorkflowIdRef = useRef<string | null>(null);

  // Editor state
  const [wfName, setWfName] = useState('');
  const [wfDesc, setWfDesc] = useState('');
  const [wfSteps, setWfSteps] = useState<WorkflowStep[]>([]);
  const [editorError, setEditorError] = useState('');
  const [savingWf, setSavingWf] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Runner state
  const [taskInput, setTaskInput] = useState('');
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState('');
  const [stepStates, setStepStates] = useState<StepRuntimeState[]>([]);
  const [edgeRuntimeMeta, setEdgeRuntimeMeta] = useState<
    Record<string, CanvasEdgeRuntime>
  >({});
  const [totalLatencyMs, setTotalLatencyMs] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Replay state
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [replayIndex, setReplayIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showAllWorkflowRuns, setShowAllWorkflowRuns] = useState(false);
  const [diffRunAId, setDiffRunAId] = useState<string | null>(null);
  const [diffRunBId, setDiffRunBId] = useState<string | null>(null);
  const [diffModalOpen, setDiffModalOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);

  const handleJsonFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    await onImportWorkflows(text);
  };

  const selectedWorkflow = useMemo(
    () => workflows.find((w) => w.id === selectedId) || workflows[0] || null,
    [workflows, selectedId]
  );

  // Sync draft canvas topology when switching workflows or when clean upstream data refreshes
  useEffect(() => {
    if (!selectedWorkflow) {
      syncedWorkflowIdRef.current = null;
      setDraftSteps([]);
      setDraftEdges([]);
      setGraphDirty(false);
      return;
    }
    const switched = syncedWorkflowIdRef.current !== selectedWorkflow.id;
    if (switched || !graphDirty) {
      const normalizedSteps = selectedWorkflow.steps.map((s) => ({
        ...s,
        id: s.id || makeStepId(),
      }));
      const derivedEdges = deriveWorkflowEdges(normalizedSteps, selectedWorkflow.edges);
      const positionedSteps = ensureNodePositions(normalizedSteps, derivedEdges);
      setDraftSteps(positionedSteps);
      setDraftEdges(derivedEdges);
      setGraphDirty(false);
      syncedWorkflowIdRef.current = selectedWorkflow.id;
    }
  }, [selectedWorkflow, graphDirty]);

  const activeTopologySummary = useMemo(
    () => getTopologySummary(draftSteps, draftEdges),
    [draftSteps, draftEdges]
  );

  const filteredRuns = useMemo(() => {
    if (showAllWorkflowRuns || !selectedWorkflow) return workflowRuns;
    return workflowRuns.filter((r) => r.workflowId === selectedWorkflow.id);
  }, [workflowRuns, selectedWorkflow, showAllWorkflowRuns]);

  const activeReplayRun = useMemo(() => {
    if (selectedRunId) {
      const found = filteredRuns.find((r) => r.id === selectedRunId);
      if (found) return found;
    }
    return filteredRuns[0] || null;
  }, [filteredRuns, selectedRunId]);

  const agentMap = useMemo(() => {
    const map = new Map<string, AgentConfig>();
    for (const a of agents) map.set(a.id, a);
    return map;
  }, [agents]);

  const batchPreparedSteps = useMemo<BatchPreparedStep[]>(() => {
    const activeSteps = draftSteps.length > 0 ? draftSteps : selectedWorkflow?.steps || [];
    return activeSteps.map((step, idx) => {
      const ag = agentMap.get(step.agentId) || agents[0];
      const attachedDocs = ag
        ? knowledgeDocs
            .filter((d) => ag.knowledgeIds.includes(d.id))
            .map((d) => ({ id: d.id, title: d.title, content: d.content }))
        : [];
      const attachedCustomTools = ag
        ? customTools.filter((ct) => (ag.customToolIds || []).includes(ct.id))
        : [];
      return {
        id: step.id,
        label: step.label || `步骤 ${idx + 1}`,
        agentName: ag?.name || 'Agent',
        model: ag?.model || 'gemini-helium',
        thinkingLevel: ag?.thinkingLevel || 'medium',
        systemInstruction: ag?.systemInstruction || '',
        enabledTools: ag?.enabledTools || [],
        customTools: attachedCustomTools,
        knowledgeDocs: attachedDocs,
        instructionTemplate: step.instructionTemplate,
      };
    });
  }, [draftSteps, selectedWorkflow, agentMap, agents, knowledgeDocs, customTools]);

  // Auto-advance step-by-step replay timer
  useEffect(() => {
    if (!isPlaying || !activeReplayRun || activeReplayRun.steps.length === 0) return;
    const maxIdx = activeReplayRun.steps.length - 1;
    if (replayIndex >= maxIdx) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setReplayIndex((prev) => Math.min(maxIdx, prev + 1));
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [isPlaying, replayIndex, activeReplayRun]);

  const selectReplayRun = (run: WorkflowRunRecord) => {
    setSelectedRunId(run.id);
    setReplayIndex(0);
    setIsPlaying(false);
  };

  const openCreateEditor = () => {
    setEditingWorkflow(null);
    setWfName('');
    setWfDesc('');
    const first = agents[0]?.id || '';
    const second = agents[1]?.id || first;
    setWfSteps([
      {
        id: makeStepId(),
        agentId: first,
        label: '信息分析与拆解',
        instructionTemplate: '请围绕以下任务进行关键信息收集与结构化分析：\n\n{{input}}',
      },
      {
        id: makeStepId(),
        agentId: second,
        label: '审查与成稿输出',
        instructionTemplate:
          '原始需求：\n{{input}}\n\n基于前一阶段的输出：\n{{prev}}\n\n请完成审校、补充风险与可执行建议，输出最终结论。',
      },
    ]);
    setEditorError('');
    setEditorOpen(true);
  };

  const openEditEditor = (wf: WorkflowConfig) => {
    setEditingWorkflow(wf);
    setWfName(wf.name);
    setWfDesc(wf.description);
    setWfSteps(wf.steps.map((s) => ({ ...s })));
    setEditorError('');
    setEditorOpen(true);
  };

  const handleSaveGraph = async () => {
    if (!selectedWorkflow) return;
    const check = validateDag(draftSteps, draftEdges);
    if (!check.valid) {
      setRunError(check.cycleError || '工作流拓扑存在闭环，无法保存。');
      return;
    }
    setSavingGraph(true);
    setRunError('');
    try {
      await onUpdateWorkflow(selectedWorkflow.id, {
        name: selectedWorkflow.name,
        description: selectedWorkflow.description,
        steps: draftSteps,
        edges: draftEdges,
      });
      setGraphDirty(false);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : '保存拓扑失败');
    } finally {
      setSavingGraph(false);
    }
  };

  const handleSaveWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim()) {
      setEditorError('请输入工作流名称。');
      return;
    }
    if (wfSteps.length === 0) {
      setEditorError('请至少保留 1 个执行步骤。');
      return;
    }
    setSavingWf(true);
    setEditorError('');
    try {
      const normalizedSteps: WorkflowStep[] = wfSteps.map((s, idx) => ({
        id: s.id || makeStepId(),
        agentId: s.agentId || agents[0]?.id || '',
        label: s.label.trim() || `步骤 ${idx + 1}`,
        instructionTemplate:
          s.instructionTemplate.trim() || (idx === 0 ? '{{input}}' : '{{prev}}'),
        ...(typeof s.x === 'number' && typeof s.y === 'number' ? { x: s.x, y: s.y } : {}),
      }));

      let nextEdges: WorkflowEdge[];
      if (editingWorkflow?.edges !== undefined) {
        const validIds = new Set(normalizedSteps.map((s) => s.id));
        nextEdges = editingWorkflow.edges.filter(
          (ed) => validIds.has(ed.fromStepId) && validIds.has(ed.toStepId)
        );
      } else {
        nextEdges = [];
        for (let i = 0; i < normalizedSteps.length - 1; i++) {
          nextEdges.push({
            id: makeEdgeId(),
            fromStepId: normalizedSteps[i].id,
            toStepId: normalizedSteps[i + 1].id,
            conditionType: 'always',
            conditionValue: '',
          });
        }
      }

      const positionedSteps = ensureNodePositions(
        normalizedSteps,
        nextEdges
      );
      const needsAutoLayout = normalizedSteps.some(
        (s) => typeof s.x !== 'number' || typeof s.y !== 'number'
      );
      const finalSteps = needsAutoLayout
        ? autoLayoutWorkflow(normalizedSteps, nextEdges)
        : positionedSteps;

      const payload: WorkflowDraftInput = {
        name: wfName.trim(),
        description: wfDesc.trim(),
        steps: finalSteps,
        edges: nextEdges,
      };
      if (editingWorkflow) {
        await onUpdateWorkflow(editingWorkflow.id, payload);
        setSelectedId(editingWorkflow.id);
        setDraftSteps(finalSteps);
        setDraftEdges(nextEdges);
        setGraphDirty(false);
      } else {
        const created = await onCreateWorkflow(payload);
        setSelectedId(created.id);
      }
      setEditorOpen(false);
      setEditingWorkflow(null);
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingWf(false);
    }
  };

  const handleStopWorkflow = () => {
    abortRef.current?.abort();
  };

  const executeWorkflowFromStep = async (
    startIdx: number,
    existingSteps?: StepRuntimeState[],
    retryStepId?: string
  ) => {
    if (!selectedWorkflow || !taskInput.trim() || running) return;
    const activeSteps = draftSteps.length > 0 ? draftSteps : selectedWorkflow.steps;
    const activeEdges = draftEdges;
    const dagCheck = validateDag(activeSteps, activeEdges);
    if (!dagCheck.valid) {
      setRunError(dagCheck.cycleError || '工作流拓扑存在闭环依赖，请先修正连线。');
      return;
    }

    const prompt = taskInput.trim();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setRunError('');
    setTotalLatencyMs(null);
    if (mode === 'history') setMode('canvas');

    const preparedSteps = activeSteps.map((step, idx) => {
      const ag = agentMap.get(step.agentId) || agents[0];
      const attachedDocs = ag
        ? knowledgeDocs
            .filter((d) => ag.knowledgeIds.includes(d.id))
            .map((d) => ({ id: d.id, title: d.title, content: d.content }))
        : [];
      const attachedCustomTools = ag
        ? customTools.filter((ct) => (ag.customToolIds || []).includes(ct.id))
        : [];
      return {
        id: step.id,
        label: step.label || `步骤 ${idx + 1}`,
        agentName: ag?.name || 'Agent',
        model: ag?.model || 'gemini-helium',
        thinkingLevel: ag?.thinkingLevel || 'medium',
        systemInstruction: ag?.systemInstruction || '',
        enabledTools: ag?.enabledTools || [],
        customTools: attachedCustomTools,
        knowledgeDocs: attachedDocs,
        instructionTemplate: step.instructionTemplate,
      };
    });

    // Determine which steps can reuse cached output on retry
    const retryTargetId = retryStepId || preparedSteps[startIdx]?.id || '';
    const invalidIds = new Set<string>();
    if ((startIdx > 0 || retryStepId) && retryTargetId) {
      const queue = [retryTargetId];
      invalidIds.add(retryTargetId);
      while (queue.length > 0) {
        const curr = queue.shift()!;
        for (const outEdge of dagCheck.outgoingByStepId.get(curr) || []) {
          if (!invalidIds.has(outEdge.toStepId)) {
            invalidIds.add(outEdge.toStepId);
            queue.push(outEdge.toStepId);
          }
        }
      }
    }

    const initialOutputsByStepId: Record<string, string> = {};
    const collectedRecords: WorkflowRunStepRecord[] = [];
    const reusingCache = invalidIds.size > 0 && Boolean(existingSteps);

    if (reusingCache && existingSteps) {
      for (const prev of existingSteps) {
        if (prev.status === 'done' && !invalidIds.has(prev.stepId)) {
          initialOutputsByStepId[prev.stepId] = prev.outputText;
          collectedRecords.push({
            stepIndex: prev.stepIndex,
            stepId: prev.stepId,
            label: prev.label,
            agentName: prev.agentName,
            status: 'done',
            outputText: prev.outputText,
            latencyMs: prev.latencyMs,
            traceSteps: prev.traceSteps,
            citations: prev.citations,
          });
        }
      }
    } else {
      setEdgeRuntimeMeta({});
    }

    setStepStates(
      preparedSteps.map((s, idx) => {
        if (reusingCache && existingSteps) {
          const prev = existingSteps.find((p) => p.stepId === s.id);
          if (prev && prev.status === 'done' && !invalidIds.has(s.id)) {
            return prev;
          }
        }
        return {
          stepId: s.id,
          stepIndex: idx,
          label: s.label,
          agentName: s.agentName,
          status: 'pending',
          outputText: '',
          latencyMs: 0,
          traceSteps: [],
          citations: [],
        };
      })
    );

    const startedAt = Date.now();
    let finalOutput = '';
    let streamError = '';

    const matchStep = (item: StepRuntimeState, stepId: string, idx: number) =>
      stepId ? item.stepId === stepId : item.stepIndex === idx;

    try {
      await consumeSsePost(
        '/api/workflow/run',
        {
          input: prompt,
          steps: preparedSteps,
          edges: activeEdges,
          ...(reusingCache ? { initialOutputsByStepId } : {}),
        },
        ({ event, data }) => {
          const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
          const idx = typeof payload.stepIndex === 'number' ? payload.stepIndex : -1;
          const sid = typeof payload.stepId === 'string' ? payload.stepId : '';

          if (event === 'edge.status') {
            const edgeId = typeof payload.edgeId === 'string' ? payload.edgeId : '';
            const status = payload.status === 'skipped' ? 'skipped' : 'matched';
            const aiJudged = payload.aiJudged === true;
            const confidence =
              typeof payload.confidence === 'number' ? payload.confidence : undefined;
            const reason =
              typeof payload.reason === 'string' ? payload.reason : undefined;
            if (edgeId) {
              setEdgeRuntimeMeta((prev) => ({
                ...prev,
                [edgeId]: { status, aiJudged, confidence, reason },
              }));
            }
          } else if (event === 'step.start' && (sid || idx >= 0)) {
            const parallelCount =
              typeof payload.parallelCount === 'number' ? payload.parallelCount : 1;
            setStepStates((prev) =>
              prev.map((item) =>
                matchStep(item, sid, idx)
                  ? { ...item, status: 'running', parallelCount }
                  : item
              )
            );
          } else if (event === 'step.delta' && (sid || idx >= 0)) {
            const text = typeof payload.text === 'string' ? payload.text : '';
            setStepStates((prev) =>
              prev.map((item) =>
                matchStep(item, sid, idx)
                  ? { ...item, status: 'running', outputText: item.outputText + text }
                  : item
              )
            );
          } else if (event === 'step.trace' && (sid || idx >= 0)) {
            const step = payload.step as TraceStep | undefined;
            if (step) {
              setStepStates((prev) =>
                prev.map((item) =>
                  matchStep(item, sid, idx)
                    ? { ...item, traceSteps: [...item.traceSteps, step].slice(0, 40) }
                    : item
                )
              );
            }
          } else if (event === 'step.citation' && (sid || idx >= 0)) {
            const citation = payload.citation as CitationItem | undefined;
            if (citation) {
              setStepStates((prev) =>
                prev.map((item) =>
                  matchStep(item, sid, idx) &&
                  !item.citations.some((c) => c.url === citation.url)
                    ? { ...item, citations: [...item.citations, citation].slice(0, 20) }
                    : item
                )
              );
            }
          } else if (event === 'step.skipped' && (sid || idx >= 0)) {
            const reason =
              typeof payload.reason === 'string' ? payload.reason : '分支条件未命中，已跳过';
            const nextRec: WorkflowRunStepRecord = {
              stepIndex: idx >= 0 ? idx : 0,
              ...(sid ? { stepId: sid } : {}),
              label:
                typeof payload.label === 'string'
                  ? payload.label
                  : preparedSteps[idx]?.label || `步骤 ${idx + 1}`,
              agentName:
                typeof payload.agentName === 'string'
                  ? payload.agentName
                  : preparedSteps[idx]?.agentName || 'Agent',
              status: 'skipped',
              outputText: reason,
              latencyMs: 0,
              traceSteps: [],
              citations: [],
            };
            const existingPos = collectedRecords.findIndex((r) =>
              sid ? r.stepId === sid : r.stepIndex === idx
            );
            if (existingPos >= 0) collectedRecords[existingPos] = nextRec;
            else collectedRecords.push(nextRec);

            setStepStates((prev) =>
              prev.map((item) =>
                matchStep(item, sid, idx)
                  ? { ...item, status: 'skipped', outputText: reason, latencyMs: 0 }
                  : item
              )
            );
          } else if (event === 'step.error' && (sid || idx >= 0)) {
            setStepStates((prev) =>
              prev.map((item) =>
                matchStep(item, sid, idx) ? { ...item, status: 'error' } : item
              )
            );
          } else if (event === 'step.complete' && (sid || idx >= 0)) {
            const outputText = typeof payload.outputText === 'string' ? payload.outputText : '';
            const latencyMs = typeof payload.latencyMs === 'number' ? payload.latencyMs : 0;
            const traceSteps = Array.isArray(payload.traceSteps)
              ? (payload.traceSteps as TraceStep[])
              : [];
            const citations = Array.isArray(payload.citations)
              ? (payload.citations as CitationItem[])
              : [];
            const nextRec: WorkflowRunStepRecord = {
              stepIndex: idx >= 0 ? idx : 0,
              ...(sid ? { stepId: sid } : {}),
              label:
                typeof payload.label === 'string'
                  ? payload.label
                  : preparedSteps[idx]?.label || `步骤 ${idx + 1}`,
              agentName:
                typeof payload.agentName === 'string'
                  ? payload.agentName
                  : preparedSteps[idx]?.agentName || 'Agent',
              status: 'done',
              outputText,
              latencyMs,
              traceSteps,
              citations,
            };
            const existingPos = collectedRecords.findIndex((r) =>
              sid ? r.stepId === sid : r.stepIndex === idx
            );
            if (existingPos >= 0) collectedRecords[existingPos] = nextRec;
            else collectedRecords.push(nextRec);

            setStepStates((prev) =>
              prev.map((item) =>
                matchStep(item, sid, idx)
                  ? {
                      ...item,
                      status: 'done',
                      outputText: outputText || item.outputText,
                      latencyMs,
                      traceSteps: traceSteps.length > 0 ? traceSteps : item.traceSteps,
                      citations: citations.length > 0 ? citations : item.citations,
                    }
                  : item
              )
            );
          } else if (event === 'workflow.complete') {
            finalOutput = typeof payload.finalOutput === 'string' ? payload.finalOutput : '';
            const latency =
              typeof payload.totalLatencyMs === 'number'
                ? payload.totalLatencyMs
                : Date.now() - startedAt;
            setTotalLatencyMs(latency);
            const orderedRecords = [...collectedRecords].sort(
              (a, b) => a.stepIndex - b.stepIndex
            );
            void onRecordWorkflowRun({
              workflow: selectedWorkflow,
              prompt,
              finalOutput,
              status: 'success',
              errorMessage: '',
              toolsUsed: Array.isArray(payload.toolsUsed)
                ? (payload.toolsUsed as string[])
                : [],
              toolCallCount:
                typeof payload.totalToolCalls === 'number' ? payload.totalToolCalls : 0,
              citationCount:
                typeof payload.totalCitations === 'number' ? payload.totalCitations : 0,
              latencyMs: latency,
            });
            void onSaveWorkflowRun({
              workflowId: selectedWorkflow.id,
              workflowName: selectedWorkflow.name,
              inputPrompt: prompt,
              status: 'success',
              totalLatencyMs: latency,
              stepCount: orderedRecords.length,
              finalOutputPreview: finalOutput.slice(0, 1000),
              errorMessage: '',
              steps: orderedRecords,
            }).then((saved) => {
              if (saved && typeof saved === 'object' && 'id' in saved) {
                setSelectedRunId(saved.id);
              }
            });
          } else if (event === 'workflow.error') {
            streamError = typeof payload.message === 'string' ? payload.message : '工作流执行失败';
            setRunError(streamError);
            const errStepId = typeof payload.stepId === 'string' ? payload.stepId : '';
            setStepStates((prev) =>
              prev.map((item) =>
                item.status === 'running' || (errStepId && item.stepId === errStepId)
                  ? { ...item, status: 'error' }
                  : item
              )
            );
          }
        },
        controller.signal
      );

      if (streamError) {
        const latency = Date.now() - startedAt;
        void onRecordWorkflowRun({
          workflow: selectedWorkflow,
          prompt,
          finalOutput: '',
          status: 'error',
          errorMessage: streamError,
          toolsUsed: [],
          toolCallCount: 0,
          citationCount: 0,
          latencyMs: latency,
        });
        void onSaveWorkflowRun({
          workflowId: selectedWorkflow.id,
          workflowName: selectedWorkflow.name,
          inputPrompt: prompt,
          status: 'error',
          totalLatencyMs: latency,
          stepCount: collectedRecords.length,
          finalOutputPreview: '',
          errorMessage: streamError,
          steps: collectedRecords,
        });
      }
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      const msg = isAbort
        ? '已手动停止运行，可从中断步骤继续重试。'
        : err instanceof Error
          ? err.message
          : '工作流执行失败';
      const latency = Date.now() - startedAt;
      setRunError(msg);
      setStepStates((prev) =>
        prev.map((item) =>
          item.status === 'running' ? { ...item, status: 'error' } : item
        )
      );
      void onRecordWorkflowRun({
        workflow: selectedWorkflow,
        prompt,
        finalOutput: '',
        status: 'error',
        errorMessage: isAbort ? '已手动停止运行' : msg,
        toolsUsed: [],
        toolCallCount: 0,
        citationCount: 0,
        latencyMs: latency,
      });
      void onSaveWorkflowRun({
        workflowId: selectedWorkflow.id,
        workflowName: selectedWorkflow.name,
        inputPrompt: prompt,
        status: 'error',
        totalLatencyMs: latency,
        stepCount: collectedRecords.length,
        finalOutputPreview: '',
        errorMessage: isAbort ? '已手动停止运行' : msg,
        steps: collectedRecords,
      });
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const handleRunWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeWorkflowFromStep(0);
  };

  if (agents.length === 0) {
    return (
      <div className="p-8 max-w-2xl mx-auto">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            请先创建至少一个 Agent
          </h3>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            多 Agent 协作工作流需要将多个智能体按顺序串联执行，先前往「我的 Agent」创建或导入模板。
          </p>
          <button
            type="button"
            onClick={onGoToAgents}
            className="mt-5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800"
          >
            前往我的 Agent
          </button>
        </div>
      </div>
    );
  }

  const activeReplayStep = activeReplayRun?.steps[replayIndex] || activeReplayRun?.steps[0] || null;
  const maxStepLatency = activeReplayRun
    ? Math.max(1, ...activeReplayRun.steps.map((s) => s.latencyMs || 0))
    : 1;

  return (
    <div className="h-[calc(100vh-4rem)] flex flex-col lg:flex-row overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* Left Workflow List */}
      <aside className="w-full lg:w-72 xl:w-80 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col shrink-0">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              共 {workflows.length} 条工作流
            </span>
            <button
              type="button"
              onClick={openCreateEditor}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新建工作流</span>
            </button>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleJsonFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3 h-3" />
              <span>导入 JSON</span>
            </button>
            <button
              type="button"
              disabled={workflows.length === 0}
              onClick={onExportWorkflows}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 transition-colors whitespace-nowrap"
            >
              <FileJson className="w-3 h-3" />
              <span>导出 JSON</span>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 max-h-48 lg:max-h-none">
          {loading ? (
            <div className="p-4 space-y-2.5">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className="h-14 bg-slate-100 dark:bg-slate-800 rounded-lg animate-pulse"
                />
              ))}
            </div>
          ) : workflows.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              暂无协作工作流。点击「新建工作流」，把研究、审查、规划等不同角色串联成流水线。
            </div>
          ) : (
            workflows.map((wf) => {
              const active = selectedWorkflow?.id === wf.id;
              const runCount = workflowRuns.filter((r) => r.workflowId === wf.id).length;
              const wfEdges = deriveWorkflowEdges(wf.steps, wf.edges);
              const wfSummary = getTopologySummary(wf.steps, wfEdges);
              return (
                <button
                  key={wf.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(wf.id);
                    setStepStates([]);
                    setEdgeRuntimeMeta({});
                    setRunError('');
                    setTotalLatencyMs(null);
                    setSelectedRunId(null);
                    setReplayIndex(0);
                    setIsPlaying(false);
                  }}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    active
                      ? 'bg-blue-50/70 dark:bg-blue-950/50'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {wf.pinned && (
                      <Pin className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    )}
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {wf.name}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                    {wf.steps.length} 节点 · {wfSummary.maxParallel > 1 ? `并行×${wfSummary.maxParallel}` : wfEdges.some((e) => e.conditionType === 'ai_condition') ? 'AI 路由' : wfSummary.conditionalCount > 0 ? '条件分支' : '串行'}
                    {runCount > 0 ? ` · ${runCount} 条历史` : ''}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6 lg:p-8">
        {!selectedWorkflow ? (
          <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center max-w-lg mx-auto">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              编排你的第一条多 Agent 工作流
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              将不同专长的 Agent 串联起来：例如先让「行业研究分析师」检索事实，再把结果自动交给「产品需求规划师」产出执行清单，并自动归档执行历史用于逐步耗时回放。
            </p>
            <button
              type="button"
              onClick={openCreateEditor}
              className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800"
            >
              <Plus className="w-4 h-4" />
              <span>创建协作工作流</span>
            </button>
          </div>
        ) : (
          <div className={`${mode === 'canvas' ? 'max-w-7xl' : 'max-w-5xl'} mx-auto space-y-5`}>
            {/* Header */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {selectedWorkflow.name}
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {selectedWorkflow.description ||
                      '按顺序执行以下 Agent 步骤，并通过 {{input}} 与 {{prev}} 传递上下文。'}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {confirmDeleteId === selectedWorkflow.id ? (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          const id = selectedWorkflow.id;
                          setConfirmDeleteId(null);
                          await onDeleteWorkflow(id);
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 rounded-md hover:bg-red-100 dark:hover:bg-red-900/60 whitespace-nowrap"
                      >
                        确认删除
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void onTogglePinWorkflow(selectedWorkflow)}
                        title={selectedWorkflow.pinned ? '取消置顶' : '置顶工作流'}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${
                          selectedWorkflow.pinned
                            ? 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                            : 'text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {selectedWorkflow.pinned ? (
                          <>
                            <PinOff className="w-3.5 h-3.5" />
                            <span>取消置顶</span>
                          </>
                        ) : (
                          <>
                            <Pin className="w-3.5 h-3.5" />
                            <span>置顶</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDuplicateWorkflow(selectedWorkflow)}
                        title="克隆工作流"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>克隆</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setBatchOpen(true)}
                        title="批量提交多条任务并导出汇总表"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50 whitespace-nowrap"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>批量执行</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditEditor(selectedWorkflow)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>编辑流程</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(selectedWorkflow.id)}
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md"
                        aria-label="删除工作流"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('canvas');
                      setIsPlaying(false);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      mode === 'canvas'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <GitBranch className="w-3.5 h-3.5" />
                    <span>画布拓扑</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('run');
                      setIsPlaying(false);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      mode === 'run'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    运行与列表
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('history')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      mode === 'history'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>历史与回放</span>
                    <span className="font-mono text-[11px] tabular-nums opacity-75">
                      ({filteredRuns.length})
                    </span>
                  </button>
                </div>

                {/* Topology Summary Strip */}
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-slate-200">
                    <GitBranch className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                    <span>{activeTopologySummary.modeLabel}</span>
                  </span>
                  <span className="text-slate-300 dark:text-slate-600">·</span>
                  <span className="font-mono text-[11px] tabular-nums">
                    {draftSteps.length} 节点 / {draftEdges.length} 连线
                  </span>
                  {activeTopologySummary.conditionalCount > 0 && (
                    <>
                      <span className="text-slate-300 dark:text-slate-600">·</span>
                      {draftEdges.some((e) => e.conditionType === 'ai_condition') ? (
                        <span className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-400 font-medium tabular-nums">
                          <Sparkles className="w-3 h-3" />
                          <span>
                            {draftEdges.filter((e) => e.conditionType === 'ai_condition').length} 条 AI 语义路由
                          </span>
                        </span>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-400 font-medium tabular-nums">
                          {activeTopologySummary.conditionalCount} 条条件分支
                        </span>
                      )}
                    </>
                  )}
                  {graphDirty && (
                    <span className="text-[11px] font-medium text-blue-700 dark:text-blue-400">
                      · 拓扑未保存
                    </span>
                  )}
                </div>
              </div>
            </div>

            {mode === 'history' ? (
              <div className="space-y-5">
                {/* Filter + History List */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        执行历史记录
                      </h3>
                      {filteredRuns.length >= 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            const runA =
                              filteredRuns.find((r) => r.id === diffRunAId) || filteredRuns[1];
                            const runB =
                              filteredRuns.find((r) => r.id === diffRunBId) || filteredRuns[0];
                            setDiffRunAId(runA.id);
                            setDiffRunBId(runB.id);
                            setDiffModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800/70 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors"
                        >
                          <GitCompare className="w-3.5 h-3.5" />
                          <span>
                            {diffRunAId && diffRunBId ? '对比已选 A/B' : '对比最近两次'}
                          </span>
                        </button>
                      )}
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showAllWorkflowRuns}
                        onChange={(e) => setShowAllWorkflowRuns(e.target.checked)}
                        className="w-3.5 h-3.5 accent-blue-700"
                      />
                      <span>显示全部工作流</span>
                    </label>
                  </div>

                  {filteredRuns.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      暂无已保存的工作流执行历史。切换到「运行与编排」执行一次后，系统将自动保存各步骤输出与耗时以便回放。
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-medium text-slate-500 dark:text-slate-400">
                            <th className="text-left px-4 py-2.5 whitespace-nowrap">状态</th>
                            <th className="text-left px-4 py-2.5 whitespace-nowrap">执行时间</th>
                            <th className="text-left px-4 py-2.5 whitespace-nowrap">工作流</th>
                            <th className="text-left px-4 py-2.5">初始任务</th>
                            <th className="text-right px-4 py-2.5 whitespace-nowrap">步骤</th>
                            <th className="text-right px-4 py-2.5 whitespace-nowrap">总耗时</th>
                            <th className="text-right px-4 py-2.5 whitespace-nowrap">操作</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredRuns.map((run) => {
                            const selected = activeReplayRun?.id === run.id;
                            return (
                              <tr
                                key={run.id}
                                onClick={() => selectReplayRun(run)}
                                className={`cursor-pointer transition-colors ${
                                  selected
                                    ? 'bg-blue-50/50 dark:bg-blue-950/40'
                                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                }`}
                              >
                                <td className="px-4 py-2.5 whitespace-nowrap">
                                  {run.status === 'success' ? (
                                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>成功</span>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-400">
                                      <XCircle className="w-3.5 h-3.5" />
                                      <span>失败</span>
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                                  {formatTime(run.createdAt)}
                                </td>
                                <td className="px-4 py-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {run.workflowName}
                                </td>
                                <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 max-w-xs truncate">
                                  {run.inputPrompt}
                                </td>
                                <td className="px-4 py-2.5 text-right text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                                  {run.stepCount}
                                </td>
                                <td className="px-4 py-2.5 text-right text-xs font-mono text-slate-700 dark:text-slate-200 tabular-nums whitespace-nowrap">
                                  {run.totalLatencyMs} ms
                                </td>
                                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setDiffRunAId((prev) => (prev === run.id ? null : run.id));
                                      }}
                                      title="设为 Diff 基准 A"
                                      className={`px-1.5 py-0.5 text-[10px] font-mono rounded border transition-colors ${
                                        diffRunAId === run.id
                                          ? 'bg-amber-100 dark:bg-amber-900/50 border-amber-400 text-amber-800 dark:text-amber-300 font-semibold'
                                          : 'border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                                      }`}
                                    >
                                      A
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setDiffRunBId((prev) => (prev === run.id ? null : run.id));
                                      }}
                                      title="设为 Diff 对比 B"
                                      className={`px-1.5 py-0.5 text-[10px] font-mono rounded border transition-colors ${
                                        diffRunBId === run.id
                                          ? 'bg-blue-100 dark:bg-blue-900/50 border-blue-400 text-blue-800 dark:text-blue-300 font-semibold'
                                          : 'border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                                      }`}
                                    >
                                      B
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void onDeleteWorkflowRun(run.id);
                                      }}
                                      aria-label="删除历史记录"
                                      className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Step-by-Step Replay Player */}
                {activeReplayRun && (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          逐步耗时回放 · {activeReplayRun.workflowName}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {formatTime(activeReplayRun.createdAt)} · 总耗时{' '}
                          {activeReplayRun.totalLatencyMs} ms · 共 {activeReplayRun.steps.length} 步
                        </p>
                      </div>

                      {activeReplayRun.steps.length > 0 && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={replayIndex <= 0}
                            onClick={() => {
                              setIsPlaying(false);
                              setReplayIndex((i) => Math.max(0, i - 1));
                            }}
                            aria-label="上一步"
                            className="p-1.5 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (isPlaying) {
                                setIsPlaying(false);
                              } else {
                                if (replayIndex >= activeReplayRun.steps.length - 1) {
                                  setReplayIndex(0);
                                }
                                setIsPlaying(true);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
                          >
                            {isPlaying ? (
                              <>
                                <Pause className="w-3.5 h-3.5" />
                                <span>暂停</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-3.5 h-3.5" />
                                <span>{replayIndex >= activeReplayRun.steps.length - 1 ? '重放' : '自动回放'}</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={replayIndex >= activeReplayRun.steps.length - 1}
                            onClick={() => {
                              setIsPlaying(false);
                              setReplayIndex((i) =>
                                Math.min(activeReplayRun.steps.length - 1, i + 1)
                              );
                            }}
                            aria-label="下一步"
                            className="p-1.5 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsPlaying(false);
                              setReplayIndex(0);
                            }}
                            aria-label="回到第一步"
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="p-5 space-y-5">
                      <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg text-xs">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          初始任务：
                        </span>
                        <span className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
                          {activeReplayRun.inputPrompt}
                        </span>
                      </div>

                      {activeReplayRun.errorMessage && (
                        <div className="p-3.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg">
                          错误详情：{activeReplayRun.errorMessage}
                        </div>
                      )}

                      {/* Latency Distribution Bars */}
                      {activeReplayRun.steps.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            各步骤耗时分布（点击任意步骤查看当时输出）
                          </div>
                          <div className="space-y-2">
                            {activeReplayRun.steps.map((st, idx) => {
                              const active = idx === replayIndex;
                              const widthPct = Math.max(
                                4,
                                Math.round(((st.latencyMs || 0) / maxStepLatency) * 100)
                              );
                              const sharePct =
                                activeReplayRun.totalLatencyMs > 0
                                  ? Math.round(
                                      ((st.latencyMs || 0) / activeReplayRun.totalLatencyMs) * 100
                                    )
                                  : 0;
                              return (
                                <button
                                  key={`${st.stepIndex}-${idx}`}
                                  type="button"
                                  onClick={() => {
                                    setIsPlaying(false);
                                    setReplayIndex(idx);
                                  }}
                                  className={`w-full text-left p-3 rounded-lg border transition-colors ${
                                    active
                                      ? 'border-blue-400 dark:border-blue-600 bg-blue-50/40 dark:bg-blue-950/35'
                                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-3 text-xs mb-1.5">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="font-mono font-semibold text-blue-700 dark:text-blue-400 tabular-nums shrink-0">
                                        {String(idx + 1).padStart(2, '0')}
                                      </span>
                                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                        {st.label}
                                      </span>
                                      <span className="text-slate-400 truncate">
                                        · {st.agentName}
                                      </span>
                                      {st.status === 'skipped' && (
                                        <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0">
                                          <SkipForward className="w-2.5 h-2.5" />
                                          <span>已跳过</span>
                                        </span>
                                      )}
                                    </div>
                                    <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                                      {st.status === 'skipped' ? '—' : `${st.latencyMs} ms (${sharePct}%)`}
                                    </span>
                                  </div>
                                  <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                                    <div
                                      className={`h-full rounded-full transition-all ${
                                        st.status === 'skipped'
                                          ? 'bg-slate-200 dark:bg-slate-700'
                                          : active
                                            ? 'bg-blue-700 dark:bg-blue-500'
                                            : 'bg-slate-400 dark:bg-slate-600'
                                      }`}
                                      style={{ width: `${st.status === 'skipped' ? 0 : widthPct}%` }}
                                    />
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Active Step Output Detail */}
                      {activeReplayStep && (
                        <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                          <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              步骤 {String(replayIndex + 1).padStart(2, '0')} 输出：{activeReplayStep.label}（{activeReplayStep.agentName}）
                            </span>
                            <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                              {activeReplayStep.latencyMs} ms
                            </span>
                          </div>
                          <div className="p-4 space-y-4">
                            <div className="agent-markdown break-words">
                              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                {activeReplayStep.outputText || '（无输出内容）'}
                              </ReactMarkdown>
                            </div>
                            {activeReplayStep.traceSteps.length > 0 && (
                              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                                <span className="font-medium text-slate-700 dark:text-slate-300 mr-2">
                                  执行轨迹：
                                </span>
                                {activeReplayStep.traceSteps.map((t, i) => (
                                  <span key={i} className="font-mono mr-3">
                                    {t.title}
                                  </span>
                                ))}
                              </div>
                            )}
                            {activeReplayStep.citations.length > 0 && (
                              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
                                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                                  引用来源
                                </p>
                                {activeReplayStep.citations.map((cit, i) => (
                                  <a
                                    key={`${cit.url}-${i}`}
                                    href={cit.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex items-center gap-1.5 text-xs text-blue-700 dark:text-blue-400 hover:underline break-all"
                                  >
                                    <ExternalLink className="w-3 h-3 shrink-0" />
                                    <span>{cit.title || cit.url}</span>
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Runner Form */}
                <form
                  onSubmit={handleRunWorkflow}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
                >
                  <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                    输入初始任务
                  </label>
                  <textarea
                    rows={3}
                    value={taskInput}
                    onChange={(e) => setTaskInput(e.target.value)}
                    placeholder="例如：帮我调研企业级 AI Agent 知识库落地的常见痛点，并输出一份 4 周 MVP 实施方案与风险清单。"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-800 focus:bg-white dark:focus:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
                  />
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {totalLatencyMs !== null
                        ? `工作流已完成 · 总耗时 ${totalLatencyMs} ms · 已自动归档至「历史与回放」`
                        : '点击运行后将实时流式输出每个步骤，并自动保存执行历史与耗时'}
                    </span>
                    {running ? (
                      <button
                        type="button"
                        onClick={handleStopWorkflow}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-lg hover:bg-red-100 dark:hover:bg-red-900/60 transition-colors whitespace-nowrap shrink-0"
                      >
                        <Square className="w-3.5 h-3.5 fill-current" />
                        <span>停止运行</span>
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={!taskInput.trim()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        <Play className="w-4 h-4" />
                        <span>运行工作流</span>
                      </button>
                    )}
                  </div>
                </form>

                {runError && (
                  <div className="p-4 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-xl">
                    {runError}
                  </div>
                )}

                {/* Visual DAG Node Canvas */}
                {mode === 'canvas' && (
                  <WorkflowCanvas
                    key={selectedWorkflow.id}
                    workflowName={selectedWorkflow.name}
                    agents={agents}
                    steps={draftSteps}
                    edges={draftEdges}
                    stepStates={stepStates}
                    edgeRuntimeMeta={edgeRuntimeMeta}
                    running={running}
                    dirty={graphDirty}
                    saving={savingGraph}
                    onChangeGraph={(nextSteps, nextEdges) => {
                      setDraftSteps(nextSteps);
                      setDraftEdges(nextEdges);
                      setGraphDirty(true);
                    }}
                    onSaveGraph={handleSaveGraph}
                    onRetryStep={(stepId, stepIndex) => {
                      void executeWorkflowFromStep(stepIndex, stepStates, stepId);
                    }}
                  />
                )}

                {/* Live Multi-Step Output Timeline */}
                {stepStates.length > 0 && (
                  <div className="space-y-4">
                    {stepStates.map((st) => (
                      <div
                        key={st.stepId || st.stepIndex}
                        className={`bg-white dark:bg-slate-900 border rounded-xl overflow-hidden transition-colors ${
                          st.status === 'running'
                            ? 'border-blue-300 dark:border-blue-700'
                            : st.status === 'error'
                              ? 'border-red-200 dark:border-red-900'
                              : st.status === 'skipped'
                                ? 'border-slate-200 dark:border-slate-800 border-dashed opacity-75'
                                : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex items-center justify-between gap-4">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-xs font-mono font-semibold text-blue-700 dark:text-blue-400 tabular-nums shrink-0">
                              {String(st.stepIndex + 1).padStart(2, '0')}.
                            </span>
                            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {st.label}
                            </span>
                            <span className="text-xs text-slate-400">·</span>
                            <span className="text-xs text-slate-600 dark:text-slate-400 truncate">
                              {st.agentName}
                            </span>
                            {st.parallelCount && st.parallelCount > 1 && (
                              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 shrink-0 tabular-nums">
                                并行×{st.parallelCount}
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-medium shrink-0 tabular-nums flex items-center gap-2">
                            {st.status === 'pending' && (
                              <span className="text-slate-400">等待中</span>
                            )}
                            {st.status === 'running' && (
                              <span className="text-blue-700 dark:text-blue-400">
                                流式执行中...
                              </span>
                            )}
                            {st.status === 'skipped' && (
                              <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                                <SkipForward className="w-3.5 h-3.5" />
                                <span>已跳过 · 分支未命中</span>
                              </span>
                            )}
                            {st.status === 'error' && (
                              <div className="flex items-center gap-2">
                                <span className="text-red-700 dark:text-red-400">
                                  已中断 / 失败
                                </span>
                                {!running && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void executeWorkflowFromStep(
                                        st.stepIndex,
                                        stepStates,
                                        st.stepId
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors whitespace-nowrap"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>从该节点重试</span>
                                  </button>
                                )}
                              </div>
                            )}
                            {st.status === 'done' && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>完成 · {st.latencyMs} ms</span>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="p-5 space-y-4">
                          {st.traceSteps.length > 0 && (
                            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1 pb-3 border-b border-slate-100 dark:border-slate-800">
                              <span className="font-medium text-slate-600 dark:text-slate-300">
                                实时轨迹：
                              </span>
                              {st.traceSteps.slice(-6).map((t, i) => (
                                <span
                                  key={`${i}-${t.title}`}
                                  className="font-mono text-slate-500 dark:text-slate-400"
                                >
                                  {t.title}
                                </span>
                              ))}
                            </div>
                          )}

                          {st.outputText ? (
                            <div className="agent-markdown break-words">
                              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                {st.outputText}
                              </ReactMarkdown>
                            </div>
                          ) : st.status === 'running' ? (
                            <div className="space-y-2">
                              <div className="h-3.5 bg-slate-100 dark:bg-slate-800 rounded w-3/4 animate-pulse" />
                              <div className="h-3.5 bg-slate-100 dark:bg-slate-800 rounded w-1/2 animate-pulse" />
                            </div>
                          ) : (
                            <p className="text-xs text-slate-400 dark:text-slate-500">
                              等待上一阶段完成后启动...
                            </p>
                          )}

                          {st.citations.length > 0 && (
                            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
                              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                                引用来源
                              </p>
                              {st.citations.map((cit, i) => (
                                <a
                                  key={`${cit.url}-${i}`}
                                  href={cit.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="flex items-center gap-1.5 text-xs text-blue-700 dark:text-blue-400 hover:underline break-all"
                                >
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                  <span>{cit.title || cit.url}</span>
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Editor Slide-over Drawer */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/30 dark:bg-black/60 backdrop-blur-[1px]"
            onClick={() => setEditorOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-full max-w-2xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col z-10 shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {editingWorkflow ? '编辑协作工作流' : '新建协作工作流'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  在步骤指令中使用 {'{{input}}'} 引用初始任务，使用 {'{{prev}}'} 引用上一步输出。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="关闭"
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveWorkflow}
              className="flex-1 overflow-y-auto px-6 py-6 space-y-5"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  工作流名称 <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  maxLength={LIMITS.WORKFLOW_NAME}
                  value={wfName}
                  onChange={(e) => setWfName(e.target.value)}
                  placeholder="例如：竞品调研与 PRD 产出流水线"
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  简介
                </label>
                <input
                  type="text"
                  maxLength={LIMITS.WORKFLOW_DESC}
                  value={wfDesc}
                  onChange={(e) => setWfDesc(e.target.value)}
                  placeholder="描述这条流水线的输入与最终交付物"
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    执行步骤 ({wfSteps.length} / 8)
                  </h3>
                  <button
                    type="button"
                    disabled={wfSteps.length >= 8}
                    onClick={() =>
                      setWfSteps((prev) => [
                        ...prev,
                        {
                          id: makeStepId(),
                          agentId: agents[0]?.id || '',
                          label: `步骤 ${prev.length + 1}`,
                          instructionTemplate:
                            '原始任务：\n{{input}}\n\n上一阶段输出：\n{{prev}}\n\n请继续推进。',
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>添加步骤</span>
                  </button>
                </div>

                <div className="space-y-4">
                  {wfSteps.map((step, idx) => (
                    <div
                      key={step.id}
                      className="border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-3 bg-slate-50/50 dark:bg-slate-800/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono font-semibold text-blue-700 dark:text-blue-400 tabular-nums">
                          步骤 {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() =>
                              setWfSteps((prev) => {
                                const next = [...prev];
                                [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                return next;
                              })
                            }
                            aria-label="上移步骤"
                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === wfSteps.length - 1}
                            onClick={() =>
                              setWfSteps((prev) => {
                                const next = [...prev];
                                [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                                return next;
                              })
                            }
                            aria-label="下移步骤"
                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={wfSteps.length <= 1}
                            onClick={() =>
                              setWfSteps((prev) => prev.filter((s) => s.id !== step.id))
                            }
                            aria-label="删除步骤"
                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 disabled:opacity-30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                            步骤名称
                          </label>
                          <input
                            type="text"
                            value={step.label}
                            onChange={(e) =>
                              setWfSteps((prev) =>
                                prev.map((s) =>
                                  s.id === step.id ? { ...s, label: e.target.value } : s
                                )
                              )
                            }
                            className="w-full px-3 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                            执行 Agent
                          </label>
                          <select
                            value={step.agentId}
                            onChange={(e) =>
                              setWfSteps((prev) =>
                                prev.map((s) =>
                                  s.id === step.id ? { ...s, agentId: e.target.value } : s
                                )
                              )
                            }
                            className="w-full px-3 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          >
                            {agents.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                          指令模板（支持 {'{{input}}'} 与 {'{{prev}}'}）
                        </label>
                        <textarea
                          rows={3}
                          value={step.instructionTemplate}
                          onChange={(e) =>
                            setWfSteps((prev) =>
                              prev.map((s) =>
                                s.id === step.id
                                  ? { ...s, instructionTemplate: e.target.value }
                                  : s
                              )
                            )
                          }
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 leading-relaxed resize-y"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {editorError && (
                <p className="text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-lg px-3.5 py-2.5">
                  {editorError}
                </p>
              )}
            </form>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                取消
              </button>
              <button
                type="button"
                disabled={savingWf}
                onClick={handleSaveWorkflow}
                className="px-5 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
              >
                {savingWf ? '保存中...' : '保存工作流'}
              </button>
            </div>
          </aside>
        </div>
      )}

      <WorkflowRunDiffModal
        open={diffModalOpen}
        onClose={() => setDiffModalOpen(false)}
        runA={workflowRuns.find((r) => r.id === diffRunAId) || null}
        runB={workflowRuns.find((r) => r.id === diffRunBId) || null}
        onSwap={() => {
          setDiffRunAId(diffRunBId);
          setDiffRunBId(diffRunAId);
        }}
      />

      <WorkflowBatchModal
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        workflowName={selectedWorkflow?.name || '工作流'}
        preparedSteps={batchPreparedSteps}
        edges={draftEdges}
      />
    </div>
  );
}
