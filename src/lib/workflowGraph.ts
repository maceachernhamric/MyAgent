import type {
  WorkflowEdge,
  WorkflowEdgeConditionType,
  WorkflowStep,
} from '../types/agent';

export const NODE_WIDTH = 248;
export const NODE_HEIGHT = 126;
export const LAYER_GAP_X = 96;
export const ROW_GAP_Y = 44;
export const CANVAS_PAD_X = 48;
export const CANVAS_PAD_Y = 48;

export function makeEdgeId(): string {
  return `edge_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function makeStepId(): string {
  return `step_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Derive explicit DAG edges, falling back to linear serial chaining
 * for legacy workflows created before visual canvas support.
 */
export function deriveWorkflowEdges(
  steps: WorkflowStep[],
  rawEdges?: WorkflowEdge[]
): WorkflowEdge[] {
  const validStepIds = new Set(steps.map((s) => s.id));
  if (rawEdges !== undefined) {
    const seen = new Set<string>();
    const cleaned: WorkflowEdge[] = [];
    for (const e of rawEdges) {
      if (!e || !validStepIds.has(e.fromStepId) || !validStepIds.has(e.toStepId)) continue;
      if (e.fromStepId === e.toStepId) continue;
      const pairKey = `${e.fromStepId}-->${e.toStepId}`;
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);
      const conditionType: WorkflowEdgeConditionType =
        e.conditionType === 'contains' ||
        e.conditionType === 'not_contains' ||
        e.conditionType === 'ai_condition'
          ? e.conditionType
          : 'always';
      cleaned.push({
        id: e.id || makeEdgeId(),
        fromStepId: e.fromStepId,
        toStepId: e.toStepId,
        conditionType,
        conditionValue: String(e.conditionValue || '').trim().slice(0, 200),
        ...(e.label ? { label: String(e.label).trim().slice(0, 40) } : {}),
      });
    }
    return cleaned;
  }

  // Legacy serial chain
  const linear: WorkflowEdge[] = [];
  for (let i = 0; i < steps.length - 1; i++) {
    linear.push({
      id: `auto_${steps[i].id}_${steps[i + 1].id}`,
      fromStepId: steps[i].id,
      toStepId: steps[i + 1].id,
      conditionType: 'always',
      conditionValue: '',
    });
  }
  return linear;
}

export interface DagValidationResult {
  valid: boolean;
  cycleError?: string;
  layers: string[][];
  layerIndexByStepId: Map<string, number>;
  incomingByStepId: Map<string, WorkflowEdge[]>;
  outgoingByStepId: Map<string, WorkflowEdge[]>;
}

/**
 * Validates that steps + edges form a DAG and groups nodes into execution layers
 * via Kahn's longest-path topological assignment (parallel siblings share the same layer).
 */
export function validateDag(
  steps: WorkflowStep[],
  edges: WorkflowEdge[]
): DagValidationResult {
  const stepIds = steps.map((s) => s.id);
  const stepSet = new Set(stepIds);
  const incomingByStepId = new Map<string, WorkflowEdge[]>();
  const outgoingByStepId = new Map<string, WorkflowEdge[]>();
  const inDegree = new Map<string, number>();

  for (const id of stepIds) {
    incomingByStepId.set(id, []);
    outgoingByStepId.set(id, []);
    inDegree.set(id, 0);
  }

  for (const e of edges) {
    if (!stepSet.has(e.fromStepId) || !stepSet.has(e.toStepId) || e.fromStepId === e.toStepId) {
      continue;
    }
    outgoingByStepId.get(e.fromStepId)!.push(e);
    incomingByStepId.get(e.toStepId)!.push(e);
    inDegree.set(e.toStepId, (inDegree.get(e.toStepId) || 0) + 1);
  }

  const queue: string[] = [];
  const layerIndexByStepId = new Map<string, number>();
  for (const id of stepIds) {
    if ((inDegree.get(id) || 0) === 0) {
      queue.push(id);
      layerIndexByStepId.set(id, 0);
    }
  }

  const visited: string[] = [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    visited.push(curr);
    const currLayer = layerIndexByStepId.get(curr) || 0;
    for (const edge of outgoingByStepId.get(curr) || []) {
      const nextId = edge.toStepId;
      const candidateLayer = currLayer + 1;
      if (candidateLayer > (layerIndexByStepId.get(nextId) || 0)) {
        layerIndexByStepId.set(nextId, candidateLayer);
      }
      const nextDeg = (inDegree.get(nextId) || 0) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) queue.push(nextId);
    }
  }

  if (visited.length !== stepIds.length) {
    return {
      valid: false,
      cycleError: '检测到循环依赖（闭环连线），请移除造成回环的连线后再保存或运行。',
      layers: [],
      layerIndexByStepId,
      incomingByStepId,
      outgoingByStepId,
    };
  }

  const layers: string[][] = [];
  for (const id of stepIds) {
    const lIdx = layerIndexByStepId.get(id) || 0;
    if (!layers[lIdx]) layers[lIdx] = [];
    layers[lIdx].push(id);
  }

  return {
    valid: true,
    layers: layers.filter((layer) => layer && layer.length > 0),
    layerIndexByStepId,
    incomingByStepId,
    outgoingByStepId,
  };
}

export function wouldCreateCycle(
  steps: WorkflowStep[],
  edges: WorkflowEdge[],
  fromStepId: string,
  toStepId: string
): boolean {
  if (fromStepId === toStepId) return true;
  const candidate: WorkflowEdge = {
    id: '__probe__',
    fromStepId,
    toStepId,
    conditionType: 'always',
    conditionValue: '',
  };
  return !validateDag(steps, [...edges, candidate]).valid;
}

/**
 * Computes crisp left-to-right layered node positions so parallel branches stack vertically
 * and align around the vertical midline.
 */
export function autoLayoutWorkflow(
  steps: WorkflowStep[],
  edges: WorkflowEdge[]
): WorkflowStep[] {
  const dag = validateDag(steps, edges);
  const posMap = new Map<string, { x: number; y: number }>();

  if (!dag.valid || dag.layers.length === 0) {
    steps.forEach((s, idx) => {
      posMap.set(s.id, {
        x: CANVAS_PAD_X + idx * (NODE_WIDTH + LAYER_GAP_X),
        y: CANVAS_PAD_Y + 80,
      });
    });
  } else {
    const maxLayerSize = Math.max(1, ...dag.layers.map((l) => l.length));
    const totalHeight =
      maxLayerSize * NODE_HEIGHT + Math.max(0, maxLayerSize - 1) * ROW_GAP_Y;

    dag.layers.forEach((layer, layerIdx) => {
      const layerHeight =
        layer.length * NODE_HEIGHT + Math.max(0, layer.length - 1) * ROW_GAP_Y;
      const startY = CANVAS_PAD_Y + Math.round((totalHeight - layerHeight) / 2);
      const x = CANVAS_PAD_X + layerIdx * (NODE_WIDTH + LAYER_GAP_X);
      layer.forEach((stepId, rowIdx) => {
        posMap.set(stepId, {
          x,
          y: startY + rowIdx * (NODE_HEIGHT + ROW_GAP_Y),
        });
      });
    });
  }

  return steps.map((s) => {
    const p = posMap.get(s.id);
    return {
      ...s,
      x: p ? p.x : CANVAS_PAD_X,
      y: p ? p.y : CANVAS_PAD_Y,
    };
  });
}

/**
 * Ensures every step has valid numeric coordinates, auto-laying out only when missing.
 */
export function ensureNodePositions(
  steps: WorkflowStep[],
  edges: WorkflowEdge[]
): WorkflowStep[] {
  const missing = steps.some(
    (s) => typeof s.x !== 'number' || typeof s.y !== 'number' || Number.isNaN(s.x) || Number.isNaN(s.y)
  );
  if (missing) return autoLayoutWorkflow(steps, edges);
  return steps;
}

/**
 * Evaluates a branch condition against an upstream step's output text.
 * Supports multiple OR keywords separated by comma (`,`, `，`) or pipe (`|`).
 */
export function evaluateEdgeCondition(
  edge: Pick<WorkflowEdge, 'conditionType' | 'conditionValue'>,
  outputText: string
): boolean {
  if (edge.conditionType === 'always') return true;
  const rawVal = (edge.conditionValue || '').trim();
  if (!rawVal) return true;

  const keywords = rawVal
    .split(/[,，|]+/)
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
  if (keywords.length === 0) return true;

  const hay = (outputText || '').toLowerCase();
  const hasAny = keywords.some((kw) => hay.includes(kw));

  return edge.conditionType === 'contains' ? hasAny : !hasAny;
}

export function formatEdgeConditionLabel(edge: WorkflowEdge): string {
  if (edge.label?.trim()) return edge.label.trim();
  const val = (edge.conditionValue || '').trim();
  if (edge.conditionType === 'contains') {
    return val ? `包含: ${val.slice(0, 18)}` : '包含关键词';
  }
  if (edge.conditionType === 'not_contains') {
    return val ? `不含: ${val.slice(0, 18)}` : '不含关键词';
  }
  if (edge.conditionType === 'ai_condition') {
    return val ? `AI: ${val.slice(0, 18)}` : 'AI 智能判断';
  }
  return '';
}

export function getTopologySummary(
  steps: WorkflowStep[],
  edges: WorkflowEdge[]
): {
  modeLabel: string;
  layerCount: number;
  maxParallel: number;
  conditionalCount: number;
  hasCycle: boolean;
} {
  const dag = validateDag(steps, edges);
  const conditionalCount = edges.filter((e) => e.conditionType !== 'always').length;
  const aiConditionalCount = edges.filter((e) => e.conditionType === 'ai_condition').length;
  if (!dag.valid) {
    return {
      modeLabel: '存在闭环错误',
      layerCount: 0,
      maxParallel: 0,
      conditionalCount,
      hasCycle: true,
    };
  }
  const maxParallel = dag.layers.reduce((m, l) => Math.max(m, l.length), 0);
  let modeLabel = '串行流水线';
  if (maxParallel > 1 && aiConditionalCount > 0) modeLabel = '并行 + AI 智能路由';
  else if (maxParallel > 1 && conditionalCount > 0) modeLabel = '并行 + 条件分支';
  else if (maxParallel > 1) modeLabel = `并行拓扑（峰值 ×${maxParallel}）`;
  else if (aiConditionalCount > 0) modeLabel = 'AI 智能路由流程';
  else if (conditionalCount > 0) modeLabel = '条件分支流程';

  return {
    modeLabel,
    layerCount: dag.layers.length,
    maxParallel,
    conditionalCount,
    hasCycle: false,
  };
}
