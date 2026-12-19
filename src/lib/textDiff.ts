export interface DiffLine {
  type: 'same' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface DiffResult {
  lines: DiffLine[];
  added: number;
  removed: number;
}

/**
 * Computes a clean line-by-line LCS diff between two multi-line strings.
 * Caps LCS matrix size for very large inputs by falling back to prefix/suffix trim.
 */
export function computeLineDiff(beforeText: string, afterText: string): DiffResult {
  const a = beforeText.replace(/\r\n/g, '\n').split('\n');
  const b = afterText.replace(/\r\n/g, '\n').split('\n');

  // Trim common prefix and suffix for speed
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const lines: DiffLine[] = [];
  let added = 0;
  let removed = 0;

  for (let i = 0; i < prefix; i++) {
    lines.push({ type: 'same', text: a[i], oldLine: i + 1, newLine: i + 1 });
  }

  const n = midA.length;
  const m = midB.length;

  if (n * m <= 250000) {
    const dp: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        lines.push({
          type: 'same',
          text: midA[i],
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        lines.push({ type: 'remove', text: midA[i], oldLine: prefix + i + 1 });
        removed++;
        i++;
      } else {
        lines.push({ type: 'add', text: midB[j], newLine: prefix + j + 1 });
        added++;
        j++;
      }
    }
    while (i < n) {
      lines.push({ type: 'remove', text: midA[i], oldLine: prefix + i + 1 });
      removed++;
      i++;
    }
    while (j < m) {
      lines.push({ type: 'add', text: midB[j], newLine: prefix + j + 1 });
      added++;
      j++;
    }
  } else {
    // Fallback for huge texts
    for (let i = 0; i < n; i++) {
      lines.push({ type: 'remove', text: midA[i], oldLine: prefix + i + 1 });
      removed++;
    }
    for (let j = 0; j < m; j++) {
      lines.push({ type: 'add', text: midB[j], newLine: prefix + j + 1 });
      added++;
    }
  }

  for (let k = 0; k < suffix; k++) {
    lines.push({
      type: 'same',
      text: a[a.length - suffix + k],
      oldLine: a.length - suffix + k + 1,
      newLine: b.length - suffix + k + 1,
    });
  }

  return { lines, added, removed };
}
