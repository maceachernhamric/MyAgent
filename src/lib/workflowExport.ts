import type { AgentConfig, WorkflowEdge, WorkflowStep } from '../types/agent';
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  formatEdgeConditionLabel,
  getTopologySummary,
  validateDag,
} from './workflowGraph';

export interface ExportStepRuntime {
  stepId: string;
  stepIndex: number;
  status: 'pending' | 'running' | 'done' | 'error' | 'skipped';
  latencyMs: number;
  parallelCount?: number;
}

export interface ExportEdgeRuntime {
  status: 'matched' | 'skipped';
  aiJudged?: boolean;
  confidence?: number;
  reason?: string;
}

interface BuildSvgOptions {
  workflowName: string;
  steps: WorkflowStep[];
  edges: WorkflowEdge[];
  agents: AgentConfig[];
  stepStates: ExportStepRuntime[];
  edgeRuntimeMeta: Record<string, ExportEdgeRuntime>;
  isDark: boolean;
}

const SANS_FONT =
  '"Plus Jakarta Sans", "Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif';
const MONO_FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

const AVATAR_PALETTE: Record<string, { bg: string; fg: string }> = {
  cobalt: { bg: '#dbeafe', fg: '#1d4ed8' },
  emerald: { bg: '#d1fae5', fg: '#047857' },
  amber: { bg: '#fef3c7', fg: '#b45309' },
  violet: { bg: '#ede9fe', fg: '#6d28d9' },
  rose: { bg: '#ffe4e6', fg: '#be123c' },
  slate: { bg: '#e2e8f0', fg: '#334155' },
};

function escapeXml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncateDisplay(text: string, maxUnits: number): string {
  const s = (text || '').trim();
  let units = 0;
  let out = '';
  for (const ch of s) {
    const w = ch.charCodeAt(0) > 255 ? 1.85 : 1;
    if (units + w > maxUnits) return `${out}…`;
    units += w;
    out += ch;
  }
  return out;
}

function measureTextUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += ch.charCodeAt(0) > 255 ? 1.85 : 1;
  }
  return units;
}

function getBezierGeometry(x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1;
  const dist = Math.max(64, Math.min(200, Math.abs(dx) * 0.52));
  const cx1 = dx >= -10 ? x1 + dist : x1 + 96;
  const cx2 = dx >= -10 ? x2 - dist : x2 - 96;
  const path = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`;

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

function shortModelName(model?: string): string {
  if (model === 'gemini-3.5-flash-lite') return 'Flash Lite';
  return 'Gemini Helium';
}

export function sanitizeWorkflowFilename(name: string): string {
  const cleaned = (name || 'workflow')
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return cleaned || 'workflow';
}

export function buildWorkflowTopologySvg({
  workflowName,
  steps,
  edges,
  agents,
  stepStates,
  edgeRuntimeMeta,
  isDark,
}: BuildSvgOptions): { svgString: string; width: number; height: number } {
  const agentMap = new Map<string, AgentConfig>();
  for (const a of agents) agentMap.set(a.id, a);

  const stepById = new Map<string, WorkflowStep>();
  for (const s of steps) stepById.set(s.id, s);

  const runtimeByStepId = new Map<string, ExportStepRuntime>();
  for (const st of stepStates) runtimeByStepId.set(st.stepId, st);

  const dagInfo = validateDag(steps, edges);
  const topology = getTopologySummary(steps, edges);

  const layerSizeByStepId = new Map<string, number>();
  if (dagInfo.valid) {
    for (const layer of dagInfo.layers) {
      for (const id of layer) layerSizeByStepId.set(id, layer.length);
    }
  }

  // Compute tight bounding box across all nodes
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
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 640;
    maxY = 240;
  }

  const padX = 56;
  const padTop = 44;
  const padBottom = 44;
  const headerH = 74;
  const legendH = 44;

  const contentW = Math.max(660, maxX - minX + padX * 2);
  const contentH = Math.max(220, maxY - minY + padTop + padBottom);
  const width = Math.round(contentW);
  const height = Math.round(headerH + contentH + legendH);
  const offsetX = padX - minX + (contentW - (maxX - minX + padX * 2)) / 2;
  const offsetY = headerH + padTop - minY;

  // Palette tokens
  const t = isDark
    ? {
        bg: '#020617',
        dot: '#1e293b',
        headerBg: '#0f172a',
        headerBorder: '#1e293b',
        title: '#f8fafc',
        subtitle: '#94a3b8',
        cardBg: '#0f172a',
        cardFooterBg: '#111c32',
        cardBorder: '#334155',
        cardDivider: '#1e293b',
        idxBg: '#172554',
        idxFg: '#60a5fa',
        nodeTitle: '#f1f5f9',
        agentName: '#e2e8f0',
        modelFg: '#94a3b8',
        portFill: '#1e293b',
        portStroke: '#64748b',
        portOutFill: '#3b82f6',
        edgeDefault: '#64748b',
        edgeMatched: '#10b981',
        edgeSkipped: '#334155',
        edgeCond: '#f59e0b',
        edgeAi: '#a78bfa',
        badgeDefaultBg: '#0f172a',
        badgeDefaultBd: '#334155',
        badgeDefaultFg: '#94a3b8',
        legendBg: '#0f172a',
      }
    : {
        bg: '#f8fafc',
        dot: '#cbd5e1',
        headerBg: '#ffffff',
        headerBorder: '#e2e8f0',
        title: '#0f172a',
        subtitle: '#64748b',
        cardBg: '#ffffff',
        cardFooterBg: '#f8fafc',
        cardBorder: '#cbd5e1',
        cardDivider: '#f1f5f9',
        idxBg: '#eff6ff',
        idxFg: '#1d4ed8',
        nodeTitle: '#0f172a',
        agentName: '#1e293b',
        modelFg: '#64748b',
        portFill: '#ffffff',
        portStroke: '#94a3b8',
        portOutFill: '#2563eb',
        edgeDefault: '#94a3b8',
        edgeMatched: '#059669',
        edgeSkipped: '#cbd5e1',
        edgeCond: '#f59e0b',
        edgeAi: '#7c3aed',
        badgeDefaultBg: '#ffffff',
        badgeDefaultBd: '#cbd5e1',
        badgeDefaultFg: '#64748b',
        legendBg: '#ffffff',
      };

  const nowStr = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());

  // Build edges SVG
  const edgesSvgParts: string[] = [];
  const badgesSvgParts: string[] = [];

  for (const edge of edges) {
    const from = stepById.get(edge.fromStepId);
    const to = stepById.get(edge.toStepId);
    if (!from || !to) continue;

    const x1 = (from.x ?? 48) + offsetX + NODE_WIDTH;
    const y1 = (from.y ?? 48) + offsetY + NODE_HEIGHT / 2;
    const x2 = (to.x ?? 48) + offsetX;
    const y2 = (to.y ?? 48) + offsetY + NODE_HEIGHT / 2;
    const { path, midX, midY } = getBezierGeometry(x1, y1, x2, y2);

    const meta = edgeRuntimeMeta[edge.id];
    const runStatus = meta?.status;
    const isAi = edge.conditionType === 'ai_condition';
    const isConditional = edge.conditionType !== 'always';

    let stroke = t.edgeDefault;
    let marker = 'url(#exp-arrow-default)';
    let dash = '';
    let strokeW = 2;

    if (runStatus === 'matched') {
      stroke = t.edgeMatched;
      marker = 'url(#exp-arrow-matched)';
      strokeW = 2.5;
    } else if (runStatus === 'skipped') {
      stroke = t.edgeSkipped;
      marker = 'url(#exp-arrow-skipped)';
      dash = 'stroke-dasharray="6 5"';
    } else if (isAi) {
      stroke = t.edgeAi;
      marker = 'url(#exp-arrow-ai)';
      dash = 'stroke-dasharray="7 4"';
    } else if (isConditional) {
      stroke = t.edgeCond;
      marker = 'url(#exp-arrow-cond)';
      dash = 'stroke-dasharray="7 4"';
    }

    edgesSvgParts.push(
      `<path d="${path}" fill="none" stroke="${stroke}" stroke-width="${strokeW}" ${dash} marker-end="${marker}" />`
    );

    const rawLabel = formatEdgeConditionLabel(edge);
    const confSuffix =
      meta?.aiJudged && typeof meta.confidence === 'number' ? ` · ${meta.confidence}%` : '';
    const displayLabel = rawLabel ? `${isAi ? '✦ ' : ''}${rawLabel}${confSuffix}` : '';
    if (displayLabel) {
      const clipped = truncateDisplay(displayLabel, 26);
      const pillW = Math.max(46, Math.round(measureTextUnits(clipped) * 6.4 + 18));
      const pillH = 20;
      let bg = t.badgeDefaultBg;
      let bd = t.badgeDefaultBd;
      let fg = t.badgeDefaultFg;
      if (runStatus === 'matched') {
        bg = isDark ? '#064e3b' : '#ecfdf5';
        bd = isDark ? '#047857' : '#6ee7b7';
        fg = isDark ? '#6ee7b7' : '#047857';
      } else if (runStatus === 'skipped') {
        bg = isDark ? '#1e293b' : '#f1f5f9';
        bd = isDark ? '#334155' : '#cbd5e1';
        fg = '#64748b';
      } else if (isAi) {
        bg = isDark ? '#2e1065' : '#f5f3ff';
        bd = isDark ? '#6d28d9' : '#c4b5fd';
        fg = isDark ? '#ddd6fe' : '#6d28d9';
      } else if (isConditional) {
        bg = isDark ? '#451a03' : '#fffbeb';
        bd = isDark ? '#b45309' : '#fcd34d';
        fg = isDark ? '#fcd34d' : '#92400e';
      }

      badgesSvgParts.push(
        `<g transform="translate(${Math.round(midX - pillW / 2)}, ${Math.round(midY - pillH / 2)})">
          <rect width="${pillW}" height="${pillH}" rx="10" fill="${bg}" stroke="${bd}" stroke-width="1" />
          <text x="${pillW / 2}" y="13.5" text-anchor="middle" font-family='${SANS_FONT}' font-size="10" font-weight="600" fill="${fg}">${escapeXml(clipped)}</text>
        </g>`
      );
    }
  }

  // Build nodes SVG
  const nodesSvgParts: string[] = [];
  steps.forEach((step, idx) => {
    const x = Math.round((step.x ?? 48) + offsetX);
    const y = Math.round((step.y ?? 48) + offsetY);
    const ag = agentMap.get(step.agentId) || agents[0];
    const rt = runtimeByStepId.get(step.id);
    const parallelCount = Math.max(layerSizeByStepId.get(step.id) || 1, rt?.parallelCount || 1);

    let cardBorder = t.cardBorder;
    let dashAttr = '';
    let opacityAttr = '';
    if (rt?.status === 'done') cardBorder = isDark ? '#047857' : '#6ee7b7';
    else if (rt?.status === 'error') cardBorder = isDark ? '#991b1b' : '#fca5a5';
    else if (rt?.status === 'running') cardBorder = isDark ? '#60a5fa' : '#2563eb';
    else if (rt?.status === 'skipped') {
      dashAttr = 'stroke-dasharray="5 4"';
      opacityAttr = 'opacity="0.72"';
    }

    const avatarInfo = AVATAR_PALETTE[ag?.avatarKey || 'cobalt'] || AVATAR_PALETTE.cobalt;
    const avatarInitial = escapeXml((ag?.name || 'A').trim().slice(0, 1).toUpperCase());
    const idxText = String(idx + 1).padStart(2, '0');
    const titleMax = parallelCount > 1 ? 15 : 22;
    const nodeTitle = escapeXml(truncateDisplay(step.label || `节点 ${idx + 1}`, titleMax));
    const agentName = escapeXml(truncateDisplay(ag?.name || '未绑定 Agent', 20));
    const modelText = escapeXml(shortModelName(ag?.model));

    let footerText = '等待执行';
    let footerColor = isDark ? '#64748b' : '#94a3b8';
    if (rt?.status === 'done') {
      footerText = `✓ 完成 · ${rt.latencyMs} ms`;
      footerColor = isDark ? '#34d399' : '#047857';
    } else if (rt?.status === 'running') {
      footerText = '● 执行中...';
      footerColor = isDark ? '#60a5fa' : '#1d4ed8';
    } else if (rt?.status === 'skipped') {
      footerText = '⇢ 分支已跳过';
      footerColor = isDark ? '#94a3b8' : '#64748b';
    } else if (rt?.status === 'error') {
      footerText = '✕ 失败 / 中断';
      footerColor = isDark ? '#f87171' : '#b91c1c';
    }

    const parallelBadge =
      parallelCount > 1
        ? `<rect x="${NODE_WIDTH - 56}" y="10" width="44" height="17" rx="4" fill="${
            isDark ? '#064e3b' : '#ecfdf5'
          }" />
           <text x="${NODE_WIDTH - 34}" y="22" text-anchor="middle" font-family='${SANS_FONT}' font-size="9.5" font-weight="600" fill="${
             isDark ? '#6ee7b7' : '#047857'
           }">并行×${parallelCount}</text>`
        : '';

    nodesSvgParts.push(
      `<g transform="translate(${x}, ${y})" ${opacityAttr} filter="url(#exp-card-shadow)">
        <rect width="${NODE_WIDTH}" height="${NODE_HEIGHT}" rx="12" fill="${t.cardBg}" stroke="${cardBorder}" stroke-width="1.25" ${dashAttr} />
        <!-- Footer fill -->
        <path d="M 0 ${NODE_HEIGHT - 28} H ${NODE_WIDTH} V ${NODE_HEIGHT - 12} Q ${NODE_WIDTH} ${NODE_HEIGHT} ${NODE_WIDTH - 12} ${NODE_HEIGHT} H 12 Q 0 ${NODE_HEIGHT} 0 ${NODE_HEIGHT - 12} Z" fill="${t.cardFooterBg}" />
        <!-- Dividers -->
        <line x1="0" y1="36" x2="${NODE_WIDTH}" y2="36" stroke="${t.cardDivider}" stroke-width="1" />
        <line x1="0" y1="${NODE_HEIGHT - 28}" x2="${NODE_WIDTH}" y2="${NODE_HEIGHT - 28}" stroke="${t.cardDivider}" stroke-width="1" />
        <!-- Step badge -->
        <rect x="12" y="9" width="24" height="18" rx="4" fill="${t.idxBg}" />
        <text x="24" y="21.5" text-anchor="middle" font-family='${MONO_FONT}' font-size="10" font-weight="700" fill="${t.idxFg}">${idxText}</text>
        <!-- Step title -->
        <text x="42" y="22" font-family='${SANS_FONT}' font-size="12" font-weight="600" fill="${t.nodeTitle}">${nodeTitle}</text>
        ${parallelBadge}
        <!-- Agent avatar -->
        <rect x="12" y="48" width="32" height="32" rx="8" fill="${avatarInfo.bg}" />
        <text x="28" y="69" text-anchor="middle" font-family='${SANS_FONT}' font-size="13" font-weight="700" fill="${avatarInfo.fg}">${avatarInitial}</text>
        <!-- Agent name + model -->
        <text x="53" y="61" font-family='${SANS_FONT}' font-size="12" font-weight="600" fill="${t.agentName}">${agentName}</text>
        <text x="53" y="77" font-family='${MONO_FONT}' font-size="10" fill="${t.modelFg}">${modelText}</text>
        <!-- Runtime footer -->
        <text x="12" y="${NODE_HEIGHT - 10}" font-family='${SANS_FONT}' font-size="10.5" font-weight="500" fill="${footerColor}">${escapeXml(footerText)}</text>
        <!-- Input & Output Ports -->
        <circle cx="0" cy="${NODE_HEIGHT / 2}" r="5.5" fill="${t.portFill}" stroke="${t.portStroke}" stroke-width="2" />
        <circle cx="${NODE_WIDTH}" cy="${NODE_HEIGHT / 2}" r="5.5" fill="${t.portOutFill}" stroke="${t.cardBg}" stroke-width="2" />
      </g>`
    );
  });

  const subtitleParts = [
    topology.modeLabel,
    `${steps.length} 个节点 / ${edges.length} 条连线`,
    topology.conditionalCount > 0 ? `${topology.conditionalCount} 条分支条件` : '',
    `导出时间 ${nowStr}`,
  ].filter(Boolean);

  const legendY = height - legendH + 22;

  const svgString = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <pattern id="exp-dot-grid" width="20" height="20" patternUnits="userSpaceOnUse">
      <circle cx="1" cy="1" r="1" fill="${t.dot}" />
    </pattern>
    <filter id="exp-card-shadow" x="-10%" y="-10%" width="120%" height="130%">
      <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#0f172a" flood-opacity="${isDark ? '0.42' : '0.06'}" />
    </filter>
    <marker id="exp-arrow-default" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
      <path d="M 0 1 L 9 5 L 0 9 z" fill="${t.edgeDefault}" />
    </marker>
    <marker id="exp-arrow-matched" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
      <path d="M 0 1 L 9 5 L 0 9 z" fill="${t.edgeMatched}" />
    </marker>
    <marker id="exp-arrow-cond" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
      <path d="M 0 1 L 9 5 L 0 9 z" fill="${t.edgeCond}" />
    </marker>
    <marker id="exp-arrow-ai" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
      <path d="M 0 1 L 9 5 L 0 9 z" fill="${t.edgeAi}" />
    </marker>
    <marker id="exp-arrow-skipped" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
      <path d="M 0 1 L 9 5 L 0 9 z" fill="${t.edgeSkipped}" />
    </marker>
  </defs>

  <!-- Canvas background -->
  <rect width="${width}" height="${height}" fill="${t.bg}" />
  <rect x="0" y="${headerH}" width="${width}" height="${contentH}" fill="url(#exp-dot-grid)" />

  <!-- Header bar -->
  <rect x="0" y="0" width="${width}" height="${headerH}" fill="${t.headerBg}" />
  <line x1="0" y1="${headerH}" x2="${width}" y2="${headerH}" stroke="${t.headerBorder}" stroke-width="1" />
  <text x="28" y="33" font-family='${SANS_FONT}' font-size="18" font-weight="700" fill="${t.title}">${escapeXml(truncateDisplay(workflowName || '协作工作流拓扑图', 42))}</text>
  <text x="28" y="55" font-family='${SANS_FONT}' font-size="11.5" font-weight="500" fill="${t.subtitle}">${escapeXml(subtitleParts.join('  ·  '))}</text>
  <text x="${width - 28}" y="42" text-anchor="end" font-family='${SANS_FONT}' font-size="12" font-weight="600" fill="${t.idxFg}">灵枢 Agent</text>

  <!-- Edges -->
  ${edgesSvgParts.join('\n  ')}

  <!-- Nodes -->
  ${nodesSvgParts.join('\n  ')}

  <!-- Edge condition pills -->
  ${badgesSvgParts.join('\n  ')}

  <!-- Footer legend -->
  <rect x="0" y="${height - legendH}" width="${width}" height="${legendH}" fill="${t.legendBg}" />
  <line x1="0" y1="${height - legendH}" x2="${width}" y2="${height - legendH}" stroke="${t.headerBorder}" stroke-width="1" />
  <g transform="translate(28, ${legendY})" font-family='${SANS_FONT}' font-size="11" fill="${t.subtitle}">
    <line x1="0" y1="0" x2="22" y2="0" stroke="${t.edgeDefault}" stroke-width="2" />
    <text x="28" y="4">默认流转</text>

    <line x1="94" y1="0" x2="116" y2="0" stroke="${t.edgeCond}" stroke-width="2" stroke-dasharray="4 3" />
    <text x="122" y="4">关键词分支</text>

    <line x1="198" y1="0" x2="220" y2="0" stroke="${t.edgeAi}" stroke-width="2" stroke-dasharray="4 3" />
    <text x="226" y="4">AI 语义路由</text>

    <line x1="310" y1="0" x2="332" y2="0" stroke="${t.edgeMatched}" stroke-width="2.5" />
    <text x="338" y="4">已命中路径</text>

    <line x1="414" y1="0" x2="436" y2="0" stroke="${t.edgeSkipped}" stroke-width="2" stroke-dasharray="4 3" />
    <text x="442" y="4">未命中跳过</text>
  </g>
</svg>`;

  return { svgString, width, height };
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadWorkflowSvg(baseName: string, svgString: string): void {
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  triggerBlobDownload(blob, `${sanitizeWorkflowFilename(baseName)}-topology.svg`);
}

export function downloadWorkflowPng(
  baseName: string,
  svgString: string,
  width: number,
  height: number,
  scale = 2
): Promise<void> {
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.decoding = 'async';

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('无法创建画布上下文'));
          return;
        }
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(url);
        canvas.toBlob(
          (pngBlob) => {
            if (!pngBlob) {
              reject(new Error('生成 PNG 图片失败'));
              return;
            }
            triggerBlobDownload(pngBlob, `${sanitizeWorkflowFilename(baseName)}-topology.png`);
            resolve();
          },
          'image/png',
          1
        );
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err instanceof Error ? err : new Error('导出 PNG 失败'));
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('浏览器无法将拓扑图渲染为 PNG，请先尝试导出 SVG。'));
    };

    img.src = url;
  });
}
