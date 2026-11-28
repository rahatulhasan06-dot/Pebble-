export interface DiffLine {
  kind: 'unchanged' | 'added' | 'removed';
  text: string;
  oldLineNumber?: number;
  newLineNumber?: number;
}

export interface LineDiffResult {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
}

export interface DocumentMetrics {
  words: number;
  characters: number;
  readingMinutes: number;
  headingCount: number;
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInlineMarkdown(raw: string): string {
  let out = escapeHtmlText(raw);
  // Inline code first so bold/italic markers inside code are preserved
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  // Only allow safe http/https/mailto links; degrade unsafe schemes to plain text labels
  out = out.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/gi,
    (_m, label: string, url: string) => {
      if (/^(?:https?:\/\/|mailto:)/i.test(url)) {
        return `<a href="${url}" rel="noopener noreferrer">${label}</a>`;
      }
      return label;
    }
  );
  return out;
}

/**
 * Converts Markdown into clean semantic HTML (headings, paragraphs, lists, GFM tables,
 * blockquotes, and fenced code blocks) with strict HTML escaping of raw text and link schemes.
 */
export function renderMarkdownToSemanticHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      htmlParts.push(`<pre><code>${escapeHtmlText(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      htmlParts.push(`<h${level}>${formatInlineMarkdown(headingMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      htmlParts.push(
        `<blockquote>${quoteLines.map(formatInlineMarkdown).join('<br />')}</blockquote>`
      );
      continue;
    }

    // GFM Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())
    ) {
      const parseCells = (rowStr: string) =>
        rowStr
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseCells(trimmed);
      i += 2; // Skip header + separator
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        bodyRows.push(parseCells(lines[i]));
        i++;
      }

      const thead = `<thead><tr>${headers
        .map((h) => `<th>${formatInlineMarkdown(h)}</th>`)
        .join('')}</tr></thead>`;
      const tbody = `<tbody>${bodyRows
        .map(
          (r) =>
            `<tr>${headers
              .map((_, colIdx) => `<td>${formatInlineMarkdown(r[colIdx] ?? '')}</td>`)
              .join('')}</tr>`
        )
        .join('')}</tbody>`;
      htmlParts.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i++;
      }
      htmlParts.push(
        `<ul>${items.map((it) => `<li>${formatInlineMarkdown(it)}</li>`).join('')}</ul>`
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      htmlParts.push(
        `<ol>${items.map((it) => `<li>${formatInlineMarkdown(it)}</li>`).join('')}</ol>`
      );
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}$/.test(trimmed)) {
      htmlParts.push('<hr />');
      i++;
      continue;
    }

    // Paragraph (collect consecutive non-block lines)
    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s+|```|>|[-*+]\s+|\d+\.\s+|[-*_]{3,}$)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    htmlParts.push(`<p>${paraLines.map(formatInlineMarkdown).join(' ')}</p>`);
  }

  return htmlParts.join('\n');
}

/**
 * Computes a deterministic line-by-line LCS diff between two document versions.
 * Caps DP table dimensions safely for very large documents.
 */
export function computeLineDiff(
  previousText: string,
  currentText: string
): LineDiffResult {
  const oldLines = previousText.replace(/\r\n/g, '\n').split('\n');
  const newLines = currentText.replace(/\r\n/g, '\n').split('\n');

  // Guard against quadratic memory blowup on giant documents
  if (oldLines.length * newLines.length > 250_000) {
    const lines: DiffLine[] = [];
    const maxLen = Math.max(oldLines.length, newLines.length);
    let addedCount = 0;
    let removedCount = 0;
    let unchangedCount = 0;
    for (let i = 0; i < maxLen; i++) {
      const o = oldLines[i];
      const n = newLines[i];
      if (o === n && o !== undefined) {
        lines.push({ kind: 'unchanged', text: o, oldLineNumber: i + 1, newLineNumber: i + 1 });
        unchangedCount++;
      } else {
        if (o !== undefined) {
          lines.push({ kind: 'removed', text: o, oldLineNumber: i + 1 });
          removedCount++;
        }
        if (n !== undefined) {
          lines.push({ kind: 'added', text: n, newLineNumber: i + 1 });
          addedCount++;
        }
      }
    }
    return { lines, addedCount, removedCount, unchangedCount };
  }

  const m = oldLines.length;
  const n = newLines.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;

  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      lines.push({
        kind: 'unchanged',
        text: oldLines[i],
        oldLineNumber: i + 1,
        newLineNumber: j + 1,
      });
      unchangedCount++;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ kind: 'removed', text: oldLines[i], oldLineNumber: i + 1 });
      removedCount++;
      i++;
    } else {
      lines.push({ kind: 'added', text: newLines[j], newLineNumber: j + 1 });
      addedCount++;
      j++;
    }
  }

  while (i < m) {
    lines.push({ kind: 'removed', text: oldLines[i], oldLineNumber: i + 1 });
    removedCount++;
    i++;
  }
  while (j < n) {
    lines.push({ kind: 'added', text: newLines[j], newLineNumber: j + 1 });
    addedCount++;
    j++;
  }

  return { lines, addedCount, removedCount, unchangedCount };
}

export function computeDocumentMetrics(markdown: string): DocumentMetrics {
  const trimmed = markdown.trim();
  const words = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
  const characters = markdown.length;
  const readingMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 220));
  const headingCount = markdown
    .split('\n')
    .filter((l) => /^#{1,4}\s+.+/.test(l.trim())).length;

  return { words, characters, readingMinutes, headingCount };
}
