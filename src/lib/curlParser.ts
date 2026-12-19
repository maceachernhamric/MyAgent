import type { CustomToolDraftInput, CustomToolHeader, CustomToolParam } from '../types/agent';

export interface ParsedCurlResult {
  draft: Partial<CustomToolDraftInput>;
  warnings: string[];
  error?: string;
}

/**
 * Shell-like tokenizer supporting single/double quotes and backslash line continuations.
 */
function tokenizeCurl(input: string): string[] {
  const normalized = input.replace(/\\\r?\n/g, ' ').trim();
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  let escaping = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function inferParamType(val: unknown): CustomToolParam['type'] {
  if (typeof val === 'number') return 'number';
  if (typeof val === 'boolean') return 'boolean';
  return 'string';
}

function sanitizeSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

export function parseCurlCommand(raw: string): ParsedCurlResult {
  const text = String(raw || '').trim();
  if (!text) {
    return { draft: {}, warnings: [], error: '请先粘贴一条完整的 curl 命令。' };
  }

  const tokens = tokenizeCurl(text);
  if (tokens.length === 0) {
    return { draft: {}, warnings: [], error: '未能识别到有效命令参数。' };
  }

  const startIdx = tokens[0].toLowerCase() === 'curl' ? 1 : 0;
  let method: CustomToolDraftInput['method'] | null = null;
  let url = '';
  const headers: CustomToolHeader[] = [];
  let bodyRaw = '';
  const warnings: string[] = [];

  for (let i = startIdx; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === '-X' || tok === '--request') {
      const m = (tokens[++i] || '').toUpperCase();
      if (m === 'GET' || m === 'POST' || m === 'PUT') {
        method = m;
      } else if (m) {
        method = 'POST';
        warnings.push(`暂不支持 ${m} 方法，已自动映射为 POST`);
      }
      continue;
    }
    if (tok === '-H' || tok === '--header') {
      const h = tokens[++i] || '';
      const sep = h.indexOf(':');
      if (sep > 0) {
        const key = h.slice(0, sep).trim();
        const value = h.slice(sep + 1).trim();
        if (key && key.toLowerCase() !== 'content-length') {
          headers.push({ key: key.slice(0, 80), value: value.slice(0, 400) });
        }
      }
      continue;
    }
    if (
      tok === '-d' ||
      tok === '--data' ||
      tok === '--data-raw' ||
      tok === '--data-binary' ||
      tok === '--data-urlencode'
    ) {
      bodyRaw = tokens[++i] || '';
      continue;
    }
    if (tok === '-u' || tok === '--user') {
      const creds = tokens[++i] || '';
      if (creds) {
        try {
          headers.push({ key: 'Authorization', value: `Basic ${btoa(creds)}` });
        } catch {
          warnings.push('未能自动编码 -u Basic Auth 凭据，请手动补充请求头');
        }
      }
      continue;
    }
    if (tok === '-G' || tok === '--get') {
      method = 'GET';
      continue;
    }
    if (tok === '--url') {
      url = tokens[++i] || '';
      continue;
    }
    if (!tok.startsWith('-') && !url && /^https?:\/\//i.test(tok)) {
      url = tok;
    }
  }

  if (!url) {
    return {
      draft: {},
      warnings,
      error: '未在命令中找到以 http:// 或 https:// 开头的接口地址。',
    };
  }

  const finalMethod: CustomToolDraftInput['method'] =
    method || (bodyRaw ? 'POST' : 'GET');

  const parameters: CustomToolParam[] = [];
  const seenParams = new Set<string>();
  const addParam = (name: string, type: CustomToolParam['type'], desc: string) => {
    const clean = name.trim().slice(0, 40);
    if (!clean || seenParams.has(clean) || parameters.length >= 10) return;
    seenParams.add(clean);
    parameters.push({ name: clean, type, description: desc, required: true });
  };

  let cleanUrl = url;
  let derivedName = '自定义接口工具';
  let derivedSlug = 'custom_webhook';

  try {
    const parsedUrl = new URL(url);
    const segments = parsedUrl.pathname.split('/').filter(Boolean);
    const lastSeg = segments[segments.length - 1] || parsedUrl.hostname.replace(/\./g, '_');
    derivedSlug = sanitizeSlug(lastSeg) || 'custom_webhook';
    derivedName = `${parsedUrl.hostname} · ${lastSeg}`.slice(0, 40);

    // Extract URL query params cleanly into schema
    if (parsedUrl.searchParams.size > 0) {
      parsedUrl.searchParams.forEach((val, key) => {
        const num = val !== '' && !Number.isNaN(Number(val));
        const bool = val === 'true' || val === 'false';
        addParam(key, bool ? 'boolean' : num ? 'number' : 'string', `查询参数 ${key}`);
      });
      if (finalMethod === 'GET') {
        cleanUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;
      }
    }
  } catch {
    warnings.push('URL 结构较特殊，请确认导入后的接口地址。');
  }

  // Extract JSON body keys into parameter schema
  if (bodyRaw) {
    try {
      const parsedBody = JSON.parse(bodyRaw);
      if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
        for (const [k, v] of Object.entries(parsedBody as Record<string, unknown>)) {
          addParam(k, inferParamType(v), `请求体字段 ${k}`);
        }
      } else {
        warnings.push('请求体不是 JSON 对象，请手动补充参数 Schema。');
      }
    } catch {
      // Fallback for form-encoded key=value&key2=value2
      if (bodyRaw.includes('=') && !bodyRaw.trim().startsWith('{')) {
        const sp = new URLSearchParams(bodyRaw);
        sp.forEach((_, k) => addParam(k, 'string', `表单字段 ${k}`));
      } else {
        warnings.push('请求体 JSON 解析失败，已保留基础信息，请检查参数 Schema。');
      }
    }
  }

  // Remove redundant Host header
  const filteredHeaders = headers.filter((h) => h.key.toLowerCase() !== 'host').slice(0, 8);

  return {
    draft: {
      name: derivedName,
      slug: derivedSlug,
      description: `从 cURL 导入（${finalMethod} ${cleanUrl}）`.slice(0, 200),
      method: finalMethod,
      url: cleanUrl.slice(0, 500),
      headers: filteredHeaders,
      parameters,
    },
    warnings,
  };
}
