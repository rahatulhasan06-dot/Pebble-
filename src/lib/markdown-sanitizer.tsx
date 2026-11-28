'use client';

import React, { useState } from 'react';
import DOMPurify from 'dompurify';
import { Check, Copy } from 'lucide-react';

/**
 * Sanitizes arbitrary HTML string using DOMPurify to strictly strip <script>,
 * <iframe>, <object>, <embed>, inline on* event attributes, AND the `class` / `style`
 * attributes so untrusted model output can never spoof application UI with Tailwind classes.
 */
export function sanitizeHtmlStrict(dirtyHtml: string): string {
  if (typeof window === 'undefined') {
    return String(dirtyHtml ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  return DOMPurify.sanitize(dirtyHtml, {
    ALLOWED_TAGS: [
      'p',
      'br',
      'strong',
      'em',
      'u',
      's',
      'code',
      'pre',
      'blockquote',
      'ul',
      'ol',
      'li',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'hr',
      'a',
      'span',
      'div',
    ],
    // Notice: 'class' and 'style' are strictly excluded from ALLOWED_ATTR so raw HTML from models cannot spoof UI
    ALLOWED_ATTR: ['href', 'target', 'rel'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'style'],
    FORBID_ATTR: [
      'class',
      'style',
      'onerror',
      'onload',
      'onclick',
      'onmouseover',
      'onfocus',
      'onblur',
      'onsubmit',
    ],
  });
}

/**
 * Verifies DOMPurify XSS protection and UI-spoofing class removal for the Phase 1 Security Check modal.
 */
export function verifyDomPurifyAudit(): { passed: boolean; details: string } {
  const maliciousVector =
    '<p class="fixed inset-0 bg-red-500 z-50" style="position:fixed">Safe text</p><script>window.__xss=1</script><img src="x" onerror="alert(1)"><iframe src="javascript:alert(2)"></iframe><object data="x"></object><a href="https://example.com" onclick="steal()">Link</a><a href="javascript:alert(3)">BadLink</a>';
  const cleaned = sanitizeHtmlStrict(maliciousVector);

  // Also test inline markdown link + backtick attribute breakout vector (SEC-01 regression check)
  const inlineVector = formatInlineMarkdownToSanitizedHtml(
    '[Hover](https://example.com/`" onmouseover="alert(1)`)'
  );

  const forbiddenTags = new Set([
    'script',
    'iframe',
    'object',
    'embed',
    'form',
    'input',
    'style',
    'img',
  ]);

  const inspectSanitizedFragment = (
    html: string
  ): {
    hasForbiddenTag: boolean;
    hasForbiddenAttr: boolean;
    hasUnsafeHref: boolean;
    anchorCount: number;
  } => {
    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const elements = Array.from(doc.body.querySelectorAll('*'));
      let hasForbiddenTag = false;
      let hasForbiddenAttr = false;
      let hasUnsafeHref = false;
      let anchorCount = 0;

      for (const el of elements) {
        const tag = el.tagName.toLowerCase();
        if (forbiddenTags.has(tag)) hasForbiddenTag = true;
        if (tag === 'a') anchorCount += 1;

        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value.trim().toLowerCase();
          if (name.startsWith('on') || name === 'class' || name === 'style') {
            hasForbiddenAttr = true;
          }
          if (
            name === 'href' &&
            (val.startsWith('javascript:') || val.startsWith('data:'))
          ) {
            hasUnsafeHref = true;
          }
        }
      }

      return { hasForbiddenTag, hasForbiddenAttr, hasUnsafeHref, anchorCount };
    }

    // Fallback check for non-DOM environments
    const hasForbiddenTag = /<(script|iframe|object|embed|form|input|style|img)\b/i.test(html);
    const hasForbiddenAttr = /<[^>]*\s(on[a-z]+|class|style)\s*=/i.test(html);
    const hasUnsafeHref = /href\s*=\s*["']?\s*(javascript|data):/i.test(html);
    const anchorCount = (html.match(/<a\b/gi) || []).length;
    return { hasForbiddenTag, hasForbiddenAttr, hasUnsafeHref, anchorCount };
  };

  const cleanedCheck = inspectSanitizedFragment(cleaned);
  const inlineCheck = inspectSanitizedFragment(inlineVector);

  if (
    !cleanedCheck.hasForbiddenTag &&
    !cleanedCheck.hasForbiddenAttr &&
    !cleanedCheck.hasUnsafeHref &&
    !inlineCheck.hasForbiddenTag &&
    !inlineCheck.hasForbiddenAttr &&
    !inlineCheck.hasUnsafeHref &&
    inlineCheck.anchorCount === 0 &&
    cleaned.includes('Safe text')
  ) {
    return {
      passed: true,
      details:
        'DOMPurify stripped <script>, <iframe>, <object>, javascript: URIs, on* event attributes, raw HTML class/style UI-spoofing attributes, and neutralized the backtick link breakout vector.',
    };
  }

  return {
    passed: false,
    details:
      'Sanitizer failed to strip one or more forbidden XSS or class spoofing vectors.',
  };
}

export const verifyHtmlSanitizerSelfTest = verifyDomPurifyAudit;

function escapeHtmlEntities(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sanitizes raw model text FIRST with DOMPurify (stripping any raw HTML `class`, `style`, `<script>`, etc.),
 * converts safe Markdown syntax (`**bold**`, `*italic*`, `` `code` ``, `[link](url)`) into
 * clean semantic HTML tags, and enforces a final DOMPurify pass after all substitutions.
 */
function formatInlineMarkdownToSanitizedHtml(text: string): string {
  // Extract inline code spans first so code content is escaped literally
  const codePlaceholders: string[] = [];
  const withCodePlaceholders = text.replace(
    /`([^`\n]+)`/g,
    (_, codeContent) => {
      const idx = codePlaceholders.length;
      codePlaceholders.push(escapeHtmlEntities(codeContent));
      return `@@PEBBLE_INLINE_CODE_${idx}@@`;
    }
  );

  // Sanitize any raw HTML in the text (strips <script>, <iframe>, on*, class="", style="")
  let sanitizedBase = sanitizeHtmlStrict(withCodePlaceholders);

  // Apply safe Markdown inline transformations (disallow quotes, angle brackets, backticks, or code placeholders in href URL)
  sanitizedBase = sanitizedBase.replace(
    /\*\*([^*]+)\*\*/g,
    '<strong>$1</strong>'
  );
  sanitizedBase = sanitizedBase.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  sanitizedBase = sanitizedBase.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)"'`<>]+)\)/g,
    (fullMatch, label, rawUrl) => {
      if (String(rawUrl).includes('@@PEBBLE_INLINE_CODE_')) {
        return fullMatch;
      }
      const safeUrl = escapeHtmlEntities(String(rawUrl));
      return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    }
  );

  // Restore escaped inline <code> tags BEFORE the final DOMPurify pass so no post-sanitization string mutation occurs
  const withRestoredCode = sanitizedBase.replace(
    /@@PEBBLE_INLINE_CODE_(\d+)@@/g,
    (_, idxStr) => {
      const escapedCode = codePlaceholders[Number(idxStr)] ?? '';
      return `<code>${escapedCode}</code>`;
    }
  );

  return sanitizeHtmlStrict(withRestoredCode);
}

interface CodeBlockPanelProps {
  language: string;
  code: string;
}

function CodeBlockPanel({ language, code }: CodeBlockPanelProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback
    }
  };

  return (
    <div className="my-3 rounded-[14px] overflow-hidden bg-[#30251F] border border-[#30251F] text-[#FFF4EC]">
      <div className="flex items-center justify-between px-4 py-2 bg-[#251C17] border-b border-[#46372F] text-xs">
        <span className="font-mono uppercase tracking-wider text-[#7A6459]">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] text-xs font-medium text-[#FFF4EC] bg-[#3E3028] hover:bg-[#524036] transition-colors cursor-pointer"
          aria-label="Copy code to clipboard"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-[#39765B]" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 text-[#FFE1D0]" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-4 overflow-x-auto text-[13px] leading-relaxed font-mono text-[#FFF4EC]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderSanitizedMarkdownSegments(content: string): React.ReactNode {
  const segments = content.split(/(```[\s\S]*?```)/g);

  return segments.map((segment, index) => {
    if (segment.startsWith('```') && segment.endsWith('```')) {
      const firstLineEnd = segment.indexOf('\n');
      let lang = 'text';
      let codeBody = '';
      if (firstLineEnd !== -1) {
        lang = segment.slice(3, firstLineEnd).trim() || 'code';
        codeBody = segment.slice(firstLineEnd + 1, -3).replace(/\n$/, '');
      } else {
        codeBody = segment.slice(3, -3).trim();
      }
      return <CodeBlockPanel key={index} language={lang} code={codeBody} />;
    }

    const lines = segment.split('\n');
    const elements: React.ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // Markdown Table detection
      if (
        trimmed.startsWith('|') &&
        i + 1 < lines.length &&
        lines[i + 1].trim().startsWith('|') &&
        lines[i + 1].includes('---')
      ) {
        const headerCells = trimmed
          .split('|')
          .map((c) => c.trim())
          .filter((_, idx, arr) => idx > 0 && idx < arr.length - 1);
        i += 2;
        const bodyRows: string[][] = [];
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          const rowCells = lines[i]
            .trim()
            .split('|')
            .map((c) => c.trim())
            .filter((_, idx, arr) => idx > 0 && idx < arr.length - 1);
          bodyRows.push(rowCells);
          i++;
        }

        elements.push(
          <div
            key={`table-${index}-${i}`}
            className="my-3 overflow-x-auto rounded-[12px] border border-[#F0DED2] bg-[#FFFFFF]"
          >
            <table className="w-full text-left border-collapse text-[13.5px]">
              <thead>
                <tr className="bg-[#FFF0E5] border-b border-[#F0DED2] text-[#30251F]">
                  {headerCells.map((cell, cIdx) => (
                    <th
                      key={cIdx}
                      className="px-3.5 py-2.5 font-semibold"
                      dangerouslySetInnerHTML={{
                        __html: formatInlineMarkdownToSanitizedHtml(cell),
                      }}
                    />
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4E6DC]">
                {bodyRows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-[#FFF8F3]">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className="px-3.5 py-2 text-[#30251F]"
                        dangerouslySetInnerHTML={{
                          __html: formatInlineMarkdownToSanitizedHtml(cell),
                        }}
                      />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }

      // Headings
      if (trimmed.startsWith('### ')) {
        elements.push(
          <h3
            key={`h3-${index}-${i}`}
            className="font-heading font-bold text-[16px] text-[#30251F] pt-2"
            dangerouslySetInnerHTML={{
              __html: formatInlineMarkdownToSanitizedHtml(trimmed.slice(4)),
            }}
          />
        );
        i++;
        continue;
      }
      if (trimmed.startsWith('## ')) {
        elements.push(
          <h2
            key={`h2-${index}-${i}`}
            className="font-heading font-bold text-[18px] text-[#30251F] pt-2.5"
            dangerouslySetInnerHTML={{
              __html: formatInlineMarkdownToSanitizedHtml(trimmed.slice(3)),
            }}
          />
        );
        i++;
        continue;
      }
      if (trimmed.startsWith('# ')) {
        elements.push(
          <h1
            key={`h1-${index}-${i}`}
            className="font-heading font-extrabold text-[20px] text-[#30251F] pt-3"
            dangerouslySetInnerHTML={{
              __html: formatInlineMarkdownToSanitizedHtml(trimmed.slice(2)),
            }}
          />
        );
        i++;
        continue;
      }

      // Unordered list
      if (
        trimmed.startsWith('- ') ||
        trimmed.startsWith('* ') ||
        trimmed.startsWith('• ')
      ) {
        const listItems: string[] = [];
        while (
          i < lines.length &&
          (lines[i].trim().startsWith('- ') ||
            lines[i].trim().startsWith('* ') ||
            lines[i].trim().startsWith('• '))
        ) {
          listItems.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
          i++;
        }
        elements.push(
          <ul
            key={`ul-${index}-${i}`}
            className="list-disc pl-5 space-y-1 text-[#30251F]"
          >
            {listItems.map((item, lIdx) => (
              <li
                key={lIdx}
                dangerouslySetInnerHTML={{
                  __html: formatInlineMarkdownToSanitizedHtml(item),
                }}
              />
            ))}
          </ul>
        );
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const listItems: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          listItems.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i++;
        }
        elements.push(
          <ol
            key={`ol-${index}-${i}`}
            className="list-decimal pl-5 space-y-1 text-[#30251F]"
          >
            {listItems.map((item, lIdx) => (
              <li
                key={lIdx}
                dangerouslySetInnerHTML={{
                  __html: formatInlineMarkdownToSanitizedHtml(item),
                }}
              />
            ))}
          </ol>
        );
        continue;
      }

      // Blockquote
      if (trimmed.startsWith('> ')) {
        elements.push(
          <blockquote
            key={`bq-${index}-${i}`}
            className="px-4 py-2 rounded-[12px] bg-[#FFF0E5] border border-[#F0DED2] text-[#7A6459] italic"
            dangerouslySetInnerHTML={{
              __html: formatInlineMarkdownToSanitizedHtml(trimmed.slice(2)),
            }}
          />
        );
        i++;
        continue;
      }

      // Regular paragraph
      elements.push(
        <p
          key={`p-${index}-${i}`}
          dangerouslySetInnerHTML={{
            __html: formatInlineMarkdownToSanitizedHtml(trimmed),
          }}
        />
      );
      i++;
    }

    return <React.Fragment key={index}>{elements}</React.Fragment>;
  });
}

export const SanitizedMarkdownRenderer = React.memo(
  function SanitizedMarkdownRenderer({ content }: { content: string }) {
    const rendered = React.useMemo(
      () => renderSanitizedMarkdownSegments(content),
      [content]
    );
    return (
      <div className="space-y-2.5 text-[15px] leading-[1.65] text-[#30251F] break-words [&_code]:font-mono [&_code]:text-[13px] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-[#F3E6DE] [&_code]:text-[#30251F] [&_pre_code]:bg-transparent [&_pre_code]:text-[#FFF4EC] [&_pre_code]:p-0 [&_a]:underline [&_a]:text-[#F47F55] hover:[&_a]:text-[#DF6842]">
        {rendered}
      </div>
    );
  }
);

/**
 * Splits streaming markdown into fence-safe top-level blocks so completed blocks
 * `0..n-2` stay memoized while only the active trailing block `n-1` re-parses on each tick.
 */
export function splitMarkdownIntoFenceSafeBlocks(content: string): string[] {
  if (!content) return [];
  const lines = content.split('\n');
  const blocks: string[] = [];
  let currentBlock: string[] = [];
  let insideFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trimStart().startsWith('```')) {
      insideFence = !insideFence;
    }

    if (!insideFence && line.trim() === '' && currentBlock.length > 0) {
      blocks.push(currentBlock.join('\n'));
      currentBlock = [];
    } else {
      currentBlock.push(line);
    }
  }

  if (currentBlock.length > 0) {
    blocks.push(currentBlock.join('\n'));
  }

  return blocks;
}

const MemoizedMarkdownBlock = React.memo(function MemoizedMarkdownBlock({
  blockText,
}: {
  blockText: string;
}) {
  const rendered = React.useMemo(() => {
    // Handle an unclosed trailing code fence gracefully during active streaming
    const fenceMatches = blockText.match(/```/g);
    const normalizedText =
      fenceMatches && fenceMatches.length % 2 === 1
        ? `${blockText}\n\`\`\``
        : blockText;
    return renderSanitizedMarkdownSegments(normalizedText);
  }, [blockText]);

  return <>{rendered}</>;
});

export const StreamingMarkdownRenderer = React.memo(
  function StreamingMarkdownRenderer({ content }: { content: string }) {
    const blocks = React.useMemo(
      () => splitMarkdownIntoFenceSafeBlocks(content),
      [content]
    );

    return (
      <div className="space-y-2.5 text-[15px] leading-[1.65] text-[#30251F] break-words [&_code]:font-mono [&_code]:text-[13px] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-[#F3E6DE] [&_code]:text-[#30251F] [&_pre_code]:bg-transparent [&_pre_code]:text-[#FFF4EC] [&_pre_code]:p-0 [&_a]:underline [&_a]:text-[#F47F55] hover:[&_a]:text-[#DF6842]">
        {blocks.map((block, index) => (
          <MemoizedMarkdownBlock key={index} blockText={block} />
        ))}
      </div>
    );
  }
);
