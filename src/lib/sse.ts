export interface SseEvent {
  event: string;
  data: unknown;
}

/**
 * Consumes a POST SSE response stream reliably using ReadableStream.
 */
export async function consumeSsePost(
  url: string,
  payload: unknown,
  onEvent: (evt: SseEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!resp.ok) {
    let errText = `请求失败 (${resp.status})`;
    try {
      const json = (await resp.json()) as { error?: string };
      if (json.error) errText = json.error;
    } catch {
      // ignore json parse failure
    }
    throw new Error(errText);
  }

  if (!resp.body) {
    throw new Error('当前环境不支持流式响应');
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx = buffer.indexOf('\n\n');
    while (sepIdx !== -1) {
      const chunk = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);

      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of chunk.split(/\r?\n/)) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }

      if (dataLines.length > 0) {
        const raw = dataLines.join('\n');
        try {
          onEvent({ event: eventName, data: JSON.parse(raw) });
        } catch {
          onEvent({ event: eventName, data: raw });
        }
      }

      sepIdx = buffer.indexOf('\n\n');
    }
  }
}
