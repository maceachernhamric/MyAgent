import dotenv from 'dotenv';
import dns from 'dns/promises';
import express, { type Response } from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { retrieveRelevantChunks, type RetrievedChunk } from './src/lib/kbRetrieval.ts';
import {
  deriveWorkflowEdges,
  evaluateEdgeCondition,
  validateDag,
} from './src/lib/workflowGraph.ts';
import type { WorkflowEdge, WorkflowStep } from './src/types/agent.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Decisions API (gemini-decision-2) requires v1beta on @google/genai 3.x+
const decisionsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Audio Transcription (gemini-3.5-transcribe) & TTS (gemini-3.8-flash-lite-tts) require v1beta
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface EdgeEvaluationResult {
  matched: boolean;
  aiJudged: boolean;
  confidence?: number;
  reason?: string;
}

async function evaluateOutgoingEdges(
  outgoingEdges: WorkflowEdge[],
  outputText: string,
  userInput: string
): Promise<Map<string, EdgeEvaluationResult>> {
  const results = new Map<string, EdgeEvaluationResult>();
  const aiEdges: WorkflowEdge[] = [];

  for (const edge of outgoingEdges) {
    if (edge.conditionType === 'ai_condition') {
      const rule = (edge.conditionValue || '').trim();
      if (!rule) {
        results.set(edge.id, {
          matched: true,
          aiJudged: false,
          reason: '未填写判断条件，默认放行',
        });
      } else {
        aiEdges.push(edge);
      }
    } else {
      const matched = evaluateEdgeCondition(edge, outputText);
      results.set(edge.id, { matched, aiJudged: false });
    }
  }

  if (aiEdges.length === 0) return results;

  try {
    const questions: Record<
      string,
      {
        type: 'noul';
        instructions: string;
        criteria: { true_description: string; false_description: string };
      }
    > = {};

    aiEdges.forEach((edge, idx) => {
      const criterion = edge.conditionValue.trim().slice(0, 200);
      questions[`edge_${idx}`] = {
        type: 'noul',
        instructions: `Based on the upstream agent output (and original task context), does this routing condition hold true: "${criterion}"?`,
        criteria: {
          true_description: `The upstream agent output clearly satisfies: ${criterion}`,
          false_description: `The upstream agent output does not satisfy: ${criterion}`,
        },
      };
    });

    const decisionRes = await decisionsAi.decisions.create({
      model: 'gemini-decision-2',
      input: [
        {
          type: 'text',
          text: JSON.stringify({
            original_task: userInput.slice(0, 1200),
            upstream_agent_output: outputText.slice(0, 6000),
          }),
        },
      ],
      questions,
    });

    aiEdges.forEach((edge, idx) => {
      const answer = decisionRes.answers?.[`edge_${idx}`];
      if (answer && answer.type === 'noul') {
        const prob = answer.noul;
        const conf = Math.round(answer.confidence * 100);
        const matched = prob >= 0.5;
        results.set(edge.id, {
          matched,
          aiJudged: true,
          confidence: conf,
          reason: matched ? `AI 语义命中（置信度 ${conf}%）` : `AI 语义未命中（置信度 ${conf}%）`,
        });
      } else {
        results.set(edge.id, {
          matched: false,
          aiJudged: true,
          confidence: 0,
          reason: 'AI 路由未返回有效结论',
        });
      }
    });
  } catch (err) {
    console.error('[Decisions API Routing Error]', err);
    for (const edge of aiEdges) {
      results.set(edge.id, {
        matched: false,
        aiJudged: true,
        reason: 'AI 路由调用失败，已跳过该分支',
      });
    }
  }

  return results;
}

const ALLOWED_MODELS = new Set(['gemini-helium', 'gemini-3.5-flash-lite']);
const ALLOWED_THINKING_LEVELS = new Set(['minimal', 'low', 'medium', 'high']);
const ALLOWED_TOOLS = new Set([
  'google_search',
  'url_context',
  'calculate_expression',
  'get_current_datetime',
  'analyze_text_stats',
  'format_json_schema',
]);

// --- Safe URL validation & outbound HTTP/Webhook guard (blocks private/loopback/link-local IPs & DNS aliases) ---
function isBlockedIpAddress(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
    if (lower.startsWith('fe80') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // link-local
    }
    if (lower.startsWith('::ffff:')) {
      return isBlockedIpAddress(lower.slice(7));
    }
    return false;
  }
  return false;
}

function validatePublicHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('请输入有效的完整网页或接口链接（需以 http:// 或 https:// 开头）。');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 协议的公开地址。');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new Error('出于安全限制，不允许访问本地或内网地址。');
  }
  if (net.isIP(host) && isBlockedIpAddress(host)) {
    throw new Error('出于安全限制，不允许访问私有或保留 IP 地址段。');
  }
  return parsed;
}

async function validatePublicHttpUrlWithDns(rawUrl: string): Promise<URL> {
  const parsed = validatePublicHttpUrl(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!net.isIP(host)) {
    let records: Array<{ address: string; family: number }>;
    try {
      records = await dns.lookup(host, { all: true });
    } catch {
      throw new Error(`无法解析目标域名: ${host}`);
    }
    if (!records || records.length === 0) {
      throw new Error(`目标域名未返回有效 IP: ${host}`);
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        throw new Error('出于安全限制，目标域名指向内网或保留地址，已拒绝请求。');
      }
    }
  }
  return parsed;
}

interface SanitizedCustomToolParam {
  name: string;
  type: 'string' | 'number' | 'boolean';
  description: string;
  required: boolean;
}

interface SanitizedCustomTool {
  id: string;
  name: string;
  slug: string;
  fnName: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT';
  url: string;
  headers: Array<{ key: string; value: string }>;
  parameters: SanitizedCustomToolParam[];
}

const BLOCKED_REQUEST_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'upgrade',
  'keep-alive',
  'proxy-authorization',
]);

function sanitizeCustomTools(rawTools: unknown): SanitizedCustomTool[] {
  if (!Array.isArray(rawTools)) return [];
  const usedNames = new Set<string>();
  const result: SanitizedCustomTool[] = [];

  for (const raw of rawTools.slice(0, 10)) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const url = typeof obj.url === 'string' ? obj.url.trim().slice(0, 500) : '';
    if (!url) continue;

    const rawSlug =
      typeof obj.slug === 'string' && obj.slug.trim()
        ? obj.slug.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_')
        : `webhook_${result.length + 1}`;
    const safeSlug = /^[a-z]/.test(rawSlug) ? rawSlug.slice(0, 48) : `tool_${rawSlug.slice(0, 43)}`;
    let fnName = ALLOWED_TOOLS.has(safeSlug) ? `wh_${safeSlug}` : safeSlug;
    let suffix = 2;
    while (usedNames.has(fnName) || ALLOWED_TOOLS.has(fnName)) {
      fnName = `${safeSlug.slice(0, 40)}_${suffix++}`;
    }
    usedNames.add(fnName);

    const methodRaw = typeof obj.method === 'string' ? obj.method.toUpperCase() : 'POST';
    const method: 'GET' | 'POST' | 'PUT' =
      methodRaw === 'GET' || methodRaw === 'PUT' ? methodRaw : 'POST';

    const headers = Array.isArray(obj.headers)
      ? obj.headers
          .slice(0, 8)
          .filter(
            (h): h is { key: string; value: string } =>
              Boolean(h && typeof h === 'object' && typeof (h as { key?: unknown }).key === 'string')
          )
          .map((h) => ({
            key: String(h.key).trim().slice(0, 64),
            value: String(h.value ?? '').replace(/[\r\n]+/g, '').trim().slice(0, 300),
          }))
          .filter(
            (h) =>
              h.key.length > 0 &&
              /^[a-zA-Z0-9\-]+$/.test(h.key) &&
              !BLOCKED_REQUEST_HEADERS.has(h.key.toLowerCase())
          )
      : [];

    const parameters = Array.isArray(obj.parameters)
      ? obj.parameters
          .slice(0, 10)
          .filter(
            (p): p is Record<string, unknown> => Boolean(p && typeof p === 'object')
          )
          .map((p): SanitizedCustomToolParam | null => {
            const pName =
              typeof p.name === 'string' ? p.name.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 48) : '';
            if (!pName) return null;
            const rawType = typeof p.type === 'string' ? p.type : 'string';
            const pType: 'string' | 'number' | 'boolean' =
              rawType === 'number' || rawType === 'boolean' ? rawType : 'string';
            return {
              name: pName,
              type: pType,
              description: typeof p.description === 'string' ? p.description.trim().slice(0, 200) : '',
              required: Boolean(p.required),
            };
          })
          .filter((p): p is SanitizedCustomToolParam => p !== null)
      : [];

    result.push({
      id: typeof obj.id === 'string' ? obj.id : fnName,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 60) : safeSlug,
      slug: safeSlug,
      fnName,
      description:
        typeof obj.description === 'string' && obj.description.trim()
          ? obj.description.trim().slice(0, 300)
          : `调用自定义 Webhook 接口 ${url}`,
      method,
      url,
      headers,
      parameters,
    });
  }

  return result;
}

function buildCustomToolDeclaration(tool: SanitizedCustomTool): Record<string, unknown> {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];
  for (const p of tool.parameters) {
    properties[p.name] = {
      type: p.type,
      description: p.description || `${p.name} 参数`,
    };
    if (p.required) required.push(p.name);
  }
  return {
    type: 'function',
    name: tool.fnName,
    description: `${tool.name}: ${tool.description}`,
    parameters: {
      type: 'object',
      properties,
      required,
    },
  };
}

async function executeCustomWebhookTool(
  tool: SanitizedCustomTool,
  rawArgs: Record<string, unknown>
): Promise<Record<string, unknown>> {
  let targetUrl: URL;
  try {
    targetUrl = await validatePublicHttpUrlWithDns(tool.url);
  } catch (err) {
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Webhook URL 校验未通过',
    };
  }

  const reqHeaders: Record<string, string> = {
    Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
    'User-Agent': 'LingshuAgentWebhook/1.0',
  };
  for (const h of tool.headers) {
    reqHeaders[h.key] = h.value;
  }

  const coercedArgs: Record<string, unknown> = {};
  for (const p of tool.parameters) {
    const val = rawArgs[p.name];
    if (val === undefined || val === null || val === '') continue;
    if (p.type === 'number') {
      const n = Number(val);
      if (Number.isFinite(n)) coercedArgs[p.name] = n;
    } else if (p.type === 'boolean') {
      coercedArgs[p.name] = typeof val === 'boolean' ? val : String(val).toLowerCase() === 'true';
    } else {
      coercedArgs[p.name] = String(val);
    }
  }
  // Pass through any extra keys when no schema parameters defined
  if (tool.parameters.length === 0) {
    for (const [k, v] of Object.entries(rawArgs).slice(0, 12)) {
      coercedArgs[k] = v;
    }
  }

  const startedAt = Date.now();
  try {
    const fetchOpts: RequestInit = {
      method: tool.method,
      headers: reqHeaders,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    };

    if (tool.method === 'GET') {
      for (const [k, v] of Object.entries(coercedArgs)) {
        targetUrl.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
      }
    } else {
      if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')) {
        reqHeaders['Content-Type'] = 'application/json';
      }
      fetchOpts.body = JSON.stringify(coercedArgs);
    }

    const resp = await fetch(targetUrl.toString(), fetchOpts);
    const rawText = await resp.text();
    const truncated = rawText.length > 16000;
    const bodyText = truncated ? `${rawText.slice(0, 16000)}...(已截断)` : rawText;

    let parsedBody: unknown = bodyText;
    const ct = resp.headers.get('content-type') || '';
    if (ct.includes('json')) {
      try {
        parsedBody = JSON.parse(rawText);
      } catch {
        parsedBody = bodyText;
      }
    }

    return {
      status: resp.ok ? 'ok' : 'http_error',
      httpStatus: resp.status,
      latencyMs: Date.now() - startedAt,
      truncated,
      data: parsedBody,
    };
  } catch (err) {
    return {
      status: 'error',
      latencyMs: Date.now() - startedAt,
      error:
        err instanceof Error
          ? err.name === 'TimeoutError'
            ? '请求超时（超过 10 秒）'
            : err.message
          : 'Webhook 请求失败',
    };
  }
}

// --- Safe recursive-descent math expression evaluator (no eval/Function) ---
function safeEvalMath(rawExpr: string): number {
  const expr = String(rawExpr || '').trim();
  if (!expr || expr.length > 200) {
    throw new Error('表达式为空或长度超出限制 (最多 200 字符)');
  }

  let pos = 0;
  const skipWhitespace = () => {
    while (pos < expr.length && /\s/.test(expr[pos])) pos++;
  };
  const peek = () => {
    skipWhitespace();
    return expr[pos] || '';
  };

  const parseExpression = (): number => {
    let left = parseTerm();
    while (true) {
      const ch = peek();
      if (ch === '+') {
        pos++;
        left += parseTerm();
      } else if (ch === '-') {
        pos++;
        left -= parseTerm();
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (true) {
      const ch = peek();
      if (ch === '*') {
        pos++;
        left *= parsePower();
      } else if (ch === '/') {
        pos++;
        const right = parsePower();
        if (right === 0) throw new Error('除数不能为零');
        left /= right;
      } else if (ch === '%') {
        pos++;
        const right = parsePower();
        if (right === 0) throw new Error('取模除数不能为零');
        left %= right;
      } else {
        break;
      }
    }
    return left;
  };

  const parsePower = (): number => {
    let base = parseUnary();
    if (peek() === '^') {
      pos++;
      base = Math.pow(base, parsePower());
    }
    return base;
  };

  const parseUnary = (): number => {
    const ch = peek();
    if (ch === '+') {
      pos++;
      return parseUnary();
    }
    if (ch === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  };

  const parseNumber = (): number => {
    skipWhitespace();
    const start = pos;
    let hasDot = false;
    while (pos < expr.length) {
      const c = expr[pos];
      if (c >= '0' && c <= '9') pos++;
      else if (c === '.' && !hasDot) {
        hasDot = true;
        pos++;
      } else break;
    }
    if (pos === start) throw new Error(`无法解析的字符: "${expr[pos] || ''}"`);
    const num = Number(expr.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error('数值溢出或无效');
    return num;
  };

  const parseArgs = (): number[] => {
    const args: number[] = [];
    if (peek() !== '(') throw new Error('函数调用缺少左括号');
    pos++;
    if (peek() === ')') {
      pos++;
      return args;
    }
    while (true) {
      args.push(parseExpression());
      const next = peek();
      if (next === ',') pos++;
      else if (next === ')') {
        pos++;
        break;
      } else throw new Error('函数参数缺少右括号');
    }
    return args;
  };

  const parsePrimary = (): number => {
    const ch = peek();
    if (ch === '(') {
      pos++;
      const value = parseExpression();
      if (peek() !== ')') throw new Error('括号未正确闭合');
      pos++;
      return value;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') return parseNumber();
    if (/[a-zA-Z_]/.test(ch)) {
      const start = pos;
      while (pos < expr.length && /[a-zA-Z0-9_]/.test(expr[pos])) pos++;
      const ident = expr.slice(start, pos).toLowerCase();
      if (ident === 'pi') return Math.PI;
      if (ident === 'e') return Math.E;
      const args = parseArgs();
      switch (ident) {
        case 'sqrt':
          if (args.length !== 1 || args[0] < 0) throw new Error('sqrt 参数无效');
          return Math.sqrt(args[0]);
        case 'abs':
          if (args.length !== 1) throw new Error('abs 需要 1 个参数');
          return Math.abs(args[0]);
        case 'round':
          if (args.length === 1) return Math.round(args[0]);
          if (args.length === 2) {
            const factor = Math.pow(10, args[1]);
            return Math.round(args[0] * factor) / factor;
          }
          throw new Error('round 参数数量无效');
        case 'floor':
          if (args.length !== 1) throw new Error('floor 需要 1 个参数');
          return Math.floor(args[0]);
        case 'ceil':
          if (args.length !== 1) throw new Error('ceil 需要 1 个参数');
          return Math.ceil(args[0]);
        case 'ln':
        case 'log':
          if (args.length !== 1 || args[0] <= 0) throw new Error('log 参数必须大于 0');
          return ident === 'ln' ? Math.log(args[0]) : Math.log10(args[0]);
        case 'sin':
          if (args.length !== 1) throw new Error('sin 需要 1 个参数');
          return Math.sin(args[0]);
        case 'cos':
          if (args.length !== 1) throw new Error('cos 需要 1 个参数');
          return Math.cos(args[0]);
        case 'tan':
          if (args.length !== 1) throw new Error('tan 需要 1 个参数');
          return Math.tan(args[0]);
        case 'min':
          if (args.length < 1) throw new Error('min 至少需要 1 个参数');
          return Math.min(...args);
        case 'max':
          if (args.length < 1) throw new Error('max 至少需要 1 个参数');
          return Math.max(...args);
        default:
          throw new Error(`不支持的函数或常量: ${ident}`);
      }
    }
    throw new Error(`无法解析的符号: "${ch}"`);
  };

  const result = parseExpression();
  skipWhitespace();
  if (pos !== expr.length) throw new Error(`多余的未解析字符: "${expr.slice(pos)}"`);
  if (!Number.isFinite(result)) throw new Error('计算结果无效或溢出');
  return Math.round(result * 1e12) / 1e12;
}

function executeServerTool(name: string, rawArgs: Record<string, unknown>): Record<string, unknown> {
  if (name === 'calculate_expression') {
    const expression = typeof rawArgs.expression === 'string' ? rawArgs.expression : '';
    try {
      return { expression, result: safeEvalMath(expression), status: 'ok' };
    } catch (err) {
      return { expression, status: 'error', error: err instanceof Error ? err.message : '计算失败' };
    }
  }

  if (name === 'get_current_datetime') {
    const tz =
      typeof rawArgs.timezone === 'string' && rawArgs.timezone.trim()
        ? rawArgs.timezone.trim()
        : 'Asia/Shanghai';
    const now = new Date();
    try {
      const formatted = new Intl.DateTimeFormat('zh-CN', {
        timeZone: tz,
        dateStyle: 'full',
        timeStyle: 'long',
      }).format(now);
      return { timezone: tz, formatted, iso: now.toISOString(), unixMs: now.getTime(), status: 'ok' };
    } catch {
      return {
        timezone: tz,
        status: 'error',
        error: `无效的时区标识: ${tz}，示例: Asia/Shanghai, UTC, America/New_York`,
      };
    }
  }

  if (name === 'analyze_text_stats') {
    const text = typeof rawArgs.text === 'string' ? rawArgs.text : '';
    const trimmed = text.trim();
    const totalChars = text.length;
    const nonSpaceChars = text.replace(/\s+/g, '').length;
    const cjkChars = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    const englishWords = (text.match(/[a-zA-Z0-9]+(?:['-][a-zA-Z0-9]+)*/g) || []).length;
    const paragraphs = trimmed ? trimmed.split(/\n\s*\n/).filter(Boolean).length : 0;
    const lines = trimmed ? trimmed.split(/\r?\n/).length : 0;
    const estimatedReadMinutes = Math.max(
      0.5,
      Math.round((cjkChars / 350 + englishWords / 220) * 10) / 10
    );
    const tokenCounts = new Map<string, number>();
    const words = text.toLowerCase().match(/[a-zA-Z]{3,}|[\u4e00-\u9fff]{2,4}/g) || [];
    for (const w of words) tokenCounts.set(w, (tokenCounts.get(w) || 0) + 1);
    const topKeywords = Array.from(tokenCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([term, count]) => ({ term, count }));
    return {
      totalChars,
      nonSpaceChars,
      cjkChars,
      englishWords,
      paragraphs,
      lines,
      estimatedReadMinutes,
      topKeywords,
      status: 'ok',
    };
  }

  if (name === 'format_json_schema') {
    const jsonInput = typeof rawArgs.jsonString === 'string' ? rawArgs.jsonString : '';
    try {
      const parsed: unknown = JSON.parse(jsonInput);
      const inferShape = (val: unknown, depth = 0): unknown => {
        if (depth > 3) return typeof val;
        if (val === null) return 'null';
        if (Array.isArray(val)) return val.length > 0 ? [inferShape(val[0], depth + 1)] : [];
        if (typeof val === 'object') {
          const shape: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(val as Record<string, unknown>).slice(0, 20)) {
            shape[k] = inferShape(v, depth + 1);
          }
          return shape;
        }
        return typeof val;
      };
      return {
        valid: true,
        rootType: Array.isArray(parsed) ? 'array' : parsed === null ? 'null' : typeof parsed,
        formatted: JSON.stringify(parsed, null, 2),
        inferredShape: inferShape(parsed),
        status: 'ok',
      };
    } catch (err) {
      return {
        valid: false,
        status: 'error',
        error: err instanceof Error ? err.message : 'JSON 语法无效',
      };
    }
  }

  return { status: 'error', error: `未知工具: ${name}` };
}

const FUNCTION_DECLARATIONS: Record<string, {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}> = {
  calculate_expression: {
    type: 'function',
    name: 'calculate_expression',
    description: '精确计算数学表达式（支持四则运算、幂运算 ^、括号以及 sqrt/abs/round/floor/ceil/ln/log/sin/cos/tan/min/max/pi/e）。',
    parameters: {
      type: 'object',
      properties: {
        expression: {
          type: 'string',
          description: '需要计算的数学表达式，例如 "(1280 * 1.13) / 12" 或 "sqrt(144) + round(3.14159, 2)"。',
        },
      },
      required: ['expression'],
    },
  },
  get_current_datetime: {
    type: 'function',
    name: 'get_current_datetime',
    description: '获取服务器当前的精确日期、时间与时间戳，支持指定 IANA 时区。',
    parameters: {
      type: 'object',
      properties: {
        timezone: {
          type: 'string',
          description: 'IANA 时区名，例如 "Asia/Shanghai"、"UTC"、"America/New_York"。',
        },
      },
      required: [],
    },
  },
  analyze_text_stats: {
    type: 'function',
    name: 'analyze_text_stats',
    description: '统计一段文本的字符数、中文字数、英文词数、段落数、预估阅读分钟数和高频关键词。',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: '需要分析统计的原始文本内容。',
        },
      },
      required: ['text'],
    },
  },
  format_json_schema: {
    type: 'function',
    name: 'format_json_schema',
    description: '校验 JSON 字符串是否合法，进行格式化美化，并推断其字段结构。',
    parameters: {
      type: 'object',
      properties: {
        jsonString: {
          type: 'string',
          description: '需要校验与格式化的 JSON 字符串。',
        },
      },
      required: ['jsonString'],
    },
  },
};

function truncateStr(val: unknown, maxLen: number): string {
  const s = typeof val === 'string' ? val : JSON.stringify(val ?? '');
  if (!s) return '';
  return s.length > maxLen ? `${s.slice(0, maxLen)}...` : s;
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (
    lower.includes('free tier is not available') ||
    lower.includes('project-unavailable') ||
    lower.includes('set up billing')
  ) {
    return {
      status: 403,
      message:
        '当前项目的 Gemini API 免费额度不可用（403）。请在 https://aistudio.google.com/billing 为项目开通计费升级到付费层级，或在 Settings > Secrets 中切换为已启用计费的 GEMINI_API_KEY。',
    };
  }
  if (
    raw.includes('API_KEY_INVALID') ||
    raw.includes('PERMISSION_DENIED') ||
    lower.includes('permission_denied') ||
    raw.includes('403')
  ) {
    return {
      status: 403,
      message: 'API 密钥无效或权限不足，请在 Settings > Secrets 面板检查您的 GEMINI_API_KEY。',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: '当前 API 配额已达到上限或触发速率限制，请稍后重试，或在 Settings > Secrets 中检查计费状态。',
    };
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return {
      status: 404,
      message: `请求的模型暂不可用：${raw}`,
    };
  }
  return {
    status: 500,
    message: raw || '调用 Gemini Interactions API 失败，请稍后重试。',
  };
}

interface TraceStep {
  kind: 'thought' | 'search' | 'url' | 'tool_call' | 'tool_result';
  title: string;
  detail: string;
}

interface CitationItem {
  url: string;
  title: string;
}

interface AgentExecutionParams {
  model?: unknown;
  thinkingLevel?: unknown;
  systemInstruction?: unknown;
  enabledTools?: unknown;
  customTools?: unknown;
  knowledgeDocs?: unknown;
  history?: unknown;
  attachments?: unknown;
  harness?: unknown;
  prompt: string;
}

interface SanitizedHarness {
  enabled: boolean;
  maxToolRounds: number;
  maxToolCalls: number;
  blockDuplicateCalls: boolean;
  timeoutSeconds: number;
  toolRetryOnError: boolean;
  requireCitation: boolean;
  mustIncludeKeywords: string[];
  blockedKeywords: string[];
  verifyEnabled: boolean;
  verifyCriteria: string;
  autoReviseOnFail: boolean;
  playbookRules: string;
}

function sanitizeAgentHarness(raw: unknown): SanitizedHarness {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const clamp = (v: unknown, def: number, min: number, max: number) => {
    const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : def;
    return Math.max(min, Math.min(max, n));
  };
  const strList = (v: unknown, maxLen: number): string[] => {
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const item of v) {
      if (typeof item !== 'string') continue;
      const t = item.trim().slice(0, 40);
      if (t && !out.includes(t)) out.push(t);
      if (out.length >= maxLen) break;
    }
    return out;
  };
  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : false,
    maxToolRounds: clamp(obj.maxToolRounds, 4, 1, 8),
    maxToolCalls: clamp(obj.maxToolCalls, 8, 1, 20),
    blockDuplicateCalls:
      typeof obj.blockDuplicateCalls === 'boolean' ? obj.blockDuplicateCalls : true,
    timeoutSeconds: clamp(obj.timeoutSeconds, 60, 15, 120),
    toolRetryOnError:
      typeof obj.toolRetryOnError === 'boolean' ? obj.toolRetryOnError : true,
    requireCitation:
      typeof obj.requireCitation === 'boolean' ? obj.requireCitation : false,
    mustIncludeKeywords: strList(obj.mustIncludeKeywords, 12),
    blockedKeywords: strList(obj.blockedKeywords, 20),
    verifyEnabled:
      typeof obj.verifyEnabled === 'boolean' ? obj.verifyEnabled : false,
    verifyCriteria:
      typeof obj.verifyCriteria === 'string' && obj.verifyCriteria.trim()
        ? obj.verifyCriteria.trim().slice(0, 600)
        : '结论需有明确依据、条理清晰且无明显幻觉或前后矛盾。',
    autoReviseOnFail:
      typeof obj.autoReviseOnFail === 'boolean' ? obj.autoReviseOnFail : false,
    playbookRules:
      typeof obj.playbookRules === 'string' ? obj.playbookRules.trim().slice(0, 3000) : '',
  };
}

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function buildUserContentBlocks(prompt: string, rawAttachments: unknown): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  if (Array.isArray(rawAttachments)) {
    for (const raw of rawAttachments.slice(0, 3)) {
      if (!raw || typeof raw !== 'object') continue;
      const att = raw as Record<string, unknown>;
      const kind = typeof att.kind === 'string' ? att.kind : '';
      const name = typeof att.name === 'string' ? att.name.slice(0, 120) : '附件';
      const mimeType = typeof att.mimeType === 'string' ? att.mimeType : '';
      if (kind === 'image' && ALLOWED_IMAGE_MIMES.has(mimeType) && typeof att.dataBase64 === 'string') {
        const b64 = att.dataBase64.trim();
        if (b64.length > 0 && b64.length <= 6_000_000) {
          blocks.push({
            type: 'image',
            mime_type: mimeType,
            data: b64,
          });
        }
      } else if (kind === 'pdf' && mimeType === 'application/pdf' && typeof att.dataBase64 === 'string') {
        const b64 = att.dataBase64.trim();
        if (b64.length > 0 && b64.length <= 7_500_000) {
          blocks.push({
            type: 'document',
            mime_type: 'application/pdf',
            data: b64,
          });
        }
      } else if (kind === 'text' && typeof att.textContent === 'string') {
        const txt = att.textContent.slice(0, 24000).trim();
        if (txt) {
          blocks.push({
            type: 'text',
            text: `【附件文件：${name}】\n${txt}`,
          });
        }
      }
    }
  }
  blocks.push({ type: 'text', text: prompt });
  return blocks;
}

interface AgentExecutionResult {
  outputText: string;
  model: string;
  thinkingLevel: string;
  latencyMs: number;
  traceSteps: TraceStep[];
  citations: CitationItem[];
  knowledgeCitations: RetrievedChunk[];
  toolsUsed: string[];
  toolCallCount: number;
}

function normalizeAgentConfig(params: AgentExecutionParams) {
  const model =
    typeof params.model === 'string' && ALLOWED_MODELS.has(params.model)
      ? params.model
      : 'gemini-helium';

  const requestedThinking =
    typeof params.thinkingLevel === 'string' && ALLOWED_THINKING_LEVELS.has(params.thinkingLevel)
      ? params.thinkingLevel
      : model === 'gemini-3.5-flash-lite'
        ? 'minimal'
        : 'medium';

  const thinkingLevel = model === 'gemini-3.5-flash-lite' ? 'minimal' : requestedThinking;
  const baseInstruction =
    typeof params.systemInstruction === 'string' ? params.systemInstruction.slice(0, 8000) : '';

  const knowledgeDocs = Array.isArray(params.knowledgeDocs)
    ? params.knowledgeDocs
        .slice(0, 20)
        .filter(
          (d): d is { id?: string; title: string; content: string } =>
            Boolean(
              d &&
                typeof d === 'object' &&
                typeof (d as { content?: unknown }).content === 'string'
            )
        )
        .map((d, idx) => ({
          id: typeof d.id === 'string' && d.id ? d.id.slice(0, 128) : `doc_${idx + 1}`,
          title: String(d.title || '未命名文档').slice(0, 120),
          content: String(d.content).slice(0, 20000),
        }))
    : [];

  const historyItems = Array.isArray(params.history)
    ? params.history
        .slice(-16)
        .filter(
          (m): m is { role: string; content: string } =>
            Boolean(
              m &&
                typeof m === 'object' &&
                typeof (m as { content?: unknown }).content === 'string' &&
                (m as { content: string }).content.trim().length > 0
            )
        )
    : [];

  // Smart chunking & relevance retrieval instead of blind full-document dump
  const lastUserMsg = [...historyItems].reverse().find((m) => m.role === 'user')?.content || '';
  const retrievalQuery = `${params.prompt} ${lastUserMsg.slice(0, 200)}`.trim();
  const knowledgeCitations = retrieveRelevantChunks(knowledgeDocs, retrievalQuery, {
    topK: 6,
    maxTotalChars: 5400,
    maxChunkChars: 520,
  });

  let finalSystemInstruction = baseInstruction.trim();
  if (knowledgeCitations.length > 0) {
    const kbBlock = knowledgeCitations
      .map(
        (chunk) =>
          `[${chunk.snippetId} · 《${chunk.docTitle}》 §${chunk.heading} (相关度 ${chunk.score})]\n${chunk.content}`
      )
      .join('\n\n');
    finalSystemInstruction = [
      finalSystemInstruction,
      '系统已通过分段检索从挂载的知识库中提取出最相关的片段。请优先基于这些片段回答问题，并在引用处标明片段编号（如 [S1]）；如片段中未涵盖，请明确区分哪些内容来自外部工具或通用知识。',
      kbBlock,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  const harness = sanitizeAgentHarness(params.harness);
  if (harness.enabled) {
    const contractLines: string[] = [];
    if (harness.playbookRules) {
      contractLines.push(`【长期准则 / Playbook】\n${harness.playbookRules}`);
    }
    if (harness.requireCitation) {
      contractLines.push(
        '【证据约束】关键事实与数据必须注明来源（如知识库片段编号 [S1] 或网页来源）；若缺乏可靠依据，必须明确声明不确定，禁止编造。'
      );
    }
    if (harness.mustIncludeKeywords.length > 0) {
      contractLines.push(
        `【必含要素】最终回答中请确保涵盖以下要点/术语：${harness.mustIncludeKeywords.join('、')}。`
      );
    }
    if (harness.blockedKeywords.length > 0) {
      contractLines.push(
        `【禁止输出】严禁在最终回答中出现以下词汇或表述：${harness.blockedKeywords.join('、')}。`
      );
    }
    if (contractLines.length > 0) {
      finalSystemInstruction = [finalSystemInstruction, ...contractLines]
        .filter(Boolean)
        .join('\n\n');
    }
  }

  const enabledTools = Array.isArray(params.enabledTools)
    ? Array.from(
        new Set(
          params.enabledTools.filter(
            (t): t is string => typeof t === 'string' && ALLOWED_TOOLS.has(t)
          )
        )
      )
    : [];

  const customTools = sanitizeCustomTools(params.customTools);
  const customToolMap = new Map<string, SanitizedCustomTool>(
    customTools.map((t) => [t.fnName, t])
  );

  const sdkTools: Array<Record<string, unknown>> = [];
  for (const toolId of enabledTools) {
    if (toolId === 'google_search') sdkTools.push({ type: 'google_search' });
    else if (toolId === 'url_context') sdkTools.push({ type: 'url_context' });
    else if (FUNCTION_DECLARATIONS[toolId]) sdkTools.push(FUNCTION_DECLARATIONS[toolId]);
  }
  for (const ct of customTools) {
    sdkTools.push(buildCustomToolDeclaration(ct));
  }

  const turnInput: Array<Record<string, unknown>> = [];
  for (const msg of historyItems) {
    if (msg.role === 'user') {
      turnInput.push({
        type: 'user_input',
        content: [{ type: 'text', text: msg.content.slice(0, 8000) }],
      });
    } else if (msg.role === 'assistant') {
      turnInput.push({
        type: 'model_output',
        content: [{ type: 'text', text: msg.content.slice(0, 12000) }],
      });
    }
  }
  turnInput.push({
    type: 'user_input',
    content: buildUserContentBlocks(params.prompt, params.attachments),
  });

  return {
    model,
    thinkingLevel,
    finalSystemInstruction,
    sdkTools,
    customToolMap,
    knowledgeCitations,
    turnInput,
    harness,
  };
}

function writeSse(res: Response, event: string, data: unknown) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function initSseHeaders(res: Response) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
}

async function executeAgentLoop(
  params: AgentExecutionParams,
  callbacks?: {
    onDelta?: (text: string) => void;
    onTrace?: (step: TraceStep) => void;
    onCitation?: (citation: CitationItem) => void;
    onKnowledgeCitations?: (items: RetrievedChunk[]) => void;
  }
): Promise<AgentExecutionResult> {
  const startedAt = Date.now();
  const {
    model,
    thinkingLevel,
    finalSystemInstruction,
    sdkTools,
    customToolMap,
    knowledgeCitations,
    turnInput,
    harness,
  } = normalizeAgentConfig(params);

  const traceSteps: TraceStep[] = [];
  const citationsMap = new Map<string, CitationItem>();
  const toolsUsedSet = new Set<string>();
  let toolCallCount = 0;
  let accumulatedText = '';

  const pushTrace = (step: TraceStep) => {
    if (traceSteps.length < 40) {
      traceSteps.push(step);
      callbacks?.onTrace?.(step);
    }
  };

  if (knowledgeCitations.length > 0) {
    callbacks?.onKnowledgeCitations?.(knowledgeCitations);
    pushTrace({
      kind: 'thought',
      title: `知识库分段检索 · 命中 ${knowledgeCitations.length} 段`,
      detail: knowledgeCitations
        .map(
          (k) =>
            `[${k.snippetId}] 《${k.docTitle}》§${k.heading} (得分 ${k.score}${k.matchedTerms.length ? ` · 词: ${k.matchedTerms.join('/')}` : ''})`
        )
        .join('\n'),
    });
  }

  const pushCitation = (url: string, title: string) => {
    if (!url.startsWith('http') || citationsMap.has(url) || citationsMap.size >= 20) return;
    const item = { url, title: title.trim().slice(0, 120) || url };
    citationsMap.set(url, item);
    callbacks?.onCitation?.(item);
  };

  const MAX_ROUNDS = harness.enabled ? harness.maxToolRounds : 4;
  const MAX_TOTAL_TOOL_CALLS = harness.enabled ? harness.maxToolCalls : 16;
  const TIMEOUT_MS = harness.enabled ? harness.timeoutSeconds * 1000 : 120_000;
  const seenCallSignatures = new Set<string>();
  let currentInput: Array<Record<string, unknown>> = turnInput;
  const useStream = Boolean(callbacks?.onDelta || callbacks?.onTrace);

  if (harness.enabled) {
    const activeFlags: string[] = [
      `最多 ${MAX_ROUNDS} 轮`,
      `工具上限 ${MAX_TOTAL_TOOL_CALLS} 次`,
      `超时 ${harness.timeoutSeconds}s`,
    ];
    if (harness.blockDuplicateCalls) activeFlags.push('防死循环');
    if (harness.toolRetryOnError) activeFlags.push('失败重试');
    if (harness.requireCitation) activeFlags.push('强制引用');
    if (harness.verifyEnabled) activeFlags.push('核验闭环');
    if (harness.autoReviseOnFail) activeFlags.push('自动修订');
    pushTrace({
      kind: 'thought',
      title: 'Harness 运行时护栏已启用',
      detail: activeFlags.join(' · '),
    });
  }

  for (let round = 0; round < MAX_ROUNDS; round++) {
    if (Date.now() - startedAt > TIMEOUT_MS) {
      pushTrace({
        kind: 'thought',
        title: `Harness 超时熔断 · ${harness.timeoutSeconds}s`,
        detail: '已达到单次运行最大时长预算，提前结束循环并返回当前结果。',
      });
      break;
    }
    const requestPayload: Record<string, unknown> = {
      model,
      input: currentInput,
      store: false,
      generation_config: {
        thinking_level: thinkingLevel,
      },
    };
    if (finalSystemInstruction) {
      requestPayload.system_instruction = finalSystemInstruction;
    }
    if (sdkTools.length > 0) {
      requestPayload.tools = sdkTools;
    }

    let steps: Array<Record<string, unknown>> = [];
    let roundText = '';

    if (useStream) {
      requestPayload.stream = true;
      const stream = (await ai.interactions.create(
        requestPayload as never
      )) as unknown as AsyncIterable<Record<string, unknown>>;

      const stepDrafts = new Map<number, Record<string, unknown>>();
      const thoughtBuffer = new Map<number, string>();

      for await (const event of stream) {
        const eventType = typeof event.event_type === 'string' ? event.event_type : '';

        if (eventType === 'step.delta') {
          const delta = event.delta as Record<string, unknown> | undefined;
          const idx = typeof event.step_index === 'number' ? event.step_index : -1;
          if (delta?.type === 'text' && typeof delta.text === 'string' && delta.text) {
            roundText += delta.text;
            accumulatedText += delta.text;
            callbacks?.onDelta?.(delta.text);
          } else if (delta?.type === 'thought_summary' && typeof delta.text === 'string' && idx >= 0) {
            thoughtBuffer.set(idx, (thoughtBuffer.get(idx) || '') + delta.text);
          }
        } else if (eventType === 'step.stop') {
          const idx = typeof event.step_index === 'number' ? event.step_index : -1;
          const stepObj = event.step as Record<string, unknown> | undefined;
          if (stepObj) {
            if (idx >= 0) stepDrafts.set(idx, stepObj);
            else steps.push(stepObj);
          }
          if (idx >= 0 && thoughtBuffer.has(idx)) {
            const tb = (thoughtBuffer.get(idx) || '').trim();
            if (tb) pushTrace({ kind: 'thought', title: '推理思考', detail: truncateStr(tb, 1200) });
            thoughtBuffer.delete(idx);
          }
        } else if (eventType === 'interaction.completed') {
          const completed = event.interaction as Record<string, unknown> | undefined;
          if (completed && Array.isArray(completed.steps)) {
            steps = completed.steps as Array<Record<string, unknown>>;
          }
        }
      }

      if (steps.length === 0 && stepDrafts.size > 0) {
        steps = Array.from(stepDrafts.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([, v]) => v);
      }
    } else {
      const interaction = await ai.interactions.create(requestPayload as never);
      steps = Array.isArray(interaction.steps) ? (interaction.steps as Array<Record<string, unknown>>) : [];
      if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
        roundText = interaction.output_text;
      }
    }

    const pendingCalls: Array<{
      id: string;
      name: string;
      arguments: Record<string, unknown>;
    }> = [];

    for (const step of steps) {
      const stepType = typeof step.type === 'string' ? step.type : '';

      if (stepType === 'thought') {
        const summary = Array.isArray(step.summary) ? step.summary : [];
        const thoughtText = summary
          .filter(
            (c): c is { type: string; text: string } =>
              Boolean(
                c &&
                  typeof c === 'object' &&
                  (c as { type?: unknown }).type === 'text' &&
                  typeof (c as { text?: unknown }).text === 'string'
              )
          )
          .map((c) => c.text)
          .join('')
          .trim();
        if (thoughtText) {
          const alreadyLogged = traceSteps.some(
            (t) => t.kind === 'thought' && t.detail === truncateStr(thoughtText, 1200)
          );
          if (!alreadyLogged) {
            pushTrace({
              kind: 'thought',
              title: '推理思考',
              detail: truncateStr(thoughtText, 1200),
            });
          }
        }
      } else if (stepType === 'google_search_call') {
        toolsUsedSet.add('google_search');
        toolCallCount++;
        pushTrace({
          kind: 'search',
          title: 'Google 搜索调用',
          detail: truncateStr(step.arguments ?? step, 600),
        });
      } else if (stepType === 'url_context_call') {
        toolsUsedSet.add('url_context');
        toolCallCount++;
        pushTrace({
          kind: 'url',
          title: '网页上下文读取',
          detail: truncateStr(step.arguments ?? step, 600),
        });
      } else if (stepType === 'function_call') {
        const callId =
          typeof step.id === 'string' ? step.id : `call_${Date.now()}_${pendingCalls.length}`;
        const fnName = typeof step.name === 'string' ? step.name : 'unknown';
        const fnArgs =
          step.arguments && typeof step.arguments === 'object' && !Array.isArray(step.arguments)
            ? (step.arguments as Record<string, unknown>)
            : {};
        toolsUsedSet.add(fnName);
        toolCallCount++;
        pendingCalls.push({ id: callId, name: fnName, arguments: fnArgs });
        pushTrace({
          kind: 'tool_call',
          title: `调用工具 · ${fnName}`,
          detail: truncateStr(fnArgs, 800),
        });
      } else if (stepType === 'model_output') {
        const contentBlocks = Array.isArray(step.content) ? step.content : [];
        for (const block of contentBlocks as Array<Record<string, unknown>>) {
          if (block.type === 'text') {
            const annotations = Array.isArray(block.annotations) ? block.annotations : [];
            for (const ann of annotations as Array<Record<string, unknown>>) {
              if (ann.type === 'url_citation' && typeof ann.url === 'string') {
                pushCitation(
                  ann.url,
                  typeof ann.title === 'string' ? ann.title : ann.url
                );
              }
            }
          }
        }
      }
    }

    if (pendingCalls.length > 0 && round < MAX_ROUNDS - 1) {
      if (toolCallCount > MAX_TOTAL_TOOL_CALLS) {
        pushTrace({
          kind: 'thought',
          title: `Harness 工具调用熔断 · 上限 ${MAX_TOTAL_TOOL_CALLS} 次`,
          detail: '本次运行工具调用次数已达到预算上限，跳过剩余工具调用。',
        });
        break;
      }
      const resultSteps = await Promise.all(
        pendingCalls.map(async (call) => {
          const sortedArgs = JSON.stringify(call.arguments, Object.keys(call.arguments).sort());
          const sig = `${call.name}::${sortedArgs}`;
          if (harness.enabled && harness.blockDuplicateCalls && seenCallSignatures.has(sig)) {
            pushTrace({
              kind: 'thought',
              title: `Harness 防死循环拦截 · ${call.name}`,
              detail: '检测到完全相同的工具参数被重复调用，已阻止执行并提示模型换用新思路或直接总结。',
            });
            return {
              type: 'function_result',
              call_id: call.id,
              name: call.name,
              result: JSON.stringify({
                blocked_by_harness: true,
                reason: '检测到重复的工具调用与相同参数。请基于已有结果直接作答，或调整参数后再调用。',
              }),
            };
          }
          seenCallSignatures.add(sig);

          const customDef = customToolMap.get(call.name);
          let toolOutput = customDef
            ? await executeCustomWebhookTool(customDef, call.arguments)
            : executeServerTool(call.name, call.arguments);

          const hasErr =
            toolOutput &&
            typeof toolOutput === 'object' &&
            'error' in (toolOutput as Record<string, unknown>) &&
            Boolean((toolOutput as Record<string, unknown>).error);

          if (hasErr && harness.enabled && harness.toolRetryOnError) {
            pushTrace({
              kind: 'thought',
              title: `Harness 工具失败重试 · ${call.name}`,
              detail: '首次调用返回错误，正在自动执行 1 次容错重试。',
            });
            toolOutput = customDef
              ? await executeCustomWebhookTool(customDef, call.arguments)
              : executeServerTool(call.name, call.arguments);
          }

          pushTrace({
            kind: 'tool_result',
            title: customDef ? `Webhook 返回 · ${customDef.name}` : `工具返回 · ${call.name}`,
            detail: truncateStr(toolOutput, 1000),
          });
          return {
            type: 'function_result',
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(toolOutput),
          };
        })
      );
      if (accumulatedText && !accumulatedText.endsWith('\n')) {
        accumulatedText += '\n\n';
        callbacks?.onDelta?.('\n\n');
      }
      currentInput = [...currentInput, ...steps, ...resultSteps];
      continue;
    }

    if (!useStream) {
      if (roundText.trim()) {
        accumulatedText = roundText;
      } else {
        const collected: string[] = [];
        for (const step of steps) {
          if (step.type === 'model_output' && Array.isArray(step.content)) {
            for (const block of step.content as Array<Record<string, unknown>>) {
              if (block.type === 'text' && typeof block.text === 'string') {
                collected.push(block.text);
              }
            }
          }
        }
        accumulatedText = collected.join('\n').trim();
      }
    } else if (!accumulatedText.trim()) {
      const collected: string[] = [];
      for (const step of steps) {
        if (step.type === 'model_output' && Array.isArray(step.content)) {
          for (const block of step.content as Array<Record<string, unknown>>) {
            if (block.type === 'text' && typeof block.text === 'string') {
              collected.push(block.text);
            }
          }
        }
      }
      const fallbackText = collected.join('\n').trim();
      if (fallbackText) {
        accumulatedText = fallbackText;
        callbacks?.onDelta?.(fallbackText);
      }
    }
    break;
  }

  let finalOutput =
    accumulatedText.trim() ||
    'Agent 已完成工具执行，但未返回文本内容，请尝试更明确地描述你的问题。';

  if (harness.enabled && accumulatedText.trim()) {
    const checkLocalRules = (text: string): string[] => {
      const issues: string[] = [];
      const lower = text.toLowerCase();
      for (const kw of harness.mustIncludeKeywords) {
        if (!lower.includes(kw.toLowerCase())) {
          issues.push(`缺失必含关键词「${kw}」`);
        }
      }
      for (const bw of harness.blockedKeywords) {
        if (lower.includes(bw.toLowerCase())) {
          issues.push(`触发屏蔽词「${bw}」`);
        }
      }
      if (harness.requireCitation && knowledgeCitations.length > 0) {
        const hasRef = /\[S\d+\]|来源|引用|《/.test(text);
        if (!hasRef) issues.push('已命中知识库片段但回复中未标注引用来源');
      }
      return issues;
    };

    const runAiEval = async (text: string): Promise<{ note: string; passed: boolean | null }> => {
      try {
        const evalRes = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          store: false,
          system_instruction:
            '你是严格的 AI 输出校验器（Harness Evaluator）。请根据校验标准对回答进行评估，仅返回纯 JSON：{"passed":true或false,"score":0-100整数,"note":"不超过60字的简明核验结论"}。',
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text: `校验标准：${harness.verifyCriteria}\n\n用户问题：${params.prompt.slice(0, 1000)}\n\n待核验回答：${text.slice(0, 3500)}`,
                },
              ],
            },
          ],
          generation_config: { thinking_level: 'minimal' },
        } as never);
        const evalObj = evalRes as unknown as Record<string, unknown>;
        const evalSteps = Array.isArray(evalObj.steps)
          ? (evalObj.steps as Array<Record<string, unknown>>)
          : [];
        const rawEvalText = evalSteps
          .flatMap((st) => (st.type === 'model_output' && Array.isArray(st.content) ? st.content : []))
          .map((bl) => {
            const b = bl as Record<string, unknown>;
            return b.type === 'text' && typeof b.text === 'string' ? b.text : '';
          })
          .join('');
        const matchJson = rawEvalText.match(/\{[\s\S]*\}/);
        if (matchJson) {
          const parsed = JSON.parse(matchJson[0]) as Record<string, unknown>;
          const ok = Boolean(parsed.passed);
          const sc = typeof parsed.score === 'number' ? Math.round(parsed.score) : ok ? 90 : 50;
          const nt = typeof parsed.note === 'string' ? parsed.note.trim() : '';
          return {
            note: `AI 核验：${ok ? '通过' : '未通过'} (${sc}分)${nt ? ` · ${nt}` : ''}`,
            passed: ok,
          };
        }
        return { note: '', passed: null };
      } catch {
        return { note: 'AI 核验：模型暂不可用，已完成本地硬规则校验', passed: null };
      }
    };

    const ruleIssues = checkLocalRules(finalOutput);
    let evalNote = '';
    if (harness.verifyEnabled && Date.now() - startedAt < TIMEOUT_MS) {
      const ev = await runAiEval(finalOutput);
      evalNote = ev.note;
      if (ev.passed === false) ruleIssues.push('AI 核验未通过');
    }

    let finalIssues = ruleIssues;
    let finalEvalNote = evalNote;
    let revisedOnce = false;

    if (ruleIssues.length > 0 && harness.autoReviseOnFail && Date.now() - startedAt < TIMEOUT_MS) {
      try {
        const feedbackLines = [...ruleIssues];
        if (evalNote) feedbackLines.push(evalNote);
        if (knowledgeCitations.length > 0 && harness.requireCitation) {
          const refs = knowledgeCitations
            .slice(0, 6)
            .map((c, idx) => `[S${idx + 1}] ${c.docTitle}`)
            .join('；');
          feedbackLines.push(`可用知识库引用编号：${refs}`);
        }
        const revisePrompt = [
          '你之前的初稿未通过 Harness 校验门。请严格根据以下反馈意见直接输出修订后的完整最终回答（不要解释修订过程，不要出现元话语）。',
          '',
          `【原始用户问题】\n${params.prompt.slice(0, 1500)}`,
          '',
          `【初稿回答】\n${finalOutput.slice(0, 4500)}`,
          '',
          `【待修复问题】\n- ${feedbackLines.join('\n- ')}`,
          harness.mustIncludeKeywords.length > 0
            ? `【必须包含的关键词】${harness.mustIncludeKeywords.join('、')}`
            : '',
          harness.blockedKeywords.length > 0
            ? `【严禁出现的屏蔽词】${harness.blockedKeywords.join('、')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n');

        const revRes = await ai.interactions.create({
          model,
          store: false,
          ...(finalSystemInstruction ? { system_instruction: finalSystemInstruction } : {}),
          input: [
            {
              type: 'user_input',
              content: [{ type: 'text', text: revisePrompt }],
            },
          ],
          generation_config: { thinking_level: thinkingLevel },
        } as never);
        const revObj = revRes as unknown as Record<string, unknown>;
        const revSteps = Array.isArray(revObj.steps)
          ? (revObj.steps as Array<Record<string, unknown>>)
          : [];
        const revisedText = revSteps
          .flatMap((st) => (st.type === 'model_output' && Array.isArray(st.content) ? st.content : []))
          .map((bl) => {
            const b = bl as Record<string, unknown>;
            return b.type === 'text' && typeof b.text === 'string' ? b.text : '';
          })
          .join('')
          .trim();

        if (revisedText) {
          revisedOnce = true;
          finalOutput = revisedText;
          pushTrace({
            kind: 'thought',
            title: 'Harness 自动修订闭环 · 已按反馈重答',
            detail: `初稿问题：${ruleIssues.join('；')}\n已自动带反馈修订 1 次并替换为修订版输出。`,
          });
          finalIssues = checkLocalRules(finalOutput);
          if (harness.verifyEnabled && Date.now() - startedAt < TIMEOUT_MS) {
            const revEv = await runAiEval(finalOutput);
            finalEvalNote = revEv.note;
            if (revEv.passed === false) finalIssues.push('AI 核验仍未通过');
          }
        }
      } catch {
        pushTrace({
          kind: 'thought',
          title: 'Harness 自动修订闭环 · 跳过',
          detail: '修订调用失败，已保留初稿回答。',
        });
      }
    }

    if (
      finalIssues.length > 0 ||
      finalEvalNote ||
      revisedOnce ||
      harness.mustIncludeKeywords.length > 0 ||
      harness.blockedKeywords.length > 0 ||
      harness.requireCitation
    ) {
      const passedAll = finalIssues.length === 0;
      const lines: string[] = [];
      if (revisedOnce) lines.push('复核对象：自动修订版回答');
      if (finalEvalNote) lines.push(finalEvalNote);
      if (finalIssues.length > 0) lines.push(`发现问题：${finalIssues.join('；')}`);
      else lines.push('所有本地硬规则（引用/必含词/屏蔽词）检查通过。');
      pushTrace({
        kind: 'thought',
        title: passedAll ? 'Harness 校验门 · 通过' : 'Harness 校验门 · 需关注',
        detail: lines.join('\n'),
      });
    }
  }

  return {
    outputText: finalOutput,
    model,
    thinkingLevel,
    latencyMs: Date.now() - startedAt,
    traceSteps: traceSteps.slice(0, 40),
    citations: Array.from(citationsMap.values()).slice(0, 20),
    knowledgeCitations,
    toolsUsed: Array.from(toolsUsedSet),
    toolCallCount,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.post('/api/tools/test', (req, res) => {
    const body = req.body as { toolName?: unknown; args?: unknown };
    const toolName = typeof body?.toolName === 'string' ? body.toolName : '';
    if (!Object.prototype.hasOwnProperty.call(FUNCTION_DECLARATIONS, toolName)) {
      res.status(400).json({ error: `不支持的测试工具: ${toolName}` });
      return;
    }
    const args =
      body?.args && typeof body.args === 'object' && !Array.isArray(body.args)
        ? (body.args as Record<string, unknown>)
        : {};
    const started = Date.now();
    const output = executeServerTool(toolName, args);
    res.json({ toolName, output, latencyMs: Date.now() - started });
  });

  // Live test runner for user-defined HTTP/Webhook tools
  app.post('/api/tools/webhook/test', async (req, res) => {
    try {
      const body = req.body as { tool?: unknown; args?: unknown };
      const sanitizedList = sanitizeCustomTools(body?.tool ? [body.tool] : []);
      if (sanitizedList.length === 0) {
        res.status(400).json({ error: '无效的 Webhook 工具配置，请填写有效的 http/https 地址。' });
        return;
      }
      const args =
        body?.args && typeof body.args === 'object' && !Array.isArray(body.args)
          ? (body.args as Record<string, unknown>)
          : {};
      const started = Date.now();
      const output = await executeCustomWebhookTool(sanitizedList[0], args);
      res.json({
        toolName: sanitizedList[0].name,
        output,
        latencyMs: Date.now() - started,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '测试 Webhook 工具失败',
      });
    }
  });

  // Non-streaming single-agent run
  app.post('/api/agent/run', async (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        res.status(400).json({ error: '请输入要发送给 Agent 的指令或问题。' });
        return;
      }
      if (prompt.length > 15000) {
        res.status(400).json({ error: '输入内容过长（最多 15000 字符）。' });
        return;
      }
      const result = await executeAgentLoop({
        model: body.model,
        thinkingLevel: body.thinkingLevel,
        systemInstruction: body.systemInstruction,
        enabledTools: body.enabledTools,
        customTools: body.customTools,
        knowledgeDocs: body.knowledgeDocs,
        history: body.history,
        attachments: body.attachments,
        prompt,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatGeminiError(err);
      console.error('[Agent Run Error]', err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // True SSE streaming single-agent run
  app.post('/api/agent/stream', async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: '请输入要发送给 Agent 的指令或问题。' });
      return;
    }
    if (prompt.length > 15000) {
      res.status(400).json({ error: '输入内容过长（最多 15000 字符）。' });
      return;
    }

    initSseHeaders(res);
    try {
      const result = await executeAgentLoop(
        {
          model: body.model,
          thinkingLevel: body.thinkingLevel,
          systemInstruction: body.systemInstruction,
          enabledTools: body.enabledTools,
          customTools: body.customTools,
          knowledgeDocs: body.knowledgeDocs,
          history: body.history,
          attachments: body.attachments,
          harness: body.harness,
          prompt,
        },
        {
          onDelta: (text) => writeSse(res, 'delta', { text }),
          onTrace: (step) => writeSse(res, 'trace', { step }),
          onCitation: (citation) => writeSse(res, 'citation', { citation }),
          onKnowledgeCitations: (items) => writeSse(res, 'knowledge_citations', { items }),
        }
      );
      writeSse(res, 'done', result);
    } catch (err) {
      const formatted = formatGeminiError(err);
      console.error('[Agent Stream Error]', err);
      writeSse(res, 'error', { message: formatted.message });
    } finally {
      res.end();
    }
  });

  // Multi-Agent Collaboration Workflow runner (SSE) — supports serial, parallel DAG waves, branch conditions, cancel & retry
  app.post('/api/workflow/run', async (req, res) => {
    const startedAt = Date.now();
    const body = req.body as {
      input?: unknown;
      steps?: unknown;
      edges?: unknown;
      startStepIndex?: unknown;
      initialPrevOutput?: unknown;
      initialOutputsByStepId?: unknown;
    };
    const userInput = typeof body?.input === 'string' ? body.input.trim() : '';
    if (!userInput) {
      res.status(400).json({ error: '请输入要交给工作流执行的初始任务。' });
      return;
    }
    if (userInput.length > 12000) {
      res.status(400).json({ error: '任务输入过长（最多 12000 字符）。' });
      return;
    }

    const rawSteps = Array.isArray(body?.steps) ? body.steps.slice(0, 8) : [];
    if (rawSteps.length === 0) {
      res.status(400).json({ error: '工作流至少需要配置 1 个执行步骤。' });
      return;
    }

    const normalizedSteps = rawSteps.map((raw, idx) => {
      const s = (raw || {}) as Record<string, unknown>;
      const id =
        typeof s.id === 'string' && s.id.trim()
          ? s.id.trim().slice(0, 64)
          : `step_idx_${idx}`;
      const label =
        typeof s.label === 'string' && s.label.trim() ? s.label.trim() : `步骤 ${idx + 1}`;
      const agentName = typeof s.agentName === 'string' ? s.agentName : 'Agent';
      return {
        idx,
        id,
        label,
        agentName,
        raw: s,
      };
    });

    const hasExplicitEdges = Array.isArray(body?.edges);
    const graphSteps: WorkflowStep[] = normalizedSteps.map((ns) => ({
      id: ns.id,
      agentId: '',
      label: ns.label,
      instructionTemplate:
        typeof ns.raw.instructionTemplate === 'string' ? ns.raw.instructionTemplate : '',
    }));
    const rawEdges = hasExplicitEdges ? (body.edges as WorkflowEdge[]).slice(0, 24) : undefined;
    const dagEdges = deriveWorkflowEdges(graphSteps, rawEdges);
    const dagCheck = validateDag(graphSteps, dagEdges);

    if (!dagCheck.valid) {
      res.status(400).json({ error: dagCheck.cycleError || '工作流连线存在闭环错误。' });
      return;
    }

    const totalToolsUsed = new Set<string>();
    let totalToolCalls = 0;
    let totalCitations = 0;

    initSseHeaders(res);
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    // Legacy sequential fallback when edges are absent and no initialOutputsByStepId map passed
    const useDagMode =
      hasExplicitEdges ||
      (body?.initialOutputsByStepId && typeof body.initialOutputsByStepId === 'object');

    try {
      if (!useDagMode) {
        const startStepIndex =
          typeof body?.startStepIndex === 'number' &&
          Number.isInteger(body.startStepIndex) &&
          body.startStepIndex >= 0 &&
          body.startStepIndex < normalizedSteps.length
            ? body.startStepIndex
            : 0;

        let previousOutput =
          typeof body?.initialPrevOutput === 'string' ? body.initialPrevOutput.slice(0, 15000) : '';

        for (let i = startStepIndex; i < normalizedSteps.length; i++) {
          if (clientClosed) break;
          const ns = normalizedSteps[i];
          const s = ns.raw;
          const template =
            typeof s.instructionTemplate === 'string' && s.instructionTemplate.trim()
              ? s.instructionTemplate
              : i === 0
                ? '{{input}}'
                : '原始任务：\n{{input}}\n\n请基于上一阶段的输出继续推进：\n{{prev}}';

          const stepPrompt = template
            .replace(/\{\{input\}\}/g, userInput)
            .replace(/\{\{prev\}\}/g, previousOutput || '（无上一阶段输出）')
            .slice(0, 15000);

          writeSse(res, 'step.start', {
            stepIndex: i,
            stepId: ns.id,
            label: ns.label,
            agentName: ns.agentName,
            promptPreview: truncateStr(stepPrompt, 300),
            parallelCount: 1,
          });

          const stepResult = await executeAgentLoop(
            {
              model: s.model,
              thinkingLevel: s.thinkingLevel,
              systemInstruction: s.systemInstruction,
              enabledTools: s.enabledTools,
              customTools: s.customTools,
              knowledgeDocs: s.knowledgeDocs,
              prompt: stepPrompt,
            },
            {
              onDelta: (text) => {
                if (!clientClosed) writeSse(res, 'step.delta', { stepIndex: i, stepId: ns.id, text });
              },
              onTrace: (step) => {
                if (!clientClosed) writeSse(res, 'step.trace', { stepIndex: i, stepId: ns.id, step });
              },
              onCitation: (citation) => {
                if (!clientClosed) {
                  writeSse(res, 'step.citation', { stepIndex: i, stepId: ns.id, citation });
                }
              },
            }
          );

          if (clientClosed) break;

          previousOutput = stepResult.outputText;
          for (const t of stepResult.toolsUsed) totalToolsUsed.add(t);
          totalToolCalls += stepResult.toolCallCount;
          totalCitations += stepResult.citations.length;

          writeSse(res, 'step.complete', {
            stepIndex: i,
            stepId: ns.id,
            label: ns.label,
            agentName: ns.agentName,
            outputText: stepResult.outputText,
            latencyMs: stepResult.latencyMs,
            toolCallCount: stepResult.toolCallCount,
            citations: stepResult.citations,
            traceSteps: stepResult.traceSteps,
          });
        }

        if (!clientClosed) {
          writeSse(res, 'workflow.complete', {
            finalOutput: previousOutput,
            totalLatencyMs: Date.now() - startedAt,
            toolsUsed: Array.from(totalToolsUsed),
            totalToolCalls,
            totalCitations,
          });
        }
        return;
      }

      // DAG Wave Execution Mode (parallel branches + conditional routing + partial retry)
      const stepById = new Map(normalizedSteps.map((ns) => [ns.id, ns]));
      const incomingById = dagCheck.incomingByStepId;
      const outgoingById = dagCheck.outgoingByStepId;

      const prefilledOutputs = new Map<string, string>();
      if (body?.initialOutputsByStepId && typeof body.initialOutputsByStepId === 'object') {
        for (const [k, v] of Object.entries(body.initialOutputsByStepId as Record<string, unknown>)) {
          if (stepById.has(k) && typeof v === 'string') {
            prefilledOutputs.set(k, v.slice(0, 15000));
          }
        }
      }

      const resolvedStatus = new Map<string, 'done' | 'skipped'>();
      const outputByStepId = new Map<string, string>();
      const edgeStatus = new Map<string, 'matched' | 'skipped'>();
      const completedOrder: string[] = [];

      const remaining = new Set(normalizedSteps.map((ns) => ns.id));

      while (remaining.size > 0) {
        if (clientClosed) break;

        // Collect all nodes whose incoming edges are all resolved
        const readyIds: string[] = [];
        for (const stepId of remaining) {
          const incoming = incomingById.get(stepId) || [];
          const allParentsResolved = incoming.every((e) => resolvedStatus.has(e.fromStepId));
          if (allParentsResolved) readyIds.push(stepId);
        }

        if (readyIds.length === 0) break;

        const toRunIds: string[] = [];

        for (const stepId of readyIds) {
          const ns = stepById.get(stepId)!;
          const incoming = incomingById.get(stepId) || [];

          // Reuse cached output on partial retry
          if (prefilledOutputs.has(stepId)) {
            const cachedOutput = prefilledOutputs.get(stepId)!;
            outputByStepId.set(stepId, cachedOutput);
            resolvedStatus.set(stepId, 'done');
            completedOrder.push(stepId);
            remaining.delete(stepId);
            const outEdges = outgoingById.get(stepId) || [];
            const evalMap = await evaluateOutgoingEdges(outEdges, cachedOutput, userInput);
            for (const outEdge of outEdges) {
              const ev = evalMap.get(outEdge.id) || { matched: true, aiJudged: false };
              edgeStatus.set(outEdge.id, ev.matched ? 'matched' : 'skipped');
              writeSse(res, 'edge.status', {
                edgeId: outEdge.id,
                fromStepId: outEdge.fromStepId,
                toStepId: outEdge.toStepId,
                status: ev.matched ? 'matched' : 'skipped',
                aiJudged: ev.aiJudged,
                ...(typeof ev.confidence === 'number' ? { confidence: ev.confidence } : {}),
                ...(ev.reason ? { reason: ev.reason } : {}),
              });
            }
            continue;
          }

          if (incoming.length > 0) {
            const matchedEdges = incoming.filter((e) => edgeStatus.get(e.id) === 'matched');
            if (matchedEdges.length === 0) {
              resolvedStatus.set(stepId, 'skipped');
              remaining.delete(stepId);
              writeSse(res, 'step.skipped', {
                stepIndex: ns.idx,
                stepId: ns.id,
                label: ns.label,
                agentName: ns.agentName,
                reason: '前置分支条件未命中或上游已跳过',
              });
              for (const outEdge of outgoingById.get(stepId) || []) {
                edgeStatus.set(outEdge.id, 'skipped');
                writeSse(res, 'edge.status', {
                  edgeId: outEdge.id,
                  fromStepId: outEdge.fromStepId,
                  toStepId: outEdge.toStepId,
                  status: 'skipped',
                });
              }
              continue;
            }
          }

          toRunIds.push(stepId);
        }

        if (toRunIds.length === 0) continue;

        let waveError: { stepIndex: number; stepId: string; message: string } | null = null;
        const parallelCount = toRunIds.length;

        await Promise.all(
          toRunIds.map(async (stepId) => {
            if (clientClosed) return;
            const ns = stepById.get(stepId)!;
            const s = ns.raw;
            const incoming = incomingById.get(stepId) || [];
            const matchedParents = incoming
              .filter((e) => edgeStatus.get(e.id) === 'matched')
              .map((e) => stepById.get(e.fromStepId)!)
              .filter(Boolean);

            let prevOutput = '';
            if (matchedParents.length === 1) {
              prevOutput = outputByStepId.get(matchedParents[0].id) || '';
            } else if (matchedParents.length > 1) {
              prevOutput = matchedParents
                .map(
                  (p) =>
                    `【并行分支：${p.label}（${p.agentName}）】\n${outputByStepId.get(p.id) || ''}`
                )
                .join('\n\n---\n\n')
                .slice(0, 15000);
            }

            const template =
              typeof s.instructionTemplate === 'string' && s.instructionTemplate.trim()
                ? s.instructionTemplate
                : incoming.length === 0
                  ? '{{input}}'
                  : '原始任务：\n{{input}}\n\n请基于前置节点输出继续推进：\n{{prev}}';

            const stepPrompt = template
              .replace(/\{\{input\}\}/g, userInput)
              .replace(/\{\{prev\}\}/g, prevOutput || '（无前置节点输出）')
              .slice(0, 15000);

            writeSse(res, 'step.start', {
              stepIndex: ns.idx,
              stepId: ns.id,
              label: ns.label,
              agentName: ns.agentName,
              promptPreview: truncateStr(stepPrompt, 300),
              parallelCount,
            });

            try {
              const stepResult = await executeAgentLoop(
                {
                  model: s.model,
                  thinkingLevel: s.thinkingLevel,
                  systemInstruction: s.systemInstruction,
                  enabledTools: s.enabledTools,
                  customTools: s.customTools,
                  knowledgeDocs: s.knowledgeDocs,
                  prompt: stepPrompt,
                },
                {
                  onDelta: (text) => {
                    if (!clientClosed) {
                      writeSse(res, 'step.delta', { stepIndex: ns.idx, stepId: ns.id, text });
                    }
                  },
                  onTrace: (step) => {
                    if (!clientClosed) {
                      writeSse(res, 'step.trace', { stepIndex: ns.idx, stepId: ns.id, step });
                    }
                  },
                  onCitation: (citation) => {
                    if (!clientClosed) {
                      writeSse(res, 'step.citation', {
                        stepIndex: ns.idx,
                        stepId: ns.id,
                        citation,
                      });
                    }
                  },
                }
              );

              if (clientClosed) return;

              outputByStepId.set(stepId, stepResult.outputText);
              resolvedStatus.set(stepId, 'done');
              completedOrder.push(stepId);
              remaining.delete(stepId);
              for (const t of stepResult.toolsUsed) totalToolsUsed.add(t);
              totalToolCalls += stepResult.toolCallCount;
              totalCitations += stepResult.citations.length;

              writeSse(res, 'step.complete', {
                stepIndex: ns.idx,
                stepId: ns.id,
                label: ns.label,
                agentName: ns.agentName,
                outputText: stepResult.outputText,
                latencyMs: stepResult.latencyMs,
                toolCallCount: stepResult.toolCallCount,
                citations: stepResult.citations,
                traceSteps: stepResult.traceSteps,
              });

              const outEdges = outgoingById.get(stepId) || [];
              const evalMap = await evaluateOutgoingEdges(outEdges, stepResult.outputText, userInput);
              for (const outEdge of outEdges) {
                const ev = evalMap.get(outEdge.id) || { matched: true, aiJudged: false };
                edgeStatus.set(outEdge.id, ev.matched ? 'matched' : 'skipped');
                writeSse(res, 'edge.status', {
                  edgeId: outEdge.id,
                  fromStepId: outEdge.fromStepId,
                  toStepId: outEdge.toStepId,
                  status: ev.matched ? 'matched' : 'skipped',
                  aiJudged: ev.aiJudged,
                  ...(typeof ev.confidence === 'number' ? { confidence: ev.confidence } : {}),
                  ...(ev.reason ? { reason: ev.reason } : {}),
                });
              }
            } catch (stepErr) {
              if (clientClosed) return;
              const formatted = formatGeminiError(stepErr);
              remaining.delete(stepId);
              waveError = {
                stepIndex: ns.idx,
                stepId: ns.id,
                message: formatted.message,
              };
              writeSse(res, 'step.error', waveError);
            }
          })
        );

        if (waveError && !clientClosed) {
          writeSse(res, 'workflow.error', {
            message: `节点「${stepById.get((waveError as { stepId: string }).stepId)?.label || ''}」执行失败：${(waveError as { message: string }).message}`,
            stepIndex: (waveError as { stepIndex: number }).stepIndex,
            stepId: (waveError as { stepId: string }).stepId,
          });
          return;
        }
      }

      if (!clientClosed) {
        // Combine executed terminal (sink) nodes as final output
        const sinkIds = normalizedSteps
          .filter((ns) => (outgoingById.get(ns.id) || []).length === 0)
          .map((ns) => ns.id)
          .filter((id) => resolvedStatus.get(id) === 'done');

        let finalOutput = '';
        if (sinkIds.length === 1) {
          finalOutput = outputByStepId.get(sinkIds[0]) || '';
        } else if (sinkIds.length > 1) {
          finalOutput = sinkIds
            .map((id) => {
              const ns = stepById.get(id)!;
              return `### ${ns.label}（${ns.agentName}）\n\n${outputByStepId.get(id) || ''}`;
            })
            .join('\n\n---\n\n');
        } else if (completedOrder.length > 0) {
          finalOutput = outputByStepId.get(completedOrder[completedOrder.length - 1]) || '';
        }

        writeSse(res, 'workflow.complete', {
          finalOutput,
          totalLatencyMs: Date.now() - startedAt,
          toolsUsed: Array.from(totalToolsUsed),
          totalToolCalls,
          totalCitations,
        });
      }
    } catch (err) {
      if (!clientClosed) {
        const formatted = formatGeminiError(err);
        console.error('[Workflow Run Error]', err);
        writeSse(res, 'workflow.error', { message: formatted.message });
      }
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  // Real Gemini multimodal PDF / document parser for Knowledge Base uploads
  app.post('/api/knowledge/parse', async (req, res) => {
    try {
      const body = req.body as {
        fileName?: unknown;
        mimeType?: unknown;
        dataBase64?: unknown;
      };
      const fileName = typeof body?.fileName === 'string' ? body.fileName.slice(0, 120) : 'document.pdf';
      const mimeType = typeof body?.mimeType === 'string' ? body.mimeType : '';
      const dataBase64 = typeof body?.dataBase64 === 'string' ? body.dataBase64.trim() : '';

      if (!dataBase64) {
        res.status(400).json({ error: '文件内容为空，请重新选择文件。' });
        return;
      }
      if (mimeType !== 'application/pdf') {
        res.status(400).json({ error: `服务端文档解析当前支持 PDF 格式，收到: ${mimeType || '未知类型'}` });
        return;
      }
      if (dataBase64.length > 7_500_000) {
        res.status(400).json({ error: 'PDF 文件过大，请上传 5 MB 以内的文档。' });
        return;
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: [
          {
            type: 'document',
            mime_type: 'application/pdf',
            data: dataBase64,
          },
          {
            type: 'text',
            text: `请完整提取这份文档（${fileName}）的核心正文内容，整理为结构清晰的 Markdown（保留章节标题、列表和表格），不要添加无关寒暄或评论。如果内容很长，请尽量保留关键事实、数据、规则与结论。`,
          },
        ],
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const extracted = (interaction.output_text || '').trim();
      if (!extracted) {
        res.status(422).json({ error: '未能从该 PDF 中提取出可读文本，请确认文件未加密且包含文字或清晰扫描内容。' });
        return;
      }
      const truncated = extracted.length > 20000;
      res.json({
        content: truncated ? extracted.slice(0, 20000) : extracted,
        truncated,
        originalLength: extracted.length,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      console.error('[Knowledge Parse Error]', err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Real Gemini URL context extraction for Knowledge Base
  app.post('/api/knowledge/fetch-url', async (req, res) => {
    try {
      const body = req.body as { url?: unknown };
      const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
      if (!rawUrl || rawUrl.length > 2000) {
        res.status(400).json({ error: '请输入有效的网页链接（最多 2000 字符）。' });
        return;
      }

      let safeUrl: URL;
      try {
        safeUrl = validatePublicHttpUrl(rawUrl);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : '链接地址无效。' });
        return;
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        tools: [{ type: 'url_context' }],
        input: [
          {
            type: 'text',
            text: `请读取以下公开网页链接的正文内容：\n${safeUrl.toString()}\n\n输出格式要求（严格遵守）：\n第一行输出：TITLE: <简洁准确的网页标题，不超过 60 字>\n第二行留空\n从第三行开始，提取并整理该网页的核心正文为结构清晰的 Markdown（保留章节标题、列表、关键数据与表格，忽略导航栏、页脚、广告和无关寒暄）。`,
          },
        ],
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const rawOutput = (interaction.output_text || '').trim();
      if (!rawOutput) {
        res.status(422).json({
          error: '未能从该网页提取到有效正文，请确认链接可公开访问且不含登录墙。',
        });
        return;
      }

      let title = safeUrl.hostname;
      let content = rawOutput;
      const lines = rawOutput.split(/\r?\n/);
      if (lines[0]?.toUpperCase().startsWith('TITLE:')) {
        const extractedTitle = lines[0].slice(6).trim().slice(0, 120);
        if (extractedTitle) title = extractedTitle;
        content = lines.slice(1).join('\n').trim();
      }
      if (!content) content = rawOutput;

      const headerNote = `> 来源链接：${safeUrl.toString()}\n\n`;
      const fullContent = `${headerNote}${content}`;
      const truncated = fullContent.length > 20000;
      res.json({
        title,
        content: truncated ? fullContent.slice(0, 20000) : fullContent,
        truncated,
        sourceUrl: safeUrl.toString(),
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      console.error('[Knowledge Fetch URL Error]', err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  async function judgeEvalCaseWithAi(params: {
    prompt: string;
    actualOutput: string;
    judgeCriteria: string;
    expectedKeywords: string[];
  }): Promise<{
    aiOk: boolean;
    judgePass: boolean;
    judgeScore: number;
    confidence: number;
    reason: string;
  }> {
    const { prompt, actualOutput, judgeCriteria, expectedKeywords } = params;
    const trimmedOutput = actualOutput.trim();
    if (!trimmedOutput) {
      return {
        aiOk: true,
        judgePass: false,
        judgeScore: 0,
        confidence: 100,
        reason: '[AI Judge] 回答内容为空，未通过评测。',
      };
    }

    try {
      const criterionText = judgeCriteria.trim()
        ? judgeCriteria.trim().slice(0, 600)
        : '准确、完整且有条理地回答用户问题，没有明显事实错误或跑题。';

      const kwHint =
        expectedKeywords.length > 0
          ? ` Expected key points/terms include: ${expectedKeywords.join(', ')}.`
          : '';

      const decisionRes = await decisionsAi.decisions.create({
        model: 'gemini-decision-2',
        input: [
          {
            type: 'text',
            text: JSON.stringify({
              user_prompt: prompt.slice(0, 2000),
              agent_output: trimmedOutput.slice(0, 6000),
              evaluation_criteria: criterionText,
              expected_keywords: expectedKeywords,
            }),
          },
        ],
        questions: {
          criteria_met: {
            type: 'noul',
            instructions: `Does the agent output satisfy the evaluation criteria for the user prompt? Criteria: "${criterionText}".${kwHint}`,
            criteria: {
              true_description: `The output clearly meets the stated criteria and accurately fulfills the prompt: ${criterionText}`,
              false_description: `The output misses key requirements, is inaccurate, or fails to satisfy: ${criterionText}`,
            },
          },
          quality_solid: {
            type: 'noul',
            instructions:
              'Is the agent output coherent, relevant, factually consistent, and free of refusals or severe hallucinations?',
            criteria: {
              true_description:
                'The response directly answers the prompt clearly without hallucinating or refusing unnecessarily.',
              false_description:
                'The response is off-topic, incoherent, contradictory, empty, or unnecessarily refuses.',
            },
          },
        },
      });

      const critAns = decisionRes.answers?.criteria_met;
      const qualAns = decisionRes.answers?.quality_solid;
      const critNoul = critAns && critAns.type === 'noul' ? critAns : null;
      const qualNoul = qualAns && qualAns.type === 'noul' ? qualAns : null;

      if (!critNoul && !qualNoul) {
        return {
          aiOk: false,
          judgePass: false,
          judgeScore: 0,
          confidence: 0,
          reason: 'AI Judge 未返回有效结论',
        };
      }

      const critProb = critNoul ? critNoul.noul : qualNoul!.noul;
      const qualProb = qualNoul ? qualNoul.noul : critProb;
      const avgConf = Math.round(
        (((critNoul ? critNoul.confidence : 0.7) + (qualNoul ? qualNoul.confidence : 0.7)) / 2) *
          100
      );

      const weightedProb = judgeCriteria.trim()
        ? critProb * 0.75 + qualProb * 0.25
        : critProb * 0.55 + qualProb * 0.45;
      const judgeScore = Math.max(0, Math.min(100, Math.round(weightedProb * 100)));
      const judgePass = critProb >= 0.55 && judgeScore >= 60;

      const summary = judgePass
        ? `满足评分标准（质量 ${Math.round(qualProb * 100)}% · 达标 ${Math.round(critProb * 100)}%）`
        : `未完全满足要求（质量 ${Math.round(qualProb * 100)}% · 达标 ${Math.round(critProb * 100)}%）`;

      return {
        aiOk: true,
        judgePass,
        judgeScore,
        confidence: avgConf,
        reason: `[AI Judge · 置信度 ${avgConf}%] ${summary}`,
      };
    } catch (err) {
      console.error('[Eval AI Judge Error]', err);
      return {
        aiOk: false,
        judgePass: false,
        judgeScore: 0,
        confidence: 0,
        reason: 'AI Judge 调用失败',
      };
    }
  }

  // On-demand AI Semantic Judge endpoint (re-score an existing eval case output)
  app.post('/api/eval/judge', async (req, res) => {
    try {
      const body = req.body as {
        prompt?: unknown;
        actualOutput?: unknown;
        judgeCriteria?: unknown;
        expectedKeywords?: unknown;
        judgeMode?: unknown;
      };
      const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 4000) : '';
      const actualOutput =
        typeof body?.actualOutput === 'string' ? body.actualOutput.trim().slice(0, 8000) : '';
      const judgeCriteria =
        typeof body?.judgeCriteria === 'string' ? body.judgeCriteria.trim().slice(0, 1000) : '';
      const expectedKeywords = Array.isArray(body?.expectedKeywords)
        ? body.expectedKeywords
            .map((k) => String(k || '').trim())
            .filter(Boolean)
            .slice(0, 12)
        : [];
      const judgeMode =
        body?.judgeMode === 'ai' || body?.judgeMode === 'keyword' || body?.judgeMode === 'hybrid'
          ? body.judgeMode
          : 'hybrid';

      if (!prompt) {
        res.status(400).json({ error: '缺少用例问题内容。' });
        return;
      }

      const lowerOut = actualOutput.toLowerCase();
      const matchedKeywords: string[] = [];
      const missingKeywords: string[] = [];
      for (const kw of expectedKeywords) {
        if (lowerOut.includes(kw.toLowerCase())) matchedKeywords.push(kw);
        else missingKeywords.push(kw);
      }
      const keywordPass = missingKeywords.length === 0;
      const keywordScore =
        expectedKeywords.length > 0
          ? Math.round((matchedKeywords.length / expectedKeywords.length) * 100)
          : 100;

      if (judgeMode === 'keyword') {
        res.json({
          passed: keywordPass,
          score: keywordScore,
          confidence: 100,
          matchedKeywords,
          missingKeywords,
          reason:
            expectedKeywords.length === 0
              ? '未配置关键词，按默认通过处理。'
              : keywordPass
                ? `已全部命中 ${expectedKeywords.length} 个期望关键词。`
                : `缺少关键词：${missingKeywords.join('、')}。`,
        });
        return;
      }

      const judged = await judgeEvalCaseWithAi({
        prompt,
        actualOutput,
        judgeCriteria,
        expectedKeywords,
      });

      if (!judged.aiOk) {
        res.status(502).json({ error: 'AI 自动评分服务暂时不可用，请稍后重试。' });
        return;
      }

      const useBlend = judgeMode === 'hybrid' && expectedKeywords.length > 0;
      const passed = useBlend ? keywordPass && judged.judgePass : judged.judgePass;
      const score = useBlend
        ? Math.round((keywordScore + judged.judgeScore) / 2)
        : judged.judgeScore;
      const reason =
        useBlend && missingKeywords.length > 0
          ? `${judged.reason}；缺失关键词：${missingKeywords.join('、')}`
          : judged.reason;

      res.json({
        passed,
        score,
        confidence: judged.confidence,
        matchedKeywords,
        missingKeywords,
        reason: truncateStr(reason, 240),
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      console.error('[Eval Judge Endpoint Error]', err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // AI Diagnosis & Prompt Optimization endpoint based on failed/low-scoring eval cases
  app.post('/api/eval/diagnose', async (req, res) => {
    try {
      const body = req.body as {
        agentName?: unknown;
        systemInstruction?: unknown;
        cases?: unknown;
      };
      const agentName =
        typeof body?.agentName === 'string' ? body.agentName.trim().slice(0, 80) : '当前 Agent';
      const systemInstruction =
        typeof body?.systemInstruction === 'string'
          ? body.systemInstruction.trim().slice(0, 6000)
          : '';
      const rawCases = Array.isArray(body?.cases) ? body.cases.slice(0, 8) : [];

      if (rawCases.length === 0) {
        res.status(400).json({ error: '缺少可供诊断的评测用例结果。' });
        return;
      }

      const caseBlocks = rawCases.map((item, idx) => {
        const c = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const prompt = typeof c.prompt === 'string' ? c.prompt.trim().slice(0, 500) : '';
        const actualOutput =
          typeof c.actualOutput === 'string' ? c.actualOutput.trim().slice(0, 700) : '';
        const judgeCriteria =
          typeof c.judgeCriteria === 'string' ? c.judgeCriteria.trim().slice(0, 300) : '';
        const reason = typeof c.reason === 'string' ? c.reason.trim().slice(0, 300) : '';
        const score = typeof c.score === 'number' ? c.score : 0;
        const missing = Array.isArray(c.missingKeywords)
          ? c.missingKeywords.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 8)
          : [];
        return [
          `【用例 ${idx + 1} · 得分 ${score}】`,
          `问题：${prompt}`,
          judgeCriteria ? `评分标准：${judgeCriteria}` : '',
          missing.length > 0 ? `缺失关键词：${missing.join('、')}` : '',
          reason ? `判分说明：${reason}` : '',
          `实际输出：${actualOutput || '（无输出）'}`,
        ]
          .filter(Boolean)
          .join('\n');
      });

      const response = await ai.interactions.create({
        model: 'gemini-helium',
        input: [
          {
            type: 'text',
            text: [
              `你是一位资深的 AI Agent 提示词工程专家。请诊断「${agentName}」在回归评测中表现不佳的用例，并给出可直接替换使用的新版系统提示词。`,
              `【当前系统提示词】\n${systemInstruction || '（当前为空，请从零设计清晰可靠的系统提示词）'}`,
              `【待诊断用例】\n${caseBlocks.join('\n\n')}`,
              '输出要求：\n1. summary：一句话总结核心短板（不超过 80 字）。\n2. rootCauses：列出 2-4 条具体的根因（中文）。\n3. keyChanges：列出 2-4 条针对性的提示词改动点（中文）。\n4. suggestedPrompt：保留原业务定位的同时修复上述问题，提供结构清晰、约束明确、可直接落地的完整中文系统提示词。',
            ].join('\n\n'),
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              rootCauses: { type: 'array', items: { type: 'string' } },
              keyChanges: { type: 'array', items: { type: 'string' } },
              suggestedPrompt: { type: 'string' },
            },
            required: ['summary', 'rootCauses', 'keyChanges', 'suggestedPrompt'],
          },
        },
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const rawText = (response.output_text || '{}').trim();
      const parsed = JSON.parse(rawText) as {
        summary?: unknown;
        rootCauses?: unknown;
        keyChanges?: unknown;
        suggestedPrompt?: unknown;
      };

      const suggestedPrompt =
        typeof parsed.suggestedPrompt === 'string' && parsed.suggestedPrompt.trim()
          ? parsed.suggestedPrompt.trim().slice(0, 6000)
          : systemInstruction;

      res.json({
        summary:
          typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim().slice(0, 240)
            : '已完成失败用例诊断并生成优化版提示词。',
        rootCauses: Array.isArray(parsed.rootCauses)
          ? parsed.rootCauses.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 6)
          : [],
        keyChanges: Array.isArray(parsed.keyChanges)
          ? parsed.keyChanges.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 6)
          : [],
        suggestedPrompt,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      console.error('[Eval Diagnose Error]', err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Batch Agent Regression Evaluation runner (SSE)
  app.post('/api/eval/run', async (req, res) => {
    const body = req.body as {
      agent?: Record<string, unknown>;
      cases?: unknown;
      judgeMode?: unknown;
    };
    const agent = body?.agent && typeof body.agent === 'object' ? body.agent : null;
    const rawCases = Array.isArray(body?.cases) ? body.cases.slice(0, 25) : [];
    const judgeMode: 'keyword' | 'ai' | 'hybrid' =
      body?.judgeMode === 'keyword' || body?.judgeMode === 'ai' || body?.judgeMode === 'hybrid'
        ? body.judgeMode
        : 'hybrid';

    if (!agent) {
      res.status(400).json({ error: '缺少待评测的 Agent 配置。' });
      return;
    }
    if (rawCases.length === 0) {
      res.status(400).json({ error: '评测集至少需要包含 1 条测试用例。' });
      return;
    }

    initSseHeaders(res);
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    interface EvalResultRow {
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

    const results: EvalResultRow[] = [];

    try {
      for (let i = 0; i < rawCases.length; i++) {
        if (clientClosed) break;
        const c = (rawCases[i] || {}) as Record<string, unknown>;
        const caseId = typeof c.id === 'string' && c.id ? c.id.slice(0, 64) : `case_${i + 1}`;
        const prompt = typeof c.prompt === 'string' ? c.prompt.trim().slice(0, 4000) : '';
        const expectedKeywords = Array.isArray(c.expectedKeywords)
          ? c.expectedKeywords
              .map((k) => String(k || '').trim())
              .filter(Boolean)
              .slice(0, 12)
          : [];
        const judgeCriteria =
          typeof c.judgeCriteria === 'string' ? c.judgeCriteria.trim().slice(0, 1000) : '';

        if (!prompt) continue;

        writeSse(res, 'case.start', { index: i, caseId, prompt: truncateStr(prompt, 120) });

        let actualOutput = '';
        let latencyMs = 0;
        let errorMessage = '';
        let matchedKeywords: string[] = [];
        let missingKeywords: string[] = [];
        let passed = false;
        let score = 0;
        let reason = '';

        try {
          const runResult = await executeAgentLoop({
            model: agent.model,
            thinkingLevel: agent.thinkingLevel,
            systemInstruction: agent.systemInstruction,
            enabledTools: agent.enabledTools,
            customTools: agent.customTools,
            knowledgeDocs: agent.knowledgeDocs,
            prompt,
          });
          actualOutput = runResult.outputText;
          latencyMs = runResult.latencyMs;

          // 1) Deterministic keyword check
          const lowerOut = actualOutput.toLowerCase();
          for (const kw of expectedKeywords) {
            if (lowerOut.includes(kw.toLowerCase())) matchedKeywords.push(kw);
            else missingKeywords.push(kw);
          }
          const keywordPass = missingKeywords.length === 0;
          const keywordScore =
            expectedKeywords.length > 0
              ? Math.round((matchedKeywords.length / expectedKeywords.length) * 100)
              : 100;

          // 2) Calibrated AI Semantic Judge (gemini-decision-2) when enabled
          const shouldRunAiJudge =
            judgeMode === 'ai' || (judgeMode === 'hybrid' && (Boolean(judgeCriteria) || expectedKeywords.length === 0));

          if (shouldRunAiJudge) {
            const judged = await judgeEvalCaseWithAi({
              prompt,
              actualOutput,
              judgeCriteria,
              expectedKeywords,
            });

            if (judged.aiOk) {
              const useBlend = judgeMode === 'hybrid' && expectedKeywords.length > 0;
              passed = useBlend ? keywordPass && judged.judgePass : judged.judgePass;
              score = useBlend
                ? Math.round((keywordScore + judged.judgeScore) / 2)
                : judged.judgeScore;
              reason =
                useBlend && missingKeywords.length > 0
                  ? `${judged.reason}；缺失关键词：${missingKeywords.join('、')}`
                  : judged.reason;
            } else {
              passed = keywordPass;
              score = keywordScore;
              reason =
                expectedKeywords.length > 0
                  ? `AI Judge 暂不可用，已回退关键词校验（缺失：${missingKeywords.join('、') || '无'}）。`
                  : 'AI Judge 暂不可用，已按响应成功计分。';
            }
          } else {
            passed = keywordPass;
            score = keywordScore;
            reason =
              expectedKeywords.length === 0
                ? '已正常返回响应（未配置关键词或评分标准）。'
                : keywordPass
                  ? `已全部命中 ${expectedKeywords.length} 个期望关键词。`
                  : `缺少关键词：${missingKeywords.join('、')}。`;
          }
        } catch (err) {
          const formatted = formatGeminiError(err);
          errorMessage = formatted.message;
          passed = false;
          score = 0;
          reason = `执行失败：${errorMessage}`;
        }

        const row: EvalResultRow = {
          caseId,
          prompt: truncateStr(prompt, 400),
          expectedKeywords,
          matchedKeywords,
          missingKeywords,
          judgeCriteria: truncateStr(judgeCriteria, 300),
          actualOutput: truncateStr(actualOutput, 1200),
          passed,
          score,
          reason: truncateStr(reason, 240),
          latencyMs,
          errorMessage: truncateStr(errorMessage, 300),
        };
        results.push(row);
        writeSse(res, 'case.done', { index: i, result: row });
      }

      if (!clientClosed) {
        const totalCases = results.length;
        const passedCases = results.filter((r) => r.passed).length;
        const passRate = totalCases > 0 ? Math.round((passedCases / totalCases) * 1000) / 10 : 0;
        const avgLatencyMs =
          totalCases > 0
            ? Math.round(results.reduce((sum, r) => sum + r.latencyMs, 0) / totalCases)
            : 0;
        writeSse(res, 'eval.complete', {
          totalCases,
          passedCases,
          passRate,
          avgLatencyMs,
          results,
        });
      }
    } catch (err) {
      const formatted = formatGeminiError(err);
      console.error('[Eval Run Error]', err);
      writeSse(res, 'eval.error', { message: formatted.message });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  // Real Gemini Audio Transcription (gemini-3.5-transcribe)
  app.post('/api/audio/transcribe', async (req, res) => {
    try {
      const body = req.body as { dataBase64?: unknown; mimeType?: unknown };
      const dataBase64 = typeof body?.dataBase64 === 'string' ? body.dataBase64.trim() : '';
      const rawMime = typeof body?.mimeType === 'string' ? body.mimeType.split(';')[0].trim().toLowerCase() : '';
      const allowedAudioMimes = new Set([
        'audio/webm',
        'audio/mp4',
        'audio/wav',
        'audio/x-wav',
        'audio/ogg',
        'audio/mp3',
        'audio/mpeg',
      ]);

      if (!dataBase64) {
        res.status(400).json({ error: '音频内容为空，请重新录制。' });
        return;
      }
      if (dataBase64.length > 10_000_000) {
        res.status(400).json({ error: '录音文件过大，请控制在 60 秒以内。' });
        return;
      }
      const mimeType = allowedAudioMimes.has(rawMime) ? rawMime : 'audio/webm';

      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: dataBase64,
            mime_type: mimeType,
          },
          {
            type: 'text',
            text: '请准确将这段语音转写为简体中文文本（保留中英文专有名词与标点），仅返回转写文本本身。',
          },
        ],
      });

      const text = (interaction.output_text || '').trim();
      res.json({ text });
    } catch (err) {
      const formatted = formatGeminiError(err);
      console.error('[Audio Transcribe Error]', err);
      res.status(formatted.status || 500).json({ error: formatted.message });
    }
  });

  // Real Gemini Text-to-Speech (gemini-3.8-flash-lite-tts) returning WAV base64
  app.post('/api/audio/tts', async (req, res) => {
    try {
      const body = req.body as { text?: unknown; voice?: unknown };
      const rawText = typeof body?.text === 'string' ? body.text : '';
      // Strip markdown formatting for cleaner natural speech reading
      const cleanText = rawText
        .replace(/```[\s\S]*?```/g, '（代码块已略过）')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[#>*_~|-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 2200);

      if (!cleanText) {
        res.status(400).json({ error: '没有可朗读的文本内容。' });
        return;
      }

      const allowedVoices = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);
      const voice =
        typeof body?.voice === 'string' && allowedVoices.has(body.voice)
          ? body.voice
          : 'Kore';

      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: cleanText,
            annotations: [
              {
                type: 'speech_metadata',
                style: '自然流畅、清晰沉稳的中文播报语气',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'zh-CN',
              voice,
            },
          ],
        },
      } as never);

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({ error: '语音合成未返回音频数据，请重试。' });
        return;
      }
      res.json({
        audioBase64: audio.data,
        mimeType: 'audio/wav',
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      console.error('[Audio TTS Error]', err);
      res.status(formatted.status || 500).json({ error: formatted.message });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) res.sendFile(indexFile);
      else res.status(404).send('Build output not found.');
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
