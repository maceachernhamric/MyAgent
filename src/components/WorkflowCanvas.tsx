import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  CircleDot,
  Download,
  FileCode2,
  FileImage,
  FoldVertical,
  GitBranch,
  Grid3x3,
  LayoutGrid,
  LayoutTemplate,
  Loader2,
  Magnet,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  SkipForward,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  UnfoldVertical,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AgentConfig,
  WorkflowEdge,
  WorkflowEdgeConditionType,
  WorkflowStep,
} from '../types/agent';
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  autoLayoutWorkflow,
  formatEdgeConditionLabel,
  getTopologySummary,
  makeEdgeId,
  makeStepId,
  validateDag,
  wouldCreateCycle,
} from '../lib/workflowGraph';
import {
  TEMPLATE_CATEGORY_LABELS,
  WORKFLOW_TOPOLOGY_TEMPLATES,
  type WorkflowTemplateCategory,
  type WorkflowTopologyTemplate,
} from '../lib/workflowTemplates';
import {
  buildWorkflowTopologySvg,
  downloadWorkflowPng,
  downloadWorkflowSvg,
} from '../lib/workflowExport';
import { AgentAvatar } from './AgentAvatar';

export interface CanvasStepRuntime {
  stepId: string;
  stepIndex: number;
  status: 'pending' | 'running' | 'done' | 'error' | 'skipped';
  outputText: string;
  latencyMs: number;
  parallelCount?: number;
}

export interface CanvasEdgeRuntime {
  status: 'matched' | 'skipped';
  aiJudged?: boolean;
  confidence?: number;
  reason?: string;
}

interface WorkflowCanvasProps {
  workflowName?: string;
  agents: AgentConfig[];
  steps: WorkflowStep[];
  edges: WorkflowEdge[];
  stepStates: CanvasStepRuntime[];
  edgeRuntimeMeta: Record<string, CanvasEdgeRuntime>;
  running: boolean;
  dirty: boolean;
  saving: boolean;
  onChangeGraph: (steps: WorkflowStep[], edges: WorkflowEdge[]) => void;
  onSaveGraph: () => Promise<void>;
  onRetryStep: (stepId: string, stepIndex: number) => void;
}

interface DragNodeState {
  stepId: string;
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
  moved: boolean;
}

interface DragWireState {
  fromStepId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hoverTargetId: string | null;
}

interface PanState {
  startClientX: number;
  startClientY: number;
  originPanX: number;
  originPanY: number;
}

function getBezierGeometry(x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1;
  const dist = Math.max(64, Math.min(200, Math.abs(dx) * 0.52));
  const cx1 = dx >= -10 ? x1 + dist : x1 + 96;
  const cx2 = dx >= -10 ? x2 - dist : x2 - 96;
  const path = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`;

  // Point at t = 0.5 for midpoint condition pill
  const t = 0.5;
  const inv = 1 - t;
  const midX =
    inv * inv * inv * x1 +
    3 * inv * inv * t * cx1 +
    3 * inv * t * t * cx2 +
    t * t * t * x2;
  const midY =
    inv * inv * inv * y1 +
    3 * inv * inv * t * y1 +
    3 * inv * t * t * y2 +
    t * t * t * y2;

  return { path, midX, midY };
}

function clampCoord(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function shortModelName(model?: string): string {
  if (model === 'gemini-3.5-flash-lite') return 'Flash Lite';
  return 'Gemini Helium';
}

export function WorkflowCanvas({
  workflowName,
  agents,
  steps,
  edges,
  stepStates,
  edgeRuntimeMeta,
  running,
  dirty,
  saving,
  onChangeGraph,
  onSaveGraph,
  onRetryStep,
}: WorkflowCanvasProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(0.95);
  const [pan, setPan] = useState({ x: 16, y: 16 });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [canvasNotice, setCanvasNotice] = useState<string>('');
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [templateCategory, setTemplateCategory] = useState<'all' | WorkflowTemplateCategory>('all');
  const [templateUndoBanner, setTemplateUndoBanner] = useState(false);
  const [historyPast, setHistoryPast] = useState<
    Array<{ steps: WorkflowStep[]; edges: WorkflowEdge[] }>
  >([]);
  const [historyFuture, setHistoryFuture] = useState<
    Array<{ steps: WorkflowStep[]; edges: WorkflowEdge[] }>
  >([]);
  const dragOriginSnapshotRef = useRef<{ steps: WorkflowStep[]; edges: WorkflowEdge[] } | null>(
    null
  );
  const MAX_HISTORY = 40;
  const cloneSnapshot = (s: WorkflowStep[], e: WorkflowEdge[]) => ({
    steps: s.map((item) => ({ ...item })),
    edges: e.map((item) => ({ ...item })),
  });
  const pushSnapshot = (snap: { steps: WorkflowStep[]; edges: WorkflowEdge[] }) => {
    setHistoryPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), snap]);
    setHistoryFuture([]);
  };
  const commitGraphChange = (nextSteps: WorkflowStep[], nextEdges: WorkflowEdge[]) => {
    pushSnapshot(cloneSnapshot(stepsRef.current, edgesRef.current));
    onChangeGraph(nextSteps, nextEdges);
  };
  const templateMenuRef = useRef<HTMLDivElement | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportDarkBg, setExportDarkBg] = useState(false);
  const [exportingImage, setExportingImage] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const [dragNode, setDragNode] = useState<DragNodeState | null>(null);
  const [dragWire, setDragWire] = useState<DragWireState | null>(null);
  const [panState, setPanState] = useState<PanState | null>(null);
  const [gridMode, setGridMode] = useState<'dots' | 'lines' | 'none'>(() => {
    try {
      const saved = window.localStorage.getItem('lingshu-canvas-grid');
      if (saved === 'dots' || saved === 'lines' || saved === 'none') return saved;
    } catch {
      // ignore storage errors
    }
    return 'dots';
  });
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [alignGuides, setAlignGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });
  const [fullscreen, setFullscreen] = useState(false);
  const [compactNodes, setCompactNodes] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('lingshu-canvas-compact') === '1';
    } catch {
      return false;
    }
  });
  const [minimapOpen, setMinimapOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('lingshu-canvas-minimap') !== '0';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem('lingshu-canvas-minimap', minimapOpen ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [minimapOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem('lingshu-canvas-compact', compactNodes ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [compactNodes]);

  useEffect(() => {
    if (!fullscreen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [fullscreen]);

  useEffect(() => {
    try {
      window.localStorage.setItem('lingshu-canvas-grid', gridMode);
    } catch {
      // ignore storage errors
    }
  }, [gridMode]);

  const stepsRef = useRef(steps);
  const edgesRef = useRef(edges);
  stepsRef.current = steps;
  edgesRef.current = edges;

  // Clear selection if node/edge removed externally
  useEffect(() => {
    if (selectedNodeId && !steps.some((s) => s.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
  }, [steps, selectedNodeId]);

  useEffect(() => {
    if (selectedEdgeId && !edges.some((e) => e.id === selectedEdgeId)) {
      setSelectedEdgeId(null);
    }
  }, [edges, selectedEdgeId]);

  // Auto-dismiss transient canvas error notices (keep longer when template undo available)
  useEffect(() => {
    if (!canvasNotice) return;
    const t = window.setTimeout(
      () => {
        setCanvasNotice('');
        setTemplateUndoBanner(false);
      },
      templateUndoBanner ? 9000 : 3800
    );
    return () => window.clearTimeout(t);
  }, [canvasNotice, templateUndoBanner]);

  // Close template / export popovers on outside click or Escape
  useEffect(() => {
    if (!templateMenuOpen && !exportMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (templateMenuRef.current && !templateMenuRef.current.contains(e.target as Node)) {
        setTemplateMenuOpen(false);
      }
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTemplateMenuOpen(false);
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [templateMenuOpen, exportMenuOpen]);

  // Smooth Ctrl/Cmd + wheel zoom on canvas viewport
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.08 : -0.08;
      setZoom((z) => Math.max(0.5, Math.min(1.5, Number((z + delta).toFixed(2)))));
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  const agentMap = useMemo(() => {
    const map = new Map<string, AgentConfig>();
    for (const a of agents) map.set(a.id, a);
    return map;
  }, [agents]);

  const runtimeByStepId = useMemo(() => {
    const map = new Map<string, CanvasStepRuntime>();
    for (const st of stepStates) map.set(st.stepId, st);
    return map;
  }, [stepStates]);

  const dagInfo = useMemo(() => validateDag(steps, edges), [steps, edges]);
  const topology = useMemo(() => getTopologySummary(steps, edges), [steps, edges]);

  const layerSizeByStepId = useMemo(() => {
    const map = new Map<string, number>();
    if (dagInfo.valid) {
      for (const layer of dagInfo.layers) {
        for (const id of layer) map.set(id, layer.length);
      }
    }
    return map;
  }, [dagInfo]);

  const stepById = useMemo(() => {
    const map = new Map<string, WorkflowStep>();
    for (const s of steps) map.set(s.id, s);
    return map;
  }, [steps]);

  const stepIndexById = useMemo(() => {
    const map = new Map<string, number>();
    steps.forEach((s, idx) => map.set(s.id, idx));
    return map;
  }, [steps]);

  // World dimensions for SVG layer
  const worldSize = useMemo(() => {
    let maxX = 1100;
    let maxY = 560;
    for (const s of steps) {
      const sx = (s.x ?? 48) + NODE_WIDTH + 180;
      const sy = (s.y ?? 48) + NODE_HEIGHT + 180;
      if (sx > maxX) maxX = sx;
      if (sy > maxY) maxY = sy;
    }
    return { width: maxX, height: maxY };
  }, [steps]);

  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  };

  // Global mouse handlers for smooth dragging/panning/wiring
  useEffect(() => {
    if (!dragNode && !dragWire && !panState) return;

    const handleMove = (e: MouseEvent) => {
      if (panState) {
        setPan({
          x: panState.originPanX + (e.clientX - panState.startClientX),
          y: panState.originPanY + (e.clientY - panState.startClientY),
        });
        return;
      }

      if (dragNode) {
        const dx = (e.clientX - dragNode.startClientX) / zoom;
        const dy = (e.clientY - dragNode.startClientY) / zoom;
        let nextX = clampCoord(dragNode.originX + dx, 16, 3600);
        let nextY = clampCoord(dragNode.originY + dy, 16, 3600);
        const moved = dragNode.moved || Math.abs(dx) > 2 || Math.abs(dy) > 2;
        if (moved && !dragNode.moved) {
          setDragNode((prev) => (prev ? { ...prev, moved: true } : null));
        }

        if (snapEnabled) {
          const SNAP_THRESHOLD = 8;
          const peers = stepsRef.current.filter((s) => s.id !== dragNode.stepId);
          const xGuides: number[] = [];
          const yGuides: number[] = [];

          // Find closest X alignment (left, center, right)
          let bestDx = SNAP_THRESHOLD + 1;
          let snappedX = nextX;
          let matchedXLine: number | null = null;
          const candXPoints = [
            { offset: 0, val: nextX },
            { offset: NODE_WIDTH / 2, val: nextX + NODE_WIDTH / 2 },
            { offset: NODE_WIDTH, val: nextX + NODE_WIDTH },
          ];
          for (const peer of peers) {
            const px = peer.x ?? 48;
            const peerXs = [px, px + NODE_WIDTH / 2, px + NODE_WIDTH];
            for (const c of candXPoints) {
              for (const tx of peerXs) {
                const dist = Math.abs(c.val - tx);
                if (dist <= SNAP_THRESHOLD && dist < bestDx) {
                  bestDx = dist;
                  snappedX = Math.round(tx - c.offset);
                  matchedXLine = tx;
                }
              }
            }
          }
          if (matchedXLine !== null) {
            nextX = clampCoord(snappedX, 16, 3600);
            xGuides.push(matchedXLine);
          } else {
            nextX = clampCoord(Math.round(nextX / 8) * 8, 16, 3600);
          }

          // Find closest Y alignment (top, center, bottom)
          let bestDy = SNAP_THRESHOLD + 1;
          let snappedY = nextY;
          let matchedYLine: number | null = null;
          const candYPoints = [
            { offset: 0, val: nextY },
            { offset: NODE_HEIGHT / 2, val: nextY + NODE_HEIGHT / 2 },
            { offset: NODE_HEIGHT, val: nextY + NODE_HEIGHT },
          ];
          for (const peer of peers) {
            const py = peer.y ?? 48;
            const peerYs = [py, py + NODE_HEIGHT / 2, py + NODE_HEIGHT];
            for (const c of candYPoints) {
              for (const ty of peerYs) {
                const dist = Math.abs(c.val - ty);
                if (dist <= SNAP_THRESHOLD && dist < bestDy) {
                  bestDy = dist;
                  snappedY = Math.round(ty - c.offset);
                  matchedYLine = ty;
                }
              }
            }
          }
          if (matchedYLine !== null) {
            nextY = clampCoord(snappedY, 16, 3600);
            yGuides.push(matchedYLine);
          } else {
            nextY = clampCoord(Math.round(nextY / 8) * 8, 16, 3600);
          }

          setAlignGuides({ x: xGuides, y: yGuides });
        } else if (alignGuides.x.length > 0 || alignGuides.y.length > 0) {
          setAlignGuides({ x: [], y: [] });
        }

        onChangeGraph(
          stepsRef.current.map((s) =>
            s.id === dragNode.stepId ? { ...s, x: nextX, y: nextY } : s
          ),
          edgesRef.current
        );
        return;
      }

      if (dragWire) {
        const pt = screenToWorld(e.clientX, e.clientY);
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const portEl = el?.closest('[data-input-port]') as HTMLElement | null;
        const targetId = portEl?.dataset.inputPort || null;
        setDragWire((prev) =>
          prev
            ? {
                ...prev,
                x2: pt.x,
                y2: pt.y,
                hoverTargetId: targetId && targetId !== prev.fromStepId ? targetId : null,
              }
            : null
        );
      }
    };

    const handleUp = (e: MouseEvent) => {
      if (dragWire) {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const portEl = el?.closest('[data-input-port]') as HTMLElement | null;
        const nodeEl = el?.closest('[data-node-id]') as HTMLElement | null;
        const targetId = portEl?.dataset.inputPort || nodeEl?.dataset.nodeId || null;

        if (targetId && targetId !== dragWire.fromStepId) {
          const currentSteps = stepsRef.current;
          const currentEdges = edgesRef.current;
          const exists = currentEdges.some(
            (ed) => ed.fromStepId === dragWire.fromStepId && ed.toStepId === targetId
          );
          if (exists) {
            setCanvasNotice('这两个节点之间已经存在连线。');
          } else if (wouldCreateCycle(currentSteps, currentEdges, dragWire.fromStepId, targetId)) {
            setCanvasNotice('无法创建该连线：会导致循环依赖（闭环）。');
          } else {
            const newEdge: WorkflowEdge = {
              id: makeEdgeId(),
              fromStepId: dragWire.fromStepId,
              toStepId: targetId,
              conditionType: 'always',
              conditionValue: '',
            };
            commitGraphChange(currentSteps, [...currentEdges, newEdge]);
            setSelectedNodeId(null);
            setSelectedEdgeId(newEdge.id);
            setInspectorOpen(true);
          }
        }
        setDragWire(null);
      }

      if (dragNode?.moved && dragOriginSnapshotRef.current) {
        pushSnapshot(dragOriginSnapshotRef.current);
      }
      dragOriginSnapshotRef.current = null;
      setDragNode(null);
      setPanState(null);
      setAlignGuides({ x: [], y: [] });
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  });

  const handleAddNode = () => {
    if (steps.length >= 8) {
      setCanvasNotice('每条工作流最多支持 8 个节点。');
      return;
    }
    const maxRight = steps.reduce((m, s) => Math.max(m, s.x ?? 48), 48);
    const avgY =
      steps.length > 0
        ? Math.round(steps.reduce((sum, s) => sum + (s.y ?? 48), 0) / steps.length)
        : 120;
    const newStep: WorkflowStep = {
      id: makeStepId(),
      agentId: agents[0]?.id || '',
      label: `节点 ${steps.length + 1}`,
      instructionTemplate:
        '原始任务：\n{{input}}\n\n前置节点输出：\n{{prev}}\n\n请基于以上信息完成本阶段工作。',
      x: clampCoord(steps.length === 0 ? 48 : maxRight + NODE_WIDTH + 96, 16, 3400),
      y: clampCoord(avgY, 16, 3400),
    };
    const nextSteps = [...steps, newStep];
    commitGraphChange(nextSteps, edges);
    setSelectedEdgeId(null);
    setSelectedNodeId(newStep.id);
    setInspectorOpen(true);
  };

  const handleAutoLayout = () => {
    const laidOut = autoLayoutWorkflow(steps, edges);
    commitGraphChange(laidOut, edges);
    setPan({ x: 16, y: 16 });
    setZoom(laidOut.length >= 4 ? 0.85 : 0.95);
  };

  const filteredTemplates = useMemo(() => {
    if (templateCategory === 'all') return WORKFLOW_TOPOLOGY_TEMPLATES;
    return WORKFLOW_TOPOLOGY_TEMPLATES.filter((t) => t.category === templateCategory);
  }, [templateCategory]);

  const handleApplyTemplate = (template: WorkflowTopologyTemplate) => {
    if (agents.length === 0) return;
    const built = template.build(agents);
    commitGraphChange(built.steps, built.edges);
    setTemplateUndoBanner(true);
    setSelectedNodeId(built.selectNodeId || null);
    setSelectedEdgeId(built.selectEdgeId || null);
    setInspectorOpen(true);
    setPan({ x: 16, y: 16 });
    setZoom(built.zoom);
    setTemplateMenuOpen(false);
    setCanvasNotice(built.notice);
  };

  const handleUndo = () => {
    if (running || historyPast.length === 0) return;
    const previous = historyPast[historyPast.length - 1];
    const current = cloneSnapshot(stepsRef.current, edgesRef.current);
    setHistoryPast((prev) => prev.slice(0, -1));
    setHistoryFuture((prev) => [...prev.slice(-(MAX_HISTORY - 1)), current]);
    onChangeGraph(previous.steps, previous.edges);
    setTemplateUndoBanner(false);
    setCanvasNotice('已撤销上一步画布编辑');
  };

  const handleRedo = () => {
    if (running || historyFuture.length === 0) return;
    const next = historyFuture[historyFuture.length - 1];
    const current = cloneSnapshot(stepsRef.current, edgesRef.current);
    setHistoryFuture((prev) => prev.slice(0, -1));
    setHistoryPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), current]);
    onChangeGraph(next.steps, next.edges);
    setTemplateUndoBanner(false);
    setCanvasNotice('已重做上一步画布编辑');
  };

  const handleDuplicateNode = (stepId: string) => {
    if (steps.length >= 8) {
      setCanvasNotice('每条工作流最多支持 8 个节点。');
      return;
    }
    const source = stepById.get(stepId);
    if (!source) return;
    const cloned: WorkflowStep = {
      ...source,
      id: makeStepId(),
      label: `${source.label}（副本）`.slice(0, 48),
      x: clampCoord((source.x ?? 48) + 44, 16, 3400),
      y: clampCoord((source.y ?? 48) + 44, 16, 3400),
    };
    commitGraphChange([...steps, cloned], edges);
    setSelectedEdgeId(null);
    setSelectedNodeId(cloned.id);
    setInspectorOpen(true);
    setCanvasNotice('已复制节点（Ctrl+D）');
  };

  // Global keyboard shortcuts: Ctrl/Cmd+Z (undo), Ctrl/Cmd+Shift+Z or Ctrl+Y (redo),
  // Ctrl/Cmd+S (save), Ctrl/Cmd+D (duplicate selected node), Delete/Backspace (delete selected)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      // Always intercept Ctrl/Cmd+S inside canvas so the browser doesn't open Save Page
      if (mod && key === 's') {
        e.preventDefault();
        if (!running && !saving && dirty) {
          void onSaveGraph().then(() => setCanvasNotice('已保存工作流拓扑（Ctrl+S）'));
        } else if (!dirty) {
          setCanvasNotice('当前拓扑已是最新保存状态');
        }
        return;
      }

      if (running || isEditingText) return;

      if (mod && key === 'z' && !e.shiftKey) {
        if (historyPast.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      } else if (mod && ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey))) {
        if (historyFuture.length > 0) {
          e.preventDefault();
          handleRedo();
        }
      } else if (mod && key === 'd') {
        if (selectedNodeId) {
          e.preventDefault();
          handleDuplicateNode(selectedNodeId);
        }
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedEdgeId) {
          e.preventDefault();
          handleDeleteEdge(selectedEdgeId);
          setCanvasNotice('已删除所选连线');
        } else if (selectedNodeId) {
          if (steps.length <= 1) {
            setCanvasNotice('工作流至少需保留 1 个节点');
          } else {
            e.preventDefault();
            handleDeleteNode(selectedNodeId);
            setCanvasNotice('已删除所选节点（可按 Ctrl+Z 撤销）');
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleExportTopology = async (format: 'svg' | 'png') => {
    if (steps.length === 0 || exportingImage) return;
    setExportingImage(true);
    try {
      const baseName = workflowName || 'workflow-topology';
      const { svgString, width, height } = buildWorkflowTopologySvg({
        workflowName: workflowName || '协作工作流拓扑图',
        steps,
        edges,
        agents,
        stepStates,
        edgeRuntimeMeta,
        isDark: exportDarkBg,
      });
      if (format === 'svg') {
        downloadWorkflowSvg(baseName, svgString);
        setCanvasNotice('已导出矢量 SVG 拓扑图，可直接插入文档或 PPT。');
      } else {
        await downloadWorkflowPng(baseName, svgString, width, height, 2);
        setCanvasNotice('已导出 2× 高清 PNG 拓扑图（含图例与节点状态）。');
      }
      setExportMenuOpen(false);
    } catch (err) {
      setCanvasNotice(err instanceof Error ? err.message : '导出拓扑图失败，请稍后重试。');
    } finally {
      setExportingImage(false);
    }
  };

  const handleUpdateNode = (stepId: string, patch: Partial<WorkflowStep>) => {
    commitGraphChange(
      steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)),
      edges
    );
  };

  const handleDeleteNode = (stepId: string) => {
    if (steps.length <= 1) return;
    commitGraphChange(
      steps.filter((s) => s.id !== stepId),
      edges.filter((e) => e.fromStepId !== stepId && e.toStepId !== stepId)
    );
    setSelectedNodeId(null);
  };

  const handleUpdateEdge = (edgeId: string, patch: Partial<WorkflowEdge>) => {
    commitGraphChange(
      steps,
      edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e))
    );
  };

  const handleDeleteEdge = (edgeId: string) => {
    commitGraphChange(
      steps,
      edges.filter((e) => e.id !== edgeId)
    );
    setSelectedEdgeId(null);
  };

  const selectedNode = selectedNodeId ? stepById.get(selectedNodeId) || null : null;
  const selectedEdge = selectedEdgeId
    ? edges.find((e) => e.id === selectedEdgeId) || null
    : null;

  const selectedNodeIncoming = selectedNode
    ? edges.filter((e) => e.toStepId === selectedNode.id)
    : [];
  const selectedNodeOutgoing = selectedNode
    ? edges.filter((e) => e.fromStepId === selectedNode.id)
    : [];

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-40 bg-white dark:bg-slate-900 flex flex-col overflow-hidden'
          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col'
      }
    >
      {/* Toolbar */}
      <div className="relative z-30 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={running || steps.length >= 8}
            onClick={handleAddNode}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>添加节点</span>
          </button>
          <button
            type="button"
            disabled={running}
            onClick={handleAutoLayout}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 whitespace-nowrap"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>自动排版</span>
          </button>
          <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden">
            <button
              type="button"
              disabled={running || historyPast.length === 0}
              onClick={handleUndo}
              title={`撤销 (Ctrl+Z)${historyPast.length > 0 ? ` · 可撤销 ${historyPast.length} 步` : ''}`}
              aria-label="撤销"
              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">撤销</span>
            </button>
            <span className="w-px h-4 bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
            <button
              type="button"
              disabled={running || historyFuture.length === 0}
              onClick={handleRedo}
              title={`重做 (Ctrl+Shift+Z)${historyFuture.length > 0 ? ` · 可重做 ${historyFuture.length} 步` : ''}`}
              aria-label="重做"
              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Redo2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">重做</span>
            </button>
          </div>
          <div ref={templateMenuRef} className="relative">
            <button
              type="button"
              disabled={running || agents.length === 0}
              onClick={() => setTemplateMenuOpen((open) => !open)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap disabled:opacity-45 ${
                templateMenuOpen
                  ? 'text-blue-800 dark:text-blue-300 bg-blue-100/80 dark:bg-blue-950/80 border-blue-300 dark:border-blue-700'
                  : 'text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-900 hover:bg-blue-100 dark:hover:bg-blue-900/60'
              }`}
            >
              <LayoutTemplate className="w-3.5 h-3.5" />
              <span>拓扑模板</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${templateMenuOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {templateMenuOpen && (
              <div className="absolute left-0 top-full mt-2 z-40 w-[340px] sm:w-[540px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      常用多 Agent 拓扑模板
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      点击即可加载到画布草稿，支持随时撤销
                    </p>
                  </div>
                  <div className="flex items-center gap-1 flex-wrap">
                    {(['all', 'serial', 'parallel', 'ai_routing', 'conditional'] as const).map(
                      (cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setTemplateCategory(cat)}
                          className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                            templateCategory === cat
                              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {TEMPLATE_CATEGORY_LABELS[cat]}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[380px] overflow-y-auto">
                  {filteredTemplates.map((tpl) => {
                    const badgeClass =
                      tpl.category === 'ai_routing'
                        ? 'text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/60 border-violet-200 dark:border-violet-800'
                        : tpl.category === 'parallel'
                          ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800'
                          : tpl.category === 'conditional'
                            ? 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800'
                            : 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700';

                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleApplyTemplate(tpl)}
                        className="text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 hover:border-blue-400 dark:hover:border-blue-600 hover:bg-blue-50/30 dark:hover:bg-blue-950/30 transition-colors flex flex-col gap-2"
                      >
                        {/* Mini SVG Topology Preview */}
                        <div className="w-full h-16 rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center overflow-hidden">
                          <svg
                            viewBox="0 0 140 60"
                            className="w-full h-full max-w-[160px]"
                            aria-hidden="true"
                          >
                            {tpl.preview.edges.map((ed, idx) => {
                              const from = tpl.preview.nodes[ed.from];
                              const to = tpl.preview.nodes[ed.to];
                              if (!from || !to) return null;
                              const stroke =
                                ed.style === 'ai'
                                  ? 'stroke-violet-500 dark:stroke-violet-400'
                                  : ed.style === 'cond'
                                    ? 'stroke-amber-500 dark:stroke-amber-400'
                                    : 'stroke-slate-400 dark:stroke-slate-500';
                              return (
                                <line
                                  key={idx}
                                  x1={from.x}
                                  y1={from.y}
                                  x2={to.x}
                                  y2={to.y}
                                  strokeWidth={1.6}
                                  strokeDasharray={ed.style ? '3 2' : undefined}
                                  className={stroke}
                                />
                              );
                            })}
                            {tpl.preview.nodes.map((nd, idx) => {
                              const fill =
                                nd.tone === 'ai'
                                  ? 'fill-violet-500 dark:fill-violet-400'
                                  : nd.tone === 'parallel'
                                    ? 'fill-emerald-500 dark:fill-emerald-400'
                                    : nd.tone === 'cond'
                                      ? 'fill-amber-500 dark:fill-amber-400'
                                      : 'fill-blue-600 dark:fill-blue-400';
                              return (
                                <rect
                                  key={idx}
                                  x={nd.x - 9}
                                  y={nd.y - 5.5}
                                  width={18}
                                  height={11}
                                  rx={3}
                                  className={fill}
                                />
                              );
                            })}
                          </svg>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {tpl.name}
                          </span>
                          <span
                            className={`text-[10px] font-medium px-1.5 py-0.5 rounded border whitespace-nowrap shrink-0 ${badgeClass}`}
                          >
                            {tpl.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                          {tpl.description}
                        </p>
                        <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                          {tpl.nodeCount} 节点 · {tpl.edgeCount} 连线
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="px-4 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[11px] text-slate-500 dark:text-slate-400">
                  模板会自动按序绑定当前账号下的 Agent，需点击右上角「保存拓扑」才会写入云端。
                </div>
              </div>
            )}
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap ${
              topology.hasCycle
                ? 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900'
                : topology.maxParallel > 1
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            {topology.hasCycle ? (
              <AlertTriangle className="w-3 h-3" />
            ) : (
              <GitBranch className="w-3 h-3" />
            )}
            <span>{topology.modeLabel}</span>
            {!topology.hasCycle && (
              <span className="font-mono opacity-75 tabular-nums">
                · {steps.length}点/{edges.length}线
              </span>
            )}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Grid Background Switcher */}
          <div
            className="inline-flex items-center p-0.5 border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800"
            role="group"
            aria-label="画布背景网格切换"
          >
            {(
              [
                { id: 'dots' as const, label: '点阵网格', Icon: CircleDot },
                { id: 'lines' as const, label: '方格网格', Icon: Grid3x3 },
                { id: 'none' as const, label: '纯色背景', Icon: Square },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = gridMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={label}
                  aria-label={label}
                  onClick={() => setGridMode(id)}
                  className={`p-1.5 rounded transition-colors ${
                    active
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setCompactNodes((v) => !v)}
            title={compactNodes ? '展开节点详细简介与运行信息' : '折叠节点简介切换为精简卡片'}
            aria-label={compactNodes ? '切换为详细节点卡片' : '切换为精简节点卡片'}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${
              compactNodes
                ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border-blue-300 dark:border-blue-800'
                : 'text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
          >
            {compactNodes ? (
              <UnfoldVertical className="w-3.5 h-3.5" />
            ) : (
              <FoldVertical className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">{compactNodes ? '详细' : '精简'}</span>
          </button>

          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            title={fullscreen ? '退出全屏沉浸模式 (Esc)' : '进入全屏沉浸编辑模式'}
            aria-label={fullscreen ? '退出全屏编辑' : '全屏沉浸编辑'}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${
              fullscreen
                ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border-blue-300 dark:border-blue-800'
                : 'text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
          >
            {fullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">{fullscreen ? '退出全屏' : '全屏'}</span>
          </button>

          <div ref={exportMenuRef} className="relative">
            <button
              type="button"
              disabled={steps.length === 0 || exportingImage}
              onClick={() => {
                setExportDarkBg(document.documentElement.classList.contains('dark'));
                setExportMenuOpen((v) => !v);
                setTemplateMenuOpen(false);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 whitespace-nowrap"
              title="导出当前拓扑图为高清 PNG 或 SVG 矢量图"
            >
              {exportingImage ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>导出图片</span>
              <ChevronDown
                className={`w-3 h-3 transition-transform ${exportMenuOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {exportMenuOpen && (
              <div className="absolute right-0 top-full mt-2 z-40 w-60 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    导出背景
                  </span>
                  <div className="inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setExportDarkBg(false)}
                      className={`px-2 py-0.5 rounded transition-colors ${
                        !exportDarkBg
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 font-medium shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      浅色
                    </button>
                    <button
                      type="button"
                      onClick={() => setExportDarkBg(true)}
                      className={`px-2 py-0.5 rounded transition-colors ${
                        exportDarkBg
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 font-medium shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      深色
                    </button>
                  </div>
                </div>
                <div className="p-1.5 space-y-0.5">
                  <button
                    type="button"
                    disabled={exportingImage}
                    onClick={() => void handleExportTopology('png')}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <FileImage className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        导出高清 PNG（2×）
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        适合汇报 PPT、飞书与即时分享
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={exportingImage}
                    onClick={() => void handleExportTopology('svg')}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <FileCode2 className="w-4 h-4 text-violet-700 dark:text-violet-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        导出矢量 SVG
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        无限缩放无锯齿，适合文档归档
                      </div>
                    </div>
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={!dirty || saving || topology.hasCycle || running}
            onClick={() => void onSaveGraph()}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              dirty && !topology.hasCycle
                ? 'bg-blue-700 text-white hover:bg-blue-800'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
            } disabled:opacity-55`}
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? '保存中...' : dirty ? '保存拓扑' : '已保存'}</span>
          </button>
        </div>
      </div>

      {/* Main Split: Canvas + Right Inspector */}
      <div
        className={`flex flex-col xl:flex-row ${
          fullscreen ? 'flex-1 min-h-0' : 'min-h-[520px] xl:h-[580px]'
        }`}
      >
        {/* Interactive Dot-Grid Viewport */}
        <div
          ref={viewportRef}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.canvasBg === 'true') {
              setSelectedNodeId(null);
              setSelectedEdgeId(null);
              setPanState({
                startClientX: e.clientX,
                startClientY: e.clientY,
                originPanX: pan.x,
                originPanY: pan.y,
              });
            }
          }}
          className={`relative flex-1 overflow-hidden select-none min-h-[420px] bg-slate-50 dark:bg-slate-950 ${
            gridMode === 'dots'
              ? 'bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#334155_1px,transparent_1px)] [background-size:20px_20px]'
              : gridMode === 'lines'
                ? 'bg-[linear-gradient(to_right,rgba(148,163,184,0.18)_1px,transparent_1px),linear-gradient(to_bottom,rgba(148,163,184,0.18)_1px,transparent_1px)] dark:bg-[linear-gradient(to_right,rgba(71,85,105,0.28)_1px,transparent_1px),linear-gradient(to_bottom,rgba(71,85,105,0.28)_1px,transparent_1px)] [background-size:24px_24px]'
                : ''
          } ${panState ? 'cursor-grabbing' : 'cursor-grab'}`}
        >
          {/* Floating Notice Banner */}
          {(canvasNotice || topology.hasCycle) && (
            <div className="absolute top-3 left-3 right-3 z-30 flex items-center justify-between gap-2 px-3.5 py-2 text-xs rounded-lg border shadow-sm bg-white/95 dark:bg-slate-900/95 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {topology.hasCycle ? dagInfo.cycleError : canvasNotice}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {templateUndoBanner && historyPast.length > 0 && !topology.hasCycle && (
                  <button
                    type="button"
                    onClick={handleUndo}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/70 border border-blue-200 dark:border-blue-800 rounded hover:bg-blue-100 dark:hover:bg-blue-900/60 whitespace-nowrap"
                  >
                    <Undo2 className="w-3 h-3" />
                    <span>撤销加载</span>
                  </button>
                )}
                {canvasNotice && (
                  <button
                    type="button"
                    onClick={() => {
                      setCanvasNotice('');
                      setTemplateUndoBanner(false);
                    }}
                    className="p-0.5 text-amber-700/70 hover:text-amber-900 dark:hover:text-amber-100"
                    aria-label="关闭提示"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Inspector reopen button when collapsed */}
          {!inspectorOpen && (
            <button
              type="button"
              onClick={() => setInspectorOpen(true)}
              className="absolute top-3 right-3 z-20 px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-md shadow-xs hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              展开属性面板
            </button>
          )}

          {/* Transform Layer */}
          <div
            data-canvas-bg="true"
            className="absolute inset-0 origin-top-left"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              width: `${worldSize.width}px`,
              height: `${worldSize.height}px`,
            }}
          >
            {/* SVG Edges */}
            <svg
              width={worldSize.width}
              height={worldSize.height}
              className="absolute inset-0 overflow-visible pointer-events-none"
            >
              <defs>
                <marker
                  id="arrow-default"
                  markerWidth="10"
                  markerHeight="10"
                  refX="8"
                  refY="5"
                  orient="auto"
                >
                  <path d="M 0 1 L 9 5 L 0 9 z" className="fill-slate-400 dark:fill-slate-500" />
                </marker>
                <marker
                  id="arrow-selected"
                  markerWidth="10"
                  markerHeight="10"
                  refX="8"
                  refY="5"
                  orient="auto"
                >
                  <path d="M 0 1 L 9 5 L 0 9 z" className="fill-blue-600 dark:fill-blue-400" />
                </marker>
                <marker
                  id="arrow-matched"
                  markerWidth="10"
                  markerHeight="10"
                  refX="8"
                  refY="5"
                  orient="auto"
                >
                  <path d="M 0 1 L 9 5 L 0 9 z" className="fill-emerald-600 dark:fill-emerald-400" />
                </marker>
                <marker
                  id="arrow-conditional"
                  markerWidth="10"
                  markerHeight="10"
                  refX="8"
                  refY="5"
                  orient="auto"
                >
                  <path d="M 0 1 L 9 5 L 0 9 z" className="fill-amber-500 dark:fill-amber-400" />
                </marker>
                <marker
                  id="arrow-ai"
                  markerWidth="10"
                  markerHeight="10"
                  refX="8"
                  refY="5"
                  orient="auto"
                >
                  <path d="M 0 1 L 9 5 L 0 9 z" className="fill-violet-500 dark:fill-violet-400" />
                </marker>
                <marker
                  id="arrow-skipped"
                  markerWidth="10"
                  markerHeight="10"
                  refX="8"
                  refY="5"
                  orient="auto"
                >
                  <path d="M 0 1 L 9 5 L 0 9 z" className="fill-slate-300 dark:fill-slate-700" />
                </marker>
                <filter
                  id="edge-glow"
                  filterUnits="userSpaceOnUse"
                  x={-60}
                  y={-60}
                  width={worldSize.width + 120}
                  height={worldSize.height + 120}
                >
                  <feGaussianBlur stdDeviation="2.8" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {edges.map((edge) => {
                const from = stepById.get(edge.fromStepId);
                const to = stepById.get(edge.toStepId);
                if (!from || !to) return null;

                const x1 = (from.x ?? 48) + NODE_WIDTH;
                const y1 = (from.y ?? 48) + NODE_HEIGHT / 2;
                const x2 = to.x ?? 48;
                const y2 = (to.y ?? 48) + NODE_HEIGHT / 2;
                const { path } = getBezierGeometry(x1, y1, x2, y2);

                const isSelected = selectedEdgeId === edge.id;
                const runStatus = edgeRuntimeMeta[edge.id]?.status;
                const isAi = edge.conditionType === 'ai_condition';
                const isConditional = edge.conditionType !== 'always';
                const fromRuntime = runtimeByStepId.get(edge.fromStepId);
                const toRuntime = runtimeByStepId.get(edge.toStepId);

                const isActiveFlow =
                  runStatus !== 'skipped' &&
                  ((fromRuntime?.status === 'running') ||
                    (runStatus === 'matched' && (toRuntime?.status === 'running' || running)));
                const isMatchedTrace = !isActiveFlow && runStatus === 'matched';

                let strokeClass = 'stroke-slate-400 dark:stroke-slate-500';
                let markerUrl = 'url(#arrow-default)';
                let strokeDash: string | undefined;
                let strokeWidth = 2;

                if (isSelected) {
                  strokeClass = 'stroke-blue-600 dark:stroke-blue-400';
                  markerUrl = 'url(#arrow-selected)';
                  strokeWidth = 2.75;
                } else if (runStatus === 'matched') {
                  strokeClass = 'stroke-emerald-600 dark:stroke-emerald-400';
                  markerUrl = 'url(#arrow-matched)';
                  strokeWidth = 2.5;
                } else if (runStatus === 'skipped') {
                  strokeClass = 'stroke-slate-300 dark:stroke-slate-700';
                  markerUrl = 'url(#arrow-skipped)';
                  strokeDash = '6 5';
                } else if (isAi) {
                  strokeClass = 'stroke-violet-500 dark:stroke-violet-400';
                  markerUrl = 'url(#arrow-ai)';
                  strokeDash = '7 4';
                } else if (isConditional) {
                  strokeClass = 'stroke-amber-500 dark:stroke-amber-400';
                  markerUrl = 'url(#arrow-conditional)';
                  strokeDash = '7 4';
                }

                // Semantic color for luminous stream & traveling particles
                const flowHex =
                  runStatus === 'matched'
                    ? '#10b981'
                    : isAi
                      ? '#8b5cf6'
                      : isConditional
                        ? '#f59e0b'
                        : '#3b82f6';
                const flowCoreHex =
                  runStatus === 'matched'
                    ? '#d1fae5'
                    : isAi
                      ? '#ede9fe'
                      : isConditional
                        ? '#fef3c7'
                        : '#dbeafe';

                const activeOffsets = ['0s', '0.55s', '1.1s'];

                return (
                  <g key={edge.id}>
                    {/* Wide invisible click hitbox */}
                    <path
                      d={path}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={16}
                      className="pointer-events-auto cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedNodeId(null);
                        setSelectedEdgeId(edge.id);
                        setInspectorOpen(true);
                      }}
                    />

                    {/* Soft under-glow halo during active execution */}
                    {isActiveFlow && (
                      <path
                        d={path}
                        fill="none"
                        stroke={flowHex}
                        strokeWidth={6}
                        strokeOpacity={0.22}
                        strokeLinecap="round"
                        filter="url(#edge-glow)"
                      />
                    )}

                    {/* Primary structural edge stroke */}
                    <path
                      d={path}
                      fill="none"
                      strokeWidth={strokeWidth}
                      strokeDasharray={strokeDash}
                      markerEnd={markerUrl}
                      className={`transition-colors ${strokeClass}`}
                    />

                    {/* Luminous comet light streak */}
                    {isActiveFlow && (
                      <path
                        d={path}
                        pathLength={100}
                        fill="none"
                        stroke={flowHex}
                        strokeWidth={3}
                        strokeLinecap="round"
                        strokeDasharray="16 84"
                        filter="url(#edge-glow)"
                        className="wf-edge-stream"
                      />
                    )}

                    {/* Subtle flowing shimmer for completed matched route */}
                    {isMatchedTrace && (
                      <path
                        d={path}
                        pathLength={100}
                        fill="none"
                        stroke={flowHex}
                        strokeWidth={2.2}
                        strokeLinecap="round"
                        strokeDasharray="10 90"
                        strokeOpacity={0.65}
                        className="wf-edge-stream-slow"
                      />
                    )}

                    {/* Dynamic glowing light particles riding the Bezier curve */}
                    {isActiveFlow &&
                      activeOffsets.map((offset, pIdx) => (
                        <g key={`${edge.id}-p-${pIdx}`} filter="url(#edge-glow)">
                          <circle r={5.5} fill={flowHex} fillOpacity={0.35}>
                            <animateMotion
                              dur="1.65s"
                              begin={offset}
                              repeatCount="indefinite"
                              path={path}
                            />
                          </circle>
                          <circle r={2.8} fill={flowCoreHex}>
                            <animateMotion
                              dur="1.65s"
                              begin={offset}
                              repeatCount="indefinite"
                              path={path}
                            />
                          </circle>
                        </g>
                      ))}

                    {/* Gentle single trace particle on matched path after completion */}
                    {isMatchedTrace && (
                      <g filter="url(#edge-glow)">
                        <circle r={4} fill={flowHex} fillOpacity={0.28}>
                          <animateMotion
                            dur="2.8s"
                            repeatCount="indefinite"
                            path={path}
                          />
                        </circle>
                        <circle r={2} fill={flowCoreHex}>
                          <animateMotion
                            dur="2.8s"
                            repeatCount="indefinite"
                            path={path}
                          />
                        </circle>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Active drag-to-connect preview wire */}
              {dragWire && (
                <path
                  d={getBezierGeometry(dragWire.x1, dragWire.y1, dragWire.x2, dragWire.y2).path}
                  fill="none"
                  strokeWidth={2.5}
                  strokeDasharray="6 4"
                  markerEnd="url(#arrow-selected)"
                  className="stroke-blue-600 dark:stroke-blue-400"
                />
              )}

              {/* Magnetic snap alignment guide lines */}
              {alignGuides.x.map((gx) => (
                <line
                  key={`guide-x-${gx}`}
                  x1={gx}
                  y1={0}
                  x2={gx}
                  y2={worldSize.height}
                  stroke="#3b82f6"
                  strokeWidth={1.25 / zoom}
                  strokeDasharray={`${5 / zoom} ${4 / zoom}`}
                  strokeOpacity={0.85}
                />
              ))}
              {alignGuides.y.map((gy) => (
                <line
                  key={`guide-y-${gy}`}
                  x1={0}
                  y1={gy}
                  x2={worldSize.width}
                  y2={gy}
                  stroke="#3b82f6"
                  strokeWidth={1.25 / zoom}
                  strokeDasharray={`${5 / zoom} ${4 / zoom}`}
                  strokeOpacity={0.85}
                />
              ))}
            </svg>

            {/* Clickable Midpoint Condition Badges */}
            {edges.map((edge) => {
              const from = stepById.get(edge.fromStepId);
              const to = stepById.get(edge.toStepId);
              if (!from || !to) return null;

              const x1 = (from.x ?? 48) + NODE_WIDTH;
              const y1 = (from.y ?? 48) + NODE_HEIGHT / 2;
              const x2 = to.x ?? 48;
              const y2 = (to.y ?? 48) + NODE_HEIGHT / 2;
              const { midX, midY } = getBezierGeometry(x1, y1, x2, y2);

              const label = formatEdgeConditionLabel(edge);
              const isSelected = selectedEdgeId === edge.id;
              const isAi = edge.conditionType === 'ai_condition';
              const meta = edgeRuntimeMeta[edge.id];
              const runStatus = meta?.status;
              const confSuffix =
                meta?.aiJudged && typeof meta.confidence === 'number'
                  ? ` · ${meta.confidence}%`
                  : '';

              return (
                <button
                  key={`badge-${edge.id}`}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedNodeId(null);
                    setSelectedEdgeId(edge.id);
                    setInspectorOpen(true);
                  }}
                  style={{
                    left: `${midX}px`,
                    top: `${midY}px`,
                  }}
                  title={meta?.reason || '点击配置分支条件或删除连线'}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 z-10 inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-full border transition-all whitespace-nowrap cursor-pointer ${
                    isSelected
                      ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                      : runStatus === 'matched'
                        ? 'bg-emerald-50 dark:bg-emerald-950/90 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                        : runStatus === 'skipped'
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700 line-through'
                          : isAi
                            ? 'bg-violet-50 dark:bg-violet-950/90 text-violet-700 dark:text-violet-300 border-violet-300 dark:border-violet-700 hover:border-violet-500'
                            : label
                              ? 'bg-amber-50 dark:bg-amber-950/90 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700 hover:border-amber-500'
                              : 'bg-white/90 dark:bg-slate-900/90 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700 hover:text-blue-700 dark:hover:text-blue-400 hover:border-blue-300'
                  }`}
                >
                  {isAi && <Sparkles className="w-2.5 h-2.5 shrink-0" />}
                  <span>{(label || '+ 条件') + confSuffix}</span>
                </button>
              );
            })}

            {/* Node Cards */}
            {steps.map((step) => {
              const idx = stepIndexById.get(step.id) ?? 0;
              const ag = agentMap.get(step.agentId) || agents[0];
              const rt = runtimeByStepId.get(step.id);
              const isSelected = selectedNodeId === step.id;
              const isWireTarget = dragWire?.hoverTargetId === step.id;
              const parallelCount = Math.max(
                layerSizeByStepId.get(step.id) || 1,
                rt?.parallelCount || 1
              );

              const x = step.x ?? 48;
              const y = step.y ?? 48;

              let borderClass = 'border-slate-200 dark:border-slate-700';
              if (isSelected) borderClass = 'border-blue-600 dark:border-blue-500 ring-2 ring-blue-600/20';
              else if (isWireTarget) borderClass = 'border-blue-500 ring-2 ring-blue-500/25';
              else if (rt?.status === 'running')
                borderClass = 'border-blue-500 dark:border-blue-400 ring-2 ring-blue-500/20';
              else if (rt?.status === 'done')
                borderClass = 'border-emerald-300 dark:border-emerald-700';
              else if (rt?.status === 'error')
                borderClass = 'border-red-300 dark:border-red-800';
              else if (rt?.status === 'skipped')
                borderClass = 'border-slate-200 dark:border-slate-800 border-dashed opacity-70';

              return (
                <div
                  key={step.id}
                  data-node-id={step.id}
                  onMouseDown={(e) => {
                    const target = e.target as HTMLElement;
                    if (target.closest('button') || target.dataset.port) return;
                    e.stopPropagation();
                    setSelectedEdgeId(null);
                    setSelectedNodeId(step.id);
                    setInspectorOpen(true);
                    if (!running) {
                      dragOriginSnapshotRef.current = cloneSnapshot(
                        stepsRef.current,
                        edgesRef.current
                      );
                      setDragNode({
                        stepId: step.id,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        originX: x,
                        originY: y,
                        moved: false,
                      });
                    }
                  }}
                  style={{
                    transform: `translate(${x}px, ${y}px)`,
                    width: `${NODE_WIDTH}px`,
                    minHeight: `${NODE_HEIGHT}px`,
                  }}
                  className={`absolute top-0 left-0 rounded-xl bg-white dark:bg-slate-900 border ${borderClass} shadow-xs transition-shadow flex flex-col justify-between cursor-move z-10`}
                >
                  {/* Left Input Port */}
                  <div
                    data-port="in"
                    data-input-port={step.id}
                    title="输入端口（拖入连线到此）"
                    className={`absolute -left-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full flex items-center justify-center z-20 transition-transform ${
                      isWireTarget ? 'scale-125' : ''
                    }`}
                  >
                    <span
                      className={`w-3 h-3 rounded-full border-2 transition-colors ${
                        isWireTarget
                          ? 'bg-blue-600 border-white dark:border-slate-900'
                          : 'bg-white dark:bg-slate-800 border-slate-400 dark:border-slate-500'
                      }`}
                    />
                  </div>

                  {/* Right Output Port */}
                  <div
                    data-port="out"
                    title="输出端口（按住拖向另一节点左侧连线）"
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      if (running) return;
                      const startX = x + NODE_WIDTH;
                      const startY = y + NODE_HEIGHT / 2;
                      setDragWire({
                        fromStepId: step.id,
                        x1: startX,
                        y1: startY,
                        x2: startX + 12,
                        y2: startY,
                        hoverTargetId: null,
                      });
                    }}
                    className="absolute -right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full flex items-center justify-center z-20 cursor-crosshair group"
                  >
                    <span className="w-3 h-3 rounded-full bg-blue-600 dark:bg-blue-500 border-2 border-white dark:border-slate-900 group-hover:scale-125 transition-transform" />
                  </div>

                  {/* Header */}
                  <div
                    className={`px-3 flex items-center justify-between gap-1.5 ${
                      compactNodes
                        ? 'py-2'
                        : 'pt-2.5 pb-1.5 border-b border-slate-100 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          !rt || rt.status === 'pending'
                            ? 'bg-slate-300 dark:bg-slate-600'
                            : rt.status === 'running'
                              ? 'bg-blue-500 animate-pulse'
                              : rt.status === 'done'
                                ? 'bg-emerald-500'
                                : rt.status === 'skipped'
                                  ? 'bg-slate-400'
                                  : 'bg-red-500'
                        }`}
                        title={rt?.status || 'pending'}
                      />
                      <span className="text-[10px] font-mono font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/70 px-1.5 py-0.5 rounded tabular-nums shrink-0">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {step.label || `节点 ${idx + 1}`}
                      </span>
                    </div>
                    {parallelCount > 1 && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 shrink-0 tabular-nums">
                        并行×{parallelCount}
                      </span>
                    )}
                  </div>

                  {/* Agent Body */}
                  <div
                    className={`px-3 flex items-center gap-2 min-w-0 ${
                      compactNodes
                        ? 'pb-2 pt-0.5'
                        : 'py-2 gap-2.5'
                    }`}
                  >
                    <AgentAvatar
                      name={ag?.name || 'Agent'}
                      avatarKey={ag?.avatarKey || ''}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                          {ag?.name || '未选择 Agent'}
                        </div>
                        {!compactNodes && (
                          <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {shortModelName(ag?.model)}
                          </div>
                        )}
                      </div>
                      {compactNodes && rt && rt.status === 'done' && (
                        <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                          {rt.latencyMs}ms
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Runtime Footer */}
                  {!compactNodes && (
                  <div className="px-3 py-1.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 rounded-b-xl flex items-center justify-between gap-2 text-[11px]">
                    {!rt || rt.status === 'pending' ? (
                      <span className="text-slate-400 dark:text-slate-500">等待执行</span>
                    ) : rt.status === 'running' ? (
                      <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 font-medium">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>执行中...</span>
                      </span>
                    ) : rt.status === 'done' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium tabular-nums">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{rt.latencyMs} ms</span>
                      </span>
                    ) : rt.status === 'skipped' ? (
                      <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                        <SkipForward className="w-3 h-3" />
                        <span>分支已跳过</span>
                      </span>
                    ) : (
                      <>
                        <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-medium">
                          <XCircle className="w-3 h-3" />
                          <span>失败/中断</span>
                        </span>
                        {!running && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRetryStep(step.id, idx);
                            }}
                            className="inline-flex items-center gap-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            <span>重试</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Floating Bottom-Left Zoom & Magnetic Snap Control Dock */}
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute bottom-3 left-3 z-20 inline-flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-white/92 dark:bg-slate-900/92 backdrop-blur-sm border border-slate-200 dark:border-slate-700 shadow-sm"
          >
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
              aria-label="缩小画布"
              title="缩小画布"
              className="p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={0.5}
              max={1.5}
              step={0.05}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              aria-label="画布缩放比例"
              className="w-20 sm:w-24 h-1.5 accent-blue-700 dark:accent-blue-500 cursor-pointer"
            />
            <button
              type="button"
              onClick={() => setZoom(1)}
              title="点击重置为 100%"
              className="min-w-[40px] px-1 py-0.5 text-[11px] font-mono font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded tabular-nums"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}
              aria-label="放大画布"
              title="放大画布"
              className="p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>

            <span className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" aria-hidden="true" />

            <button
              type="button"
              onClick={() => {
                const rect = viewportRef.current?.getBoundingClientRect();
                if (!rect || steps.length === 0) {
                  setPan({ x: 24, y: 24 });
                  setZoom(0.95);
                  return;
                }
                let minX = Infinity;
                let minY = Infinity;
                let maxX = -Infinity;
                let maxY = -Infinity;
                for (const s of steps) {
                  const sx = s.x ?? 48;
                  const sy = s.y ?? 48;
                  if (sx < minX) minX = sx;
                  if (sy < minY) minY = sy;
                  if (sx + NODE_WIDTH > maxX) maxX = sx + NODE_WIDTH;
                  if (sy + NODE_HEIGHT > maxY) maxY = sy + NODE_HEIGHT;
                }
                const pad = 48;
                const boxW = Math.max(200, maxX - minX);
                const boxH = Math.max(120, maxY - minY);
                const fitZoom = Math.max(
                  0.5,
                  Math.min(
                    1.2,
                    Math.min((rect.width - pad * 2) / boxW, (rect.height - pad * 2) / boxH)
                  )
                );
                const nextZoom = Number(fitZoom.toFixed(2));
                setZoom(nextZoom);
                setPan({
                  x: Math.round((rect.width - boxW * nextZoom) / 2 - minX * nextZoom),
                  y: Math.round((rect.height - boxH * nextZoom) / 2 - minY * nextZoom),
                });
              }}
              aria-label="适应画布"
              title="适应画布并居中显示全部节点"
              className="p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setSnapEnabled((v) => !v)}
              aria-label={snapEnabled ? '关闭自动吸附对齐' : '开启自动吸附对齐'}
              title={snapEnabled ? '自动吸附与对齐辅助线：已开启' : '自动吸附与对齐辅助线：已关闭'}
              className={`inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                snapEnabled
                  ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/70'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Magnet className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">吸附</span>
            </button>

            <button
              type="button"
              onClick={() => setMinimapOpen((v) => !v)}
              aria-label={minimapOpen ? '隐藏小地图导航' : '显示小地图导航'}
              title={minimapOpen ? '隐藏小地图导航' : '显示小地图导航'}
              className={`inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                minimapOpen
                  ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/70'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">小地图</span>
            </button>
          </div>

          {/* Interactive Minimap (Bottom-Right) */}
          {minimapOpen && steps.length > 0 && (() => {
            const MAP_W = 168;
            const MAP_H = 104;
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            for (const s of steps) {
              const sx = s.x ?? 48;
              const sy = s.y ?? 48;
              if (sx < minX) minX = sx;
              if (sy < minY) minY = sy;
              if (sx + NODE_WIDTH > maxX) maxX = sx + NODE_WIDTH;
              if (sy + NODE_HEIGHT > maxY) maxY = sy + NODE_HEIGHT;
            }
            const pad = 120;
            const worldX = minX - pad;
            const worldY = minY - pad;
            const worldW = Math.max(600, maxX - minX + pad * 2);
            const worldH = Math.max(360, maxY - minY + pad * 2);
            const scale = Math.min(MAP_W / worldW, MAP_H / worldH);
            const offsetX = (MAP_W - worldW * scale) / 2;
            const offsetY = (MAP_H - worldH * scale) / 2;
            const toMapX = (wx: number) => offsetX + (wx - worldX) * scale;
            const toMapY = (wy: number) => offsetY + (wy - worldY) * scale;

            const vw = viewportRef.current?.clientWidth || 720;
            const vh = viewportRef.current?.clientHeight || 480;
            const vxWorld = -pan.x / zoom;
            const vyWorld = -pan.y / zoom;
            const vwWorld = vw / zoom;
            const vhWorld = vh / zoom;

            const panToMapPoint = (clientX: number, clientY: number, svgEl: SVGSVGElement) => {
              const rect = svgEl.getBoundingClientRect();
              const mx = clientX - rect.left;
              const my = clientY - rect.top;
              const wx = worldX + (mx - offsetX) / scale;
              const wy = worldY + (my - offsetY) / scale;
              setPan({
                x: Math.round(vw / 2 - wx * zoom),
                y: Math.round(vh / 2 - wy * zoom),
              });
            };

            const focusNode = (step: WorkflowStep) => {
              const sx = (step.x ?? 48) + NODE_WIDTH / 2;
              const sy = (step.y ?? 48) + NODE_HEIGHT / 2;
              setPan({
                x: Math.round(vw / 2 - sx * zoom),
                y: Math.round(vh / 2 - sy * zoom),
              });
              setSelectedNodeId(step.id);
              setSelectedEdgeId(null);
            };

            return (
              <div
                onMouseDown={(e) => e.stopPropagation()}
                className="hidden sm:block absolute bottom-3 right-3 z-20 rounded-xl bg-white/92 dark:bg-slate-900/92 backdrop-blur-sm border border-slate-200 dark:border-slate-700 shadow-sm p-1.5"
              >
                <div className="flex items-center justify-between px-1 pb-1 text-[10px] text-slate-500 dark:text-slate-400">
                  <span>导航小地图（点击节点定位）</span>
                  <span className="font-mono tabular-nums">{steps.length}</span>
                </div>
                <svg
                  width={MAP_W}
                  height={MAP_H}
                  className="rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-100 dark:border-slate-800 cursor-crosshair block"
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    const svg = e.currentTarget;
                    panToMapPoint(e.clientX, e.clientY, svg);
                    const onMove = (me: MouseEvent) => panToMapPoint(me.clientX, me.clientY, svg);
                    const onUp = () => {
                      window.removeEventListener('mousemove', onMove);
                      window.removeEventListener('mouseup', onUp);
                    };
                    window.addEventListener('mousemove', onMove);
                    window.addEventListener('mouseup', onUp);
                  }}
                >
                  {edges.map((ed) => {
                    const from = steps.find((s) => s.id === ed.fromStepId);
                    const to = steps.find((s) => s.id === ed.toStepId);
                    if (!from || !to) return null;
                    return (
                      <line
                        key={ed.id}
                        x1={toMapX((from.x ?? 48) + NODE_WIDTH)}
                        y1={toMapY((from.y ?? 48) + NODE_HEIGHT / 2)}
                        x2={toMapX(to.x ?? 48)}
                        y2={toMapY((to.y ?? 48) + NODE_HEIGHT / 2)}
                        stroke="currentColor"
                        className="text-slate-300 dark:text-slate-600"
                        strokeWidth={1}
                      />
                    );
                  })}
                  {steps.map((s) => {
                    const rt = runtimeByStepId.get(s.id);
                    const isSel = selectedNodeId === s.id;
                    const fill =
                      rt?.status === 'done'
                        ? '#10b981'
                        : rt?.status === 'running'
                          ? '#3b82f6'
                          : rt?.status === 'error'
                            ? '#ef4444'
                            : rt?.status === 'skipped'
                              ? '#94a3b8'
                              : '#64748b';
                    return (
                      <rect
                        key={s.id}
                        x={toMapX(s.x ?? 48)}
                        y={toMapY(s.y ?? 48)}
                        width={Math.max(8, NODE_WIDTH * scale)}
                        height={Math.max(5, NODE_HEIGHT * scale)}
                        rx={2}
                        fill={fill}
                        fillOpacity={isSel ? 1 : 0.72}
                        stroke={isSel ? '#1d4ed8' : 'none'}
                        strokeWidth={isSel ? 1.5 : 0}
                        className="cursor-pointer"
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          focusNode(s);
                        }}
                      >
                        <title>{s.label || '未命名节点'}</title>
                      </rect>
                    );
                  })}
                  <rect
                    x={toMapX(vxWorld)}
                    y={toMapY(vyWorld)}
                    width={Math.max(12, vwWorld * scale)}
                    height={Math.max(10, vhWorld * scale)}
                    rx={2}
                    fill="#3b82f6"
                    fillOpacity={0.12}
                    stroke="#2563eb"
                    strokeWidth={1}
                    pointerEvents="none"
                  />
                </svg>
              </div>
            );
          })()}
        </div>

        {/* Right-side Property Inspector */}
        {inspectorOpen && (
          <aside className="w-full xl:w-80 border-t xl:border-t-0 xl:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col shrink-0 max-h-[420px] xl:max-h-none">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {selectedNode
                  ? '节点属性配置'
                  : selectedEdge
                    ? '连线与分支条件'
                    : '画布操作说明'}
              </span>
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                aria-label="收起属性面板"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              {selectedNode ? (
                <>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      节点名称
                    </label>
                    <input
                      type="text"
                      value={selectedNode.label}
                      disabled={running}
                      onChange={(e) =>
                        handleUpdateNode(selectedNode.id, { label: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      执行 Agent
                    </label>
                    <select
                      value={selectedNode.agentId}
                      disabled={running}
                      onChange={(e) =>
                        handleUpdateNode(selectedNode.id, { agentId: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-medium text-slate-700 dark:text-slate-300">
                        指令模板
                      </label>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            handleUpdateNode(selectedNode.id, {
                              instructionTemplate: `${selectedNode.instructionTemplate}{{input}}`,
                            })
                          }
                          className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-950 hover:text-blue-700 dark:hover:text-blue-400"
                        >
                          +{'{{input}}'}
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            handleUpdateNode(selectedNode.id, {
                              instructionTemplate: `${selectedNode.instructionTemplate}{{prev}}`,
                            })
                          }
                          className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-950 hover:text-blue-700 dark:hover:text-blue-400"
                        >
                          +{'{{prev}}'}
                        </button>
                      </div>
                    </div>
                    <textarea
                      rows={5}
                      value={selectedNode.instructionTemplate}
                      disabled={running}
                      onChange={(e) =>
                        handleUpdateNode(selectedNode.id, {
                          instructionTemplate: e.target.value,
                        })
                      }
                      className="w-full px-2.5 py-2 font-mono text-[11px] leading-relaxed border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
                    />
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      多路并行汇聚时，{'{{prev}}'} 会自动合并所有命中上游分支的输出内容。
                    </p>
                  </div>

                  {/* Relations */}
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <div className="font-medium text-slate-700 dark:text-slate-300">
                      上下游连线（入 {selectedNodeIncoming.length} / 出 {selectedNodeOutgoing.length}）
                    </div>
                    {selectedNodeIncoming.length === 0 && selectedNodeOutgoing.length === 0 ? (
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">
                        独立节点（将作为起始节点并发运行）。拖出右侧圆点可连接下游。
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {selectedNodeIncoming.map((ed) => (
                          <button
                            key={ed.id}
                            type="button"
                            onClick={() => {
                              setSelectedNodeId(null);
                              setSelectedEdgeId(ed.id);
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                          >
                            <span className="truncate text-slate-600 dark:text-slate-300">
                              ← {stepById.get(ed.fromStepId)?.label || '节点'}
                            </span>
                            <span className="text-[10px] text-slate-400 shrink-0">
                              {formatEdgeConditionLabel(ed) || '始终'}
                            </span>
                          </button>
                        ))}
                        {selectedNodeOutgoing.map((ed) => (
                          <button
                            key={ed.id}
                            type="button"
                            onClick={() => {
                              setSelectedNodeId(null);
                              setSelectedEdgeId(ed.id);
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                          >
                            <span className="truncate text-slate-600 dark:text-slate-300">
                              → {stepById.get(ed.toStepId)?.label || '节点'}
                            </span>
                            <span className="text-[10px] text-slate-400 shrink-0">
                              {formatEdgeConditionLabel(ed) || '始终'}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Runtime output preview */}
                  {runtimeByStepId.get(selectedNode.id)?.outputText && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                      <div className="font-medium text-slate-700 dark:text-slate-300">
                        最近执行输出预览
                      </div>
                      <div className="max-h-48 overflow-y-auto p-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 agent-markdown text-xs break-words">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {runtimeByStepId.get(selectedNode.id)!.outputText}
                        </ReactMarkdown>
                      </div>
                    </div>
                  )}

                  <div className="pt-2">
                    <button
                      type="button"
                      disabled={running || steps.length <= 1}
                      onClick={() => handleDeleteNode(selectedNode.id)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md hover:bg-red-100 dark:hover:bg-red-900/60 disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>删除该节点及关联连线</span>
                    </button>
                  </div>
                </>
              ) : selectedEdge ? (
                <>
                  <div className="p-2.5 rounded-md bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">当前流转路径</div>
                    <div className="font-medium text-slate-900 dark:text-slate-100 break-words">
                      {stepById.get(selectedEdge.fromStepId)?.label || '上游节点'}{' '}
                      <span className="text-slate-400">→</span>{' '}
                      {stepById.get(selectedEdge.toStepId)?.label || '下游节点'}
                    </div>
                    {edgeRuntimeMeta[selectedEdge.id] && (
                      <div
                        className={`text-[11px] font-medium pt-0.5 ${
                          edgeRuntimeMeta[selectedEdge.id].status === 'matched'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        上次执行状态：
                        {edgeRuntimeMeta[selectedEdge.id].reason ||
                          (edgeRuntimeMeta[selectedEdge.id].status === 'matched'
                            ? '条件命中并触发'
                            : '条件未命中（已跳过）')}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      分支触发条件
                    </label>
                    <select
                      value={selectedEdge.conditionType}
                      disabled={running}
                      onChange={(e) =>
                        handleUpdateEdge(selectedEdge.id, {
                          conditionType: e.target.value as WorkflowEdgeConditionType,
                        })
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="always">始终流转（默认并行/串行）</option>
                      <option value="ai_condition">AI 语义判断（自然语言条件）</option>
                      <option value="contains">上游输出包含关键词</option>
                      <option value="not_contains">上游输出不包含关键词</option>
                    </select>
                  </div>

                  {selectedEdge.conditionType === 'ai_condition' && (
                    <div className="space-y-2">
                      <label className="flex items-center gap-1 font-medium text-violet-700 dark:text-violet-300">
                        <Sparkles className="w-3 h-3" />
                        <span>自然语言判断标准</span>
                      </label>
                      <textarea
                        rows={3}
                        maxLength={200}
                        disabled={running}
                        value={selectedEdge.conditionValue}
                        onChange={(e) =>
                          handleUpdateEdge(selectedEdge.id, {
                            conditionValue: e.target.value,
                          })
                        }
                        placeholder="例如：当上游分析认为存在高安全风险、合规隐患或建议人工复核时触发"
                        className="w-full px-2.5 py-2 text-[11px] leading-relaxed border border-violet-200 dark:border-violet-800 rounded-md bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 resize-y"
                      />
                      <div className="flex flex-wrap gap-1">
                        {[
                          '上游输出认为存在较高风险',
                          '需要补充数据或人工复核',
                          '结论积极且可直接执行',
                        ].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            disabled={running}
                            onClick={() =>
                              handleUpdateEdge(selectedEdge.id, {
                                conditionValue: preset,
                              })
                            }
                            className="px-1.5 py-0.5 text-[10px] rounded bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800 hover:bg-violet-100 dark:hover:bg-violet-900/50"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        运行时将由 Gemini Decisions API 对上游输出做校准语义判断，并返回命中置信度。
                      </p>
                    </div>
                  )}

                  {(selectedEdge.conditionType === 'contains' ||
                    selectedEdge.conditionType === 'not_contains') && (
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        匹配关键词（支持逗号或 | 分隔，任一命中即可）
                      </label>
                      <input
                        type="text"
                        maxLength={200}
                        disabled={running}
                        value={selectedEdge.conditionValue}
                        onChange={(e) =>
                          handleUpdateEdge(selectedEdge.id, {
                            conditionValue: e.target.value,
                          })
                        }
                        placeholder="例如：高风险, 需人工复核 | 阻塞"
                        className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                      />
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        留空时默认放行。条件匹配不区分英文字母大小写。
                      </p>
                    </div>
                  )}

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      连线说明标签（可选）
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      disabled={running}
                      value={selectedEdge.label || ''}
                      onChange={(e) =>
                        handleUpdateEdge(selectedEdge.id, { label: e.target.value })
                      }
                      placeholder="例如：走风控审查分支"
                      className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="pt-2">
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => handleDeleteEdge(selectedEdge.id)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md hover:bg-red-100 dark:hover:bg-red-900/60 disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>删除此连线</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-4 text-slate-600 dark:text-slate-400 leading-relaxed">
                  <div className="space-y-1.5">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      快速交互提示
                    </div>
                    <p>• 拖拽节点卡片可自由调整拓扑布局，拖曳空白处可平移画布。</p>
                    <p>
                      • 从节点<span className="font-medium text-blue-700 dark:text-blue-400">右侧蓝色圆点</span>拖向另一节点<span className="font-medium">左侧圆点</span>即可创建连线。
                    </p>
                    <p>• 同一上游连出多条线时，下游节点会自动并发（并行）执行。</p>
                    <p>• 点击任意连线或中间「+ 条件」标签，可设置关键词分支条件。</p>
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      连线颜色图例
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-0.5 bg-slate-400 dark:bg-slate-500 rounded" />
                      <span>常规串行 / 并行连线</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-0.5 border-t-2 border-dashed border-violet-500" />
                      <span>AI 语义判断智能路由</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-0.5 border-t-2 border-dashed border-amber-500" />
                      <span>带关键词条件的分支连线</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-0.5 bg-emerald-600 dark:bg-emerald-400 rounded" />
                      <span>本次运行已命中的路径</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-0.5 border-t-2 border-dashed border-slate-300 dark:border-slate-600" />
                      <span>本次运行已跳过的分支</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
