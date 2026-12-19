export interface KnowledgeChunkInput {
  id?: string;
  title: string;
  content: string;
}

export interface KnowledgeChunk {
  id: string;
  docId: string;
  docTitle: string;
  heading: string;
  sectionIndex: number;
  content: string;
}

export interface RetrievedChunk {
  snippetId: string;
  docId: string;
  docTitle: string;
  heading: string;
  content: string;
  score: number;
  matchedTerms: string[];
}

export interface HighlightSegment {
  text: string;
  hit: boolean;
}

const STOP_BIGRAMS = new Set([
  '的是',
  '什么',
  '怎么',
  '如何',
  '可以',
  '需要',
  '帮我',
  '请你',
  '一下',
  '一个',
  '我们',
  '你们',
  '他们',
  '这个',
  '那个',
  '以及',
  '或者',
  '如果',
  '因为',
  '所以',
  '但是',
  '进行',
  '通过',
  '关于',
  '请问',
  '说明',
  '总结',
]);

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'what',
  'how',
  'why',
  'can',
  'you',
  'are',
  'was',
  'were',
  'have',
  'has',
  'about',
  'into',
  'your',
]);

export function chunkKnowledgeDocs(
  docs: KnowledgeChunkInput[],
  options?: { maxChunkChars?: number; overlapChars?: number }
): KnowledgeChunk[] {
  const maxChunkChars = options?.maxChunkChars ?? 520;
  const overlapChars = options?.overlapChars ?? 60;
  const chunks: KnowledgeChunk[] = [];

  for (let dIdx = 0; dIdx < docs.length; dIdx++) {
    const doc = docs[dIdx];
    const docId = doc.id || `doc_${dIdx + 1}`;
    const docTitle = String(doc.title || '未命名文档').trim() || '未命名文档';
    const raw = String(doc.content || '').replace(/\r\n/g, '\n').trim();
    if (!raw) continue;

    // Split by Markdown heading boundaries while preserving heading label
    const lines = raw.split('\n');
    const sections: Array<{ heading: string; body: string }> = [];
    let currentHeading = '正文';
    let buffer: string[] = [];

    const flushSection = () => {
      const body = buffer.join('\n').trim();
      if (body) {
        sections.push({ heading: currentHeading, body });
      }
      buffer = [];
    };

    for (const line of lines) {
      const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        flushSection();
        currentHeading = headingMatch[2].trim().slice(0, 60) || '章节';
      } else {
        buffer.push(line);
      }
    }
    flushSection();

    let secIdx = 0;
    for (const sec of sections) {
      const paragraphs = sec.body
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);

      let current = '';
      const pushChunk = (text: string) => {
        const clean = text.trim();
        if (!clean) return;
        secIdx += 1;
        chunks.push({
          id: `${docId}_c${secIdx}`,
          docId,
          docTitle,
          heading: sec.heading,
          sectionIndex: secIdx,
          content: clean,
        });
      };

      for (const para of paragraphs) {
        if (para.length > maxChunkChars) {
          if (current) {
            pushChunk(current);
            current = '';
          }
          // Slice oversized paragraph with small overlap
          let start = 0;
          while (start < para.length) {
            const end = Math.min(para.length, start + maxChunkChars);
            pushChunk(para.slice(start, end));
            if (end >= para.length) break;
            start = Math.max(start + 1, end - overlapChars);
          }
          continue;
        }

        const candidate = current ? `${current}\n\n${para}` : para;
        if (candidate.length <= maxChunkChars) {
          current = candidate;
        } else {
          pushChunk(current);
          current = para;
        }
      }
      if (current) {
        pushChunk(current);
      }
    }
  }

  return chunks;
}

export function extractSearchTerms(query: string): string[] {
  const cleaned = String(query || '').trim().toLowerCase();
  if (!cleaned) return [];

  const termSet = new Set<string>();

  // English/alphanumeric tokens (length >= 2)
  const latinMatches = cleaned.match(/[a-z0-9][a-z0-9_.\-]{1,}/g) || [];
  for (const token of latinMatches) {
    if (!STOP_WORDS.has(token)) {
      termSet.add(token);
    }
  }

  // Chinese runs -> bigrams + short full runs
  const cjkRuns = cleaned.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of cjkRuns) {
    if (run.length <= 4 && !STOP_BIGRAMS.has(run)) {
      termSet.add(run);
    }
    for (let i = 0; i < run.length - 1; i++) {
      const bg = run.slice(i, i + 2);
      if (!STOP_BIGRAMS.has(bg)) {
        termSet.add(bg);
      }
    }
  }

  // Cap at 28 search terms for deterministic performance
  return Array.from(termSet).slice(0, 28);
}

export function retrieveRelevantChunks(
  docs: KnowledgeChunkInput[],
  query: string,
  options?: { topK?: number; maxTotalChars?: number; maxChunkChars?: number; overlapChars?: number }
): RetrievedChunk[] {
  if (!docs || docs.length === 0) return [];
  const topK = options?.topK ?? 6;
  const maxTotalChars = options?.maxTotalChars ?? 5400;
  const chunks = chunkKnowledgeDocs(docs, {
    maxChunkChars: options?.maxChunkChars ?? 520,
    overlapChars: options?.overlapChars ?? 60,
  });
  if (chunks.length === 0) return [];

  const terms = extractSearchTerms(query);
  const rawQueryLower = String(query || '').trim().toLowerCase();
  const shortPhrase =
    rawQueryLower.length >= 2 && rawQueryLower.length <= 40 ? rawQueryLower : '';

  const scored = chunks.map((chunk, idx) => {
    const contentLower = chunk.content.toLowerCase();
    const titleLower = chunk.docTitle.toLowerCase();
    const headingLower = chunk.heading.toLowerCase();

    let score = 0;
    const matchedTerms: string[] = [];

    if (shortPhrase && contentLower.includes(shortPhrase)) {
      score += 12;
    } else if (shortPhrase && (titleLower.includes(shortPhrase) || headingLower.includes(shortPhrase))) {
      score += 10;
    }

    for (const term of terms) {
      let termHit = false;
      if (contentLower.includes(term)) {
        termHit = true;
        // Count occurrences (capped at 4 to avoid spamming long chunks)
        let count = 0;
        let pos = 0;
        while (count < 4) {
          const found = contentLower.indexOf(term, pos);
          if (found === -1) break;
          count++;
          pos = found + term.length;
        }
        const weight = term.length >= 3 ? 3.2 : 2;
        score += count * weight;
      }
      if (headingLower.includes(term)) {
        termHit = true;
        score += 3.5;
      }
      if (titleLower.includes(term)) {
        termHit = true;
        score += 2.2;
      }
      if (termHit) {
        matchedTerms.push(term);
      }
    }

    // Mild length normalization so concise relevant chunks outrank noisy blobs
    const normFactor = Math.max(0.75, Math.min(1.15, 360 / Math.max(180, chunk.content.length)));
    const finalScore = Math.round(score * normFactor * 10) / 10;

    return {
      chunk,
      idx,
      score: finalScore,
      matchedTerms: matchedTerms.slice(0, 8),
    };
  });

  const hasMatches = scored.some((item) => item.score > 0);
  const ranked = hasMatches
    ? scored
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || a.idx - b.idx)
    : // Fallback: keep opening chunks across docs for broad queries like "总结一下文档"
      scored.slice(0, topK);

  const selected: RetrievedChunk[] = [];
  let totalChars = 0;

  for (const item of ranked) {
    if (selected.length >= topK) break;
    const excerpt = item.chunk.content.slice(0, 650);
    if (selected.length > 0 && totalChars + excerpt.length > maxTotalChars) break;
    totalChars += excerpt.length;
    selected.push({
      snippetId: `S${selected.length + 1}`,
      docId: item.chunk.docId,
      docTitle: item.chunk.docTitle,
      heading: item.chunk.heading,
      content: excerpt,
      score: item.score,
      matchedTerms: item.matchedTerms,
    });
  }

  return selected;
}

export function highlightSegments(text: string, terms: string[]): HighlightSegment[] {
  const cleanText = String(text || '');
  if (!cleanText || !terms || terms.length === 0) {
    return [{ text: cleanText, hit: false }];
  }

  const normalizedTerms = Array.from(
    new Set(
      terms
        .map((t) => String(t || '').trim())
        .filter((t) => t.length >= 2)
        .sort((a, b) => b.length - a.length)
    )
  ).slice(0, 14);

  if (normalizedTerms.length === 0) {
    return [{ text: cleanText, hit: false }];
  }

  const escaped = normalizedTerms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = cleanText.split(regex);
  if (parts.length <= 1) {
    return [{ text: cleanText, hit: false }];
  }

  const lowerSet = new Set(normalizedTerms.map((t) => t.toLowerCase()));
  return parts
    .filter((p) => p.length > 0)
    .map((part) => ({
      text: part,
      hit: lowerSet.has(part.toLowerCase()),
    }));
}
