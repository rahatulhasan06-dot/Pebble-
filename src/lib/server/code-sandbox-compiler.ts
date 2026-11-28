import * as esbuild from 'esbuild';

export interface SandboxInputFile {
  path: string;
  content: string;
}

export interface SandboxCompileDiagnostic {
  path: string;
  line: number;
  column: number;
  message: string;
}

export interface SandboxCompiledFile {
  path: string;
  code: string;
  loader: 'ts' | 'tsx' | 'jsx' | 'js' | 'json';
}

export interface SandboxCompileResult {
  ok: boolean;
  compiledFiles: SandboxCompiledFile[];
  diagnostics: SandboxCompileDiagnostic[];
  error?: string;
}

const MAX_FILES = 40;
const MAX_SINGLE_FILE_BYTES = 200 * 1024;
const MAX_TOTAL_BYTES = 1_500 * 1024;

function resolveLoader(filePath: string): 'ts' | 'tsx' | 'jsx' | 'js' | 'json' | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts') && !lower.endsWith('.d.ts')) return 'ts';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'js';
  if (lower.endsWith('.json')) return 'json';
  return null;
}

function normalizeSafeRelativePath(raw: string): string | null {
  const cleaned = String(raw || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
    return null;
  }
  return cleaned;
}

/**
 * Compiles and validates virtual workspace files purely in memory with esbuild.transform.
 * Never writes to disk or spawns shell commands.
 */
export async function compileVirtualWorkspaceFiles(
  rawFiles: unknown
): Promise<SandboxCompileResult> {
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
    return {
      ok: false,
      compiledFiles: [],
      diagnostics: [],
      error: 'Expected a non-empty files array.',
    };
  }

  if (rawFiles.length > MAX_FILES) {
    return {
      ok: false,
      compiledFiles: [],
      diagnostics: [],
      error: `Too many files (${rawFiles.length}). Maximum supported is ${MAX_FILES}.`,
    };
  }

  const sanitizedFiles: SandboxInputFile[] = [];
  let totalBytes = 0;

  for (const item of rawFiles) {
    if (!item || typeof item !== 'object') {
      return {
        ok: false,
        compiledFiles: [],
        diagnostics: [],
        error: 'Each file entry must be an object with path and content.',
      };
    }

    const maybePath = normalizeSafeRelativePath((item as { path?: string }).path || '');
    const maybeContent = (item as { content?: unknown }).content;
    if (!maybePath || typeof maybeContent !== 'string') {
      return {
        ok: false,
        compiledFiles: [],
        diagnostics: [],
        error: 'Invalid file path or non-string content.',
      };
    }

    const byteLen = Buffer.byteLength(maybeContent, 'utf8');
    if (byteLen > MAX_SINGLE_FILE_BYTES) {
      return {
        ok: false,
        compiledFiles: [],
        diagnostics: [],
        error: `File "${maybePath}" exceeds the 200KB single-file compile limit.`,
      };
    }
    totalBytes += byteLen;
    if (totalBytes > MAX_TOTAL_BYTES) {
      return {
        ok: false,
        compiledFiles: [],
        diagnostics: [],
        error: 'Total project size exceeds the 1.5MB sandbox compile limit.',
      };
    }

    sanitizedFiles.push({ path: maybePath, content: maybeContent });
  }

  const compiledFiles: SandboxCompiledFile[] = [];
  const diagnostics: SandboxCompileDiagnostic[] = [];

  for (const file of sanitizedFiles) {
    const loader = resolveLoader(file.path);
    if (!loader) continue;

    if (loader === 'json') {
      try {
        JSON.parse(file.content);
        compiledFiles.push({ path: file.path, code: file.content, loader: 'json' });
      } catch (err) {
        diagnostics.push({
          path: file.path,
          line: 1,
          column: 1,
          message: err instanceof Error ? err.message : 'Invalid JSON syntax',
        });
      }
      continue;
    }

    try {
      const transformed = await esbuild.transform(file.content, {
        loader,
        sourcefile: file.path,
        target: 'es2020',
        format: 'esm',
        jsx: 'transform',
      });
      compiledFiles.push({
        path: file.path,
        code: transformed.code,
        loader,
      });
    } catch (err: unknown) {
      const esbuildErr = err as {
        errors?: Array<{
          text?: string;
          location?: { line?: number; column?: number } | null;
        }>;
        message?: string;
      };
      if (Array.isArray(esbuildErr?.errors) && esbuildErr.errors.length > 0) {
        for (const e of esbuildErr.errors) {
          diagnostics.push({
            path: file.path,
            line: e.location?.line ?? 1,
            column: (e.location?.column ?? 0) + 1,
            message: e.text || 'Syntax error',
          });
        }
      } else {
        diagnostics.push({
          path: file.path,
          line: 1,
          column: 1,
          message:
            err instanceof Error ? err.message : 'Failed to compile file.',
        });
      }
    }
  }

  return {
    ok: diagnostics.length === 0,
    compiledFiles,
    diagnostics,
  };
}
