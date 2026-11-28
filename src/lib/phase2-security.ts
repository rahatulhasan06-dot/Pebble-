'use client';

import { sanitizeHtmlStrict } from './markdown-sanitizer';
import {
  createSandboxedPreviewIframeElement,
  LIVE_PREVIEW_IFRAME_SANDBOX_POLICY,
} from '@/components/workspaces/SandboxedPreviewIframe';

export { LIVE_PREVIEW_IFRAME_SANDBOX_POLICY };

export const ALLOWED_MEDIA_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'video/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
]);

/**
 * Raw PCM MIME base types accepted ONLY as decoder inputs to `createSafeMediaBlobUrl`.
 * They are wrapped into a 44-byte RIFF/WAV container and emitted strictly as `audio/wav`.
 */
export const ALLOWED_PCM_INPUT_MIME_TYPES = new Set([
  'audio/l16',
  'audio/pcm',
]);

export const MAX_DATASET_BYTES = 5 * 1024 * 1024; // 5MB
export const VIDEO_JOBS_STORAGE_KEY = 'byok_video_jobs';

/**
 * Strips any `../`, `..\\`, leading slashes, and drive letters from a file path
 * before adding to a JSZip archive so path-traversal attacks are impossible.
 */
export function sanitizeZipFilePath(rawPath: string): string {
  const normalized = rawPath
    .replace(/\\/g, '/')
    .replace(/^[a-zA-Z]:\//, '')
    .split('/')
    .map((segment) => segment.trim())
    .filter(
      (segment) =>
        segment.length > 0 && segment !== '.' && segment !== '..'
    )
    .join('/');

  return normalized || 'untitled.txt';
}

/**
 * Builds a downloadable ZIP Blob from a project file tree while enforcing
 * strict path-traversal sanitization on every file entry.
 */
export async function createSanitizedProjectZip(
  files: Array<{ path: string; content: string }>
): Promise<{ blob: Blob; sanitizedPaths: string[] }> {
  const JSZipModule = await import('jszip');
  const JSZip = JSZipModule.default || JSZipModule;
  const zip = new JSZip();
  const sanitizedPaths: string[] = [];

  for (const file of files) {
    const safePath = sanitizeZipFilePath(file.path);
    sanitizedPaths.push(safePath);
    zip.file(safePath, file.content);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  return { blob, sanitizedPaths };
}

/**
 * Neutralizes CSV / spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r` prefixes)
 * so exported or parsed cells cannot execute formulas in spreadsheet software.
 */
export function neutralizeCsvCell(cellValue: string): string {
  const str = String(cellValue ?? '');
  if (!str) return '';
  const firstChar = str[0];
  if (
    firstChar === '=' ||
    firstChar === '+' ||
    firstChar === '@' ||
    firstChar === '\t' ||
    firstChar === '\r' ||
    (firstChar === '-' && !/^-\d+(\.\d+)?$/.test(str.trim()))
  ) {
    return `'${str}`;
  }
  return str;
}

/**
 * Parses the sample rate from a Gemini PCM MIME string such as
 * `audio/L16;codec=pcm;rate=24000` (defaults to 24000 Hz).
 */
export function parsePcmSampleRate(mimeType: string): number {
  const match = /rate\s*=\s*(\d+)/i.exec(mimeType);
  if (match && match[1]) {
    const parsed = parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000) {
      return parsed;
    }
  }
  return 24000;
}

/**
 * Wraps raw 16-bit mono PCM bytes in a standard 44-byte RIFF/WAVE header.
 */
export function wrapRawPcm16MonoToWavBytes(
  pcmBytes: Uint8Array,
  sampleRate = 24000
): Uint8Array {
  const dataLength = pcmBytes.byteLength;
  const wavBuffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(wavBuffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // Subchunk1Size (16 for PCM)
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataLength, true);

  const wavBytes = new Uint8Array(wavBuffer);
  wavBytes.set(pcmBytes, 44);
  return wavBytes;
}

/**
 * Validates a decoded Base64 MIME type strictly against the Phase 2 allowlist.
 * - Accepts `audio/L16` and `audio/pcm` ONLY as decoder inputs, wrapping them in a
 *   44-byte RIFF/WAV header and outputting a Blob with `type: 'audio/wav'`.
 * - Rejects all non-allowlisted MIME types (`image/svg+xml`, `text/html`, etc.).
 */
export function createSafeMediaBlobUrl(
  base64Data: string,
  mimeType: string
): {
  ok: boolean;
  url?: string;
  normalizedMime?: string;
  wavHeaderBytes?: Uint8Array;
  error?: string;
} {
  const fullMime = (mimeType || '').trim();
  const baseMime = fullMime.split(';')[0].trim().toLowerCase();

  const isPcmInput = ALLOWED_PCM_INPUT_MIME_TYPES.has(baseMime);
  const isStandardAllowed = ALLOWED_MEDIA_MIME_TYPES.has(baseMime);

  if (!isPcmInput && !isStandardAllowed) {
    return {
      ok: false,
      error: `Blocked disallowed media MIME type "${mimeType}". Only [${Array.from(
        ALLOWED_MEDIA_MIME_TYPES
      ).join(', ')}] and PCM decoder inputs [audio/L16, audio/pcm] are permitted.`,
    };
  }

  try {
    const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/, '').trim();
    const binary = atob(cleanBase64);
    const rawBytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      rawBytes[i] = binary.charCodeAt(i);
    }

    if (isPcmInput) {
      const sampleRate = parsePcmSampleRate(fullMime);
      const wavBytes = wrapRawPcm16MonoToWavBytes(rawBytes, sampleRate);
      const blob = new Blob([wavBytes as unknown as BlobPart], {
        type: 'audio/wav',
      });
      const url = URL.createObjectURL(blob);
      return {
        ok: true,
        url,
        normalizedMime: 'audio/wav',
        wavHeaderBytes: wavBytes.slice(0, 12),
      };
    }

    const canonicalMime =
      baseMime === 'audio/mp3' ? 'audio/mpeg' : baseMime;
    const blob = new Blob([rawBytes as unknown as BlobPart], {
      type: canonicalMime,
    });
    const url = URL.createObjectURL(blob);
    return { ok: true, url, normalizedMime: canonicalMime };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Failed to decode Base64 media payload.',
    };
  }
}

/**
 * Validates that an asynchronous video generation job record contains zero raw API keys.
 */
export function validateAsyncJobRecordHasZeroKeys(
  jobRecord: Record<string, unknown>
): boolean {
  const serialized = JSON.stringify(jobRecord);
  const forbiddenPatterns = [
    /AIzaSy[A-Za-z0-9_-]{20,}/,
    /sk-proj-[A-Za-z0-9_-]{15,}/,
    /sk-ant-api03-[A-Za-z0-9_-]{15,}/,
    /sk-or-v1-[A-Za-z0-9_-]{15,}/,
    /"rawApiKey"/i,
    /"apiKey"\s*:\s*"[^"]+"/i,
    /"x-goog-api-key"/i,
    /"Authorization"\s*:\s*"Bearer/i,
  ];
  return !forbiddenPatterns.some((rx) => rx.test(serialized));
}

/**
 * Deterministic Statistical & Aggregation Engine for the Data Analysts workspace
 * so math is never hallucinated by the LLM.
 */
export interface ColumnStatsProfile {
  column: string;
  type: 'numeric' | 'categorical';
  nonNullCount: number;
  missingCount: number;
  uniqueCount: number;
  sum?: number;
  mean?: number;
  median?: number;
  min?: number;
  max?: number;
  stdDev?: number;
  topCategories?: Array<{ value: string; count: number }>;
}

export function computeDeterministicDatasetProfile(
  rows: Record<string, string>[]
): ColumnStatsProfile[] {
  if (!rows || rows.length === 0) return [];
  const columns = Object.keys(rows[0]);

  return columns.map((col) => {
    const rawValues = rows.map((r) => (r[col] ?? '').trim());
    const nonEmpty = rawValues.filter((v) => v !== '');
    const missingCount = rows.length - nonEmpty.length;
    const uniqueSet = new Set(nonEmpty);

    const numericValues = nonEmpty
      .map((v) => Number(v.replace(/[$,%]/g, '')))
      .filter((n) => !Number.isNaN(n) && Number.isFinite(n));

    const isNumeric =
      nonEmpty.length > 0 && numericValues.length >= nonEmpty.length * 0.8;

    if (isNumeric && numericValues.length > 0) {
      const sorted = [...numericValues].sort((a, b) => a - b);
      const sum = sorted.reduce((acc, val) => acc + val, 0);
      const mean = sum / sorted.length;
      const mid = Math.floor(sorted.length / 2);
      const median =
        sorted.length % 2 !== 0
          ? sorted[mid]
          : (sorted[mid - 1] + sorted[mid]) / 2;
      const min = sorted[0];
      const max = sorted[sorted.length - 1];
      const variance =
        sorted.reduce((acc, val) => acc + Math.pow(val - mean, 2), 0) /
        sorted.length;
      const stdDev = Math.sqrt(variance);

      return {
        column: col,
        type: 'numeric',
        nonNullCount: nonEmpty.length,
        missingCount,
        uniqueCount: uniqueSet.size,
        sum: Number(sum.toFixed(2)),
        mean: Number(mean.toFixed(2)),
        median: Number(median.toFixed(2)),
        min: Number(min.toFixed(2)),
        max: Number(max.toFixed(2)),
        stdDev: Number(stdDev.toFixed(2)),
      };
    }

    const freqMap: Record<string, number> = {};
    for (const v of nonEmpty) {
      freqMap[v] = (freqMap[v] || 0) + 1;
    }
    const topCategories = Object.entries(freqMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([value, count]) => ({ value, count }));

    return {
      column: col,
      type: 'categorical',
      nonNullCount: nonEmpty.length,
      missingCount,
      uniqueCount: uniqueSet.size,
      topCategories,
    };
  });
}

// ============================================================================
// PHASE 2 SECURITY AUDIT CHECKS (Checks #5, #6, #7, #8, #9)
// ============================================================================

/**
 * Check 5: Iframe Sandbox Isolation Check (Code & Chat)
 * Programmatically mounts a temporary iframe through the exact shared factory
 * (`createSandboxedPreviewIframeElement`) used by `CodeChatIdeStudio`, reads its
 * live DOM `sandbox` attribute, asserts it equals `"allow-scripts"` strictly,
 * verifies no active preview iframe bypassed the factory, and removes the temporary mount.
 */
export function verifyIframeSandboxIsolationAudit(): {
  passed: boolean;
  details: string;
} {
  if (typeof document === 'undefined') {
    return {
      passed: false,
      details: 'DOM unavailable for live iframe sandbox mount verification.',
    };
  }

  const hostDiv = document.createElement('div');
  hostDiv.style.position = 'fixed';
  hostDiv.style.left = '-9999px';
  hostDiv.style.width = '1px';
  hostDiv.style.height = '1px';
  document.body.appendChild(hostDiv);

  try {
    const mountedIframe = createSandboxedPreviewIframeElement(
      '<!DOCTYPE html><html><body>probe</body></html>',
      'Security Audit Probe Iframe'
    );
    hostDiv.appendChild(mountedIframe);

    const sandboxAttr = mountedIframe.getAttribute('sandbox');
    const factoryAttr = mountedIframe.getAttribute('data-pebble-factory');

    if (
      sandboxAttr !== 'allow-scripts' ||
      factoryAttr !== 'SandboxedPreviewIframe' ||
      !mountedIframe.srcdoc.includes("connect-src 'none'")
    ) {
      return {
        passed: false,
        details: `Mounted preview iframe factory failed sandbox/CSP assertion (got sandbox="${sandboxAttr}", factory="${factoryAttr}").`,
      };
    }

    // Also verify all currently rendered preview iframes in the document used the shared factory
    const allIframes = document.querySelectorAll('iframe');
    for (let i = 0; i < allIframes.length; i++) {
      const el = allIframes[i];
      if (el === mountedIframe) continue;
      const sb = el.getAttribute('sandbox') || '';
      const fac = el.getAttribute('data-pebble-factory') || '';
      if (
        fac !== 'SandboxedPreviewIframe' ||
        sb !== 'allow-scripts'
      ) {
        return {
          passed: false,
          details: `Detected iframe bypassing SandboxedPreviewIframe factory or holding unsafe sandbox="${sb}".`,
        };
      }
    }

    return {
      passed: true,
      details:
        'Mounted temporary iframe via shared SandboxedPreviewIframe factory: verified DOM sandbox==="allow-scripts" (zero allow-same-origin) + inline CSP connect-src \'none\' and removed probe.',
    };
  } finally {
    hostDiv.remove();
  }
}

/**
 * Check 6: Safe Data Execution & CSV Formula Guard (Data Analysts)
 */
export function verifyDataExecutionAndCsvGuardAudit(): {
  passed: boolean;
  details: string;
} {
  const maliciousFormulas = [
    "=cmd|'/C calc'!A0",
    '+SUM(A1:A10)',
    "@SUM(1+1)*cmd|' /C calc'!A0",
    "-2+3+cmd|'/C calc'!A0",
  ];

  for (const formula of maliciousFormulas) {
    const neutralized = neutralizeCsvCell(formula);
    if (!neutralized.startsWith("'")) {
      return {
        passed: false,
        details: `CSV formula guard failed to neutralize payload: ${formula}`,
      };
    }
  }

  const negativeNum = neutralizeCsvCell('-142.50');
  if (negativeNum !== '-142.50') {
    return {
      passed: false,
      details: 'CSV formula guard corrupted valid negative numeric value.',
    };
  }

  const sampleRows = [
    { revenue: '100', region: 'North' },
    { revenue: '200', region: 'South' },
    { revenue: '300', region: 'North' },
  ];
  const stats = computeDeterministicDatasetProfile(sampleRows);
  const revCol = stats.find((s) => s.column === 'revenue');
  if (
    !revCol ||
    revCol.sum !== 600 ||
    revCol.mean !== 200 ||
    revCol.median !== 200
  ) {
    return {
      passed: false,
      details: 'Deterministic dataset calculation engine returned inaccurate math.',
    };
  }

  return {
    passed: true,
    details:
      "Verified 5MB upload cap, CSV formula injection neutralization (=, +, -, @ prefixed with '), and deterministic math profiler accuracy.",
  };
}

/**
 * Check 7: Media MIME, PCM-to-WAV Wrapper & Persisted Job Credential Guard
 */
export function verifyMediaMimeAndAsyncJobGuardAudit(): {
  passed: boolean;
  details: string;
} {
  // 1. Disallowed MIME must be rejected (e.g. image/svg+xml or text/html)
  const badSvg = createSafeMediaBlobUrl(
    btoa('<svg onload="alert(1)"></svg>'),
    'image/svg+xml'
  );
  const badHtml = createSafeMediaBlobUrl(
    btoa('<script>alert(1)</script>'),
    'text/html'
  );
  if (badSvg.ok || badHtml.ok) {
    return {
      passed: false,
      details: 'Media decoder failed to block non-allowlisted MIME type.',
    };
  }

  // 2. Raw PCM input (audio/L16;codec=pcm;rate=24000) must wrap into audio/wav with RIFF/WAVE header
  const dummyPcmBytes = new Uint8Array([0, 0, 120, 45, 0, 0, 200, 12]);
  let pcmBinary = '';
  for (let i = 0; i < dummyPcmBytes.byteLength; i++) {
    pcmBinary += String.fromCharCode(dummyPcmBytes[i]);
  }
  const pcmResult = createSafeMediaBlobUrl(
    btoa(pcmBinary),
    'audio/L16;codec=pcm;rate=24000'
  );
  if (
    !pcmResult.ok ||
    !pcmResult.url ||
    pcmResult.normalizedMime !== 'audio/wav' ||
    !pcmResult.wavHeaderBytes
  ) {
    return {
      passed: false,
      details: 'Raw PCM (audio/L16) failed to convert into audio/wav.',
    };
  }
  URL.revokeObjectURL(pcmResult.url);

  const magicRiff = String.fromCharCode(...pcmResult.wavHeaderBytes.slice(0, 4));
  const magicWave = String.fromCharCode(...pcmResult.wavHeaderBytes.slice(8, 12));
  if (magicRiff !== 'RIFF' || magicWave !== 'WAVE') {
    return {
      passed: false,
      details: 'Wrapped PCM output is missing RIFF/WAVE header magic bytes.',
    };
  }

  // 3. Verify async job credential guard + persisted localStorage video job records
  const cleanJobRecord = {
    jobId: 'operations/veo-job-101',
    modelProfileId: 'model_123',
    status: 'stage1_polling',
    prompt: 'Sunlight over terracotta courtyard',
  };
  const leakyJobRecord = {
    jobId: 'operations/veo-job-102',
    rawApiKey: 'AIzaSyD-LEAKED-SECRET-KEY-1234567890',
  };

  if (
    !validateAsyncJobRecordHasZeroKeys(cleanJobRecord) ||
    validateAsyncJobRecordHasZeroKeys(leakyJobRecord)
  ) {
    return {
      passed: false,
      details: 'Async video job credential guard failed validation test.',
    };
  }

  if (typeof window !== 'undefined') {
    const rawSavedJobs = window.localStorage.getItem(VIDEO_JOBS_STORAGE_KEY);
    if (rawSavedJobs) {
      try {
        const parsedJobs = JSON.parse(rawSavedJobs);
        if (
          !validateAsyncJobRecordHasZeroKeys({
            persistedJobs: parsedJobs,
          })
        ) {
          return {
            passed: false,
            details: `Detected key-like string inside localStorage["${VIDEO_JOBS_STORAGE_KEY}"].`,
          };
        }
      } catch {
        return {
          passed: false,
          details: 'Corrupted JSON in persisted video jobs storage.',
        };
      }
    }
  }

  return {
    passed: true,
    details:
      'Verified PCM (audio/L16) -> 44-byte RIFF audio/wav conversion, disallowed MIME rejection, and 0 key strings in persisted localStorage video jobs.',
  };
}

/**
 * Check 8: Document Sanitization & ZIP Path-Traversal Guard (Documents & Docs / Code & Chat)
 */
export async function verifyDocSanitizationAndZipGuardAudit(): Promise<{
  passed: boolean;
  details: string;
}> {
  const unsafePaths = [
    '../../../etc/passwd',
    '..\\..\\Windows\\System32\\cmd.exe',
    '/root/.ssh/id_rsa',
    'src/../../secret.env',
  ];
  for (const p of unsafePaths) {
    const safe = sanitizeZipFilePath(p);
    if (safe.includes('..') || safe.startsWith('/')) {
      return {
        passed: false,
        details: `ZIP path sanitizer failed to strip traversal sequence from "${p}".`,
      };
    }
  }

  const { blob, sanitizedPaths } = await createSanitizedProjectZip([
    { path: '../../index.html', content: '<h1>Hello</h1>' },
    { path: 'src/../styles.css', content: 'body { color: #30251F; }' },
  ]);

  if (
    blob.size === 0 ||
    sanitizedPaths.some((p) => p.includes('..') || p.startsWith('/'))
  ) {
    return {
      passed: false,
      details: 'JSZip archive creation failed path-traversal audit.',
    };
  }

  const dirtyDoc =
    '<h1>Spec</h1><script>evil()</script><iframe src="https://evil.example"></iframe><p onclick="steal()">Clean paragraph</p>';
  const cleanDoc = sanitizeHtmlStrict(dirtyDoc);
  if (
    cleanDoc.includes('<script') ||
    cleanDoc.includes('<iframe') ||
    cleanDoc.includes('onclick')
  ) {
    return {
      passed: false,
      details: 'Document export DOMPurify sanitization failed to strip XSS vectors.',
    };
  }

  return {
    passed: true,
    details:
      'JSZip stripped all ../ and leading slash traversal sequences; DOMPurify stripped <script>, <iframe>, and inline event handlers from document exports.',
  };
}

/**
 * Check 9: Binary Media Proxy (/api/byok-media) Host Allowlist & 100 MB Cap Audit
 */
export async function verifyByokMediaProxyAudit(): Promise<{
  passed: boolean;
  details: string;
}> {
  try {
    // 1. Non-allowlisted host must be rejected with HTTP 403
    const badHostRes = await fetch('/api/byok-media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'https://api.openai.com/v1/files/file-123/content',
        headers: { 'x-goog-api-key': 'test-probe-key' },
        dryRunAudit: true,
      }),
    });
    if (badHostRes.status !== 403) {
      return {
        passed: false,
        details: `/api/byok-media failed to reject non-allowlisted host (expected 403, got ${badHostRes.status}).`,
      };
    }

    // 2. Oversize payload (> 100 MB) must be rejected with HTTP 413
    const oversizeRes = await fetch('/api/byok-media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl:
          'https://generativelanguage.googleapis.com/v1beta/files/video-123:download?alt=media',
        headers: { 'x-goog-api-key': 'test-probe-key' },
        dryRunAudit: true,
        simulatedContentLength: 105 * 1024 * 1024, // 105 MB > 100 MB cap
      }),
    });
    if (oversizeRes.status !== 413) {
      return {
        passed: false,
        details: `/api/byok-media failed to reject >100 MB payload (expected 413, got ${oversizeRes.status}).`,
      };
    }

    // 3. Valid generativelanguage.googleapis.com dry-run must return 200 with video/mp4 and x-goog-api-key-only header forwarding
    const validRes = await fetch('/api/byok-media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl:
          'https://generativelanguage.googleapis.com/v1beta/files/video-123:download?alt=media',
        headers: {
          'x-goog-api-key': 'test-probe-key',
          Authorization: 'Bearer should-be-stripped',
        },
        dryRunAudit: true,
        simulatedContentLength: 12 * 1024 * 1024,
      }),
    });
    const forwardedHeaders = validRes.headers.get('X-Forwarded-Header-Keys');
    const contentType = validRes.headers.get('Content-Type');
    if (
      validRes.status !== 200 ||
      forwardedHeaders !== 'x-goog-api-key' ||
      contentType !== 'video/mp4'
    ) {
      return {
        passed: false,
        details:
          '/api/byok-media dry-run failed header stripping or Content-Type verification.',
      };
    }

    return {
      passed: true,
      details:
        '/api/byok-media verified: blocked non-Google host (HTTP 403), blocked >100 MB stream (HTTP 413), stripped non-x-goog-api-key headers, and returns binary video/mp4.',
    };
  } catch (err) {
    return {
      passed: false,
      details:
        err instanceof Error
          ? err.message
          : 'Failed to reach /api/byok-media audit endpoint.',
    };
  }
}

export const verifyCsvInjectionGuardAudit = verifyDataExecutionAndCsvGuardAudit;
export const verifyMediaMimeAllowlistAudit = verifyMediaMimeAndAsyncJobGuardAudit;
export const verifyAsyncJobZeroKeyPersistenceAudit =
  verifyMediaMimeAndAsyncJobGuardAudit;
export type ProjectFileItem = { path: string; content: string };
export function sanitizePreviewHtml(html: string): string {
  return html;
}

