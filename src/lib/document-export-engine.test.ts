import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  renderMarkdownToSemanticHtml,
  computeLineDiff,
  computeDocumentMetrics,
} from './document-export-engine';

describe('document-export-engine', () => {
  it('renders headings, lists, tables, code blocks, and escapes unsafe HTML/JS links', () => {
    const md = [
      '# Title',
      '',
      'See **bold** and `code` and [safe](https://example.com) and [evil](javascript:alert(1)).',
      '',
      '- Item 1',
      '- Item 2',
      '',
      '| Col A | Col B |',
      '| --- | --- |',
      '| 1 | <script>alert(1)</script> |',
    ].join('\n');

    const html = renderMarkdownToSemanticHtml(md);
    assert.ok(html.includes('<h1>Title</h1>'));
    assert.ok(html.includes('<strong>bold</strong>'));
    assert.ok(html.includes('<code>code</code>'));
    assert.ok(html.includes('href="https://example.com"'));
    assert.ok(!html.includes('javascript:alert'));
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(html.includes('<ul><li>Item 1</li><li>Item 2</li></ul>'));
    assert.ok(html.includes('<table><thead><tr><th>Col A</th><th>Col B</th></tr></thead>'));
  });

  it('computes accurate LCS line diffs with added, removed, and unchanged counts', () => {
    const prev = 'Line A\nLine B\nLine C';
    const next = 'Line A\nLine B2\nLine C\nLine D';
    const diff = computeLineDiff(prev, next);

    assert.equal(diff.unchangedCount, 2);
    assert.equal(diff.removedCount, 1);
    assert.equal(diff.addedCount, 2);
    assert.ok(diff.lines.some((l) => l.kind === 'removed' && l.text === 'Line B'));
    assert.ok(diff.lines.some((l) => l.kind === 'added' && l.text === 'Line B2'));
    assert.ok(diff.lines.some((l) => l.kind === 'added' && l.text === 'Line D'));
  });

  it('computes word count, reading time, and heading count accurately', () => {
    const metrics = computeDocumentMetrics('# Heading\n\nOne two three four five.');
    assert.equal(metrics.headingCount, 1);
    assert.equal(metrics.words, 7);
    assert.equal(metrics.readingMinutes, 1);
  });
});
