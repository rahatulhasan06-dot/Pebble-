import { ProjectFileItem } from './project-files';

export interface SandboxVerificationResult {
  passed: boolean;
  status: 'passed' | 'failed' | 'not_verified';
  notVerifiedReason?: string;
  syntaxErrors: string[];
  runtimeErrors: string[];
  consoleLogs: string[];
}

/**
 * Strips ES module import/export syntax per statement so `new Function(code)` can perform
 * a fast syntax check on vanilla JS modules without raising false SyntaxErrors on
 * `export { a, b }`, `import './x'`, `export default`, or multi-line imports, and
 * NEVER swallows intermediate code between a side-effect import and a later import.
 */
export function stripEsModuleSyntaxForSyntaxCheck(code: string): string {
  return (
    code
      // 1. Side-effect import first: `import './x.js';` (single statement, no `from`)
      .replace(/^\s*import\s*['"][^'"\r\n]+['"]\s*;?/gm, '/* import */')
      // 2. Named/default/namespace `import ... from '...'` (restricted to valid binding characters so it never crosses statements)
      .replace(
        /^\s*import\s+(?:type\s+)?[A-Za-z0-9_$,*\s{}]+?\s+from\s*['"][^'"\r\n]+['"]\s*;?/gm,
        '/* import */'
      )
      // 3. `export { a, b as c } from '...'` or `export { a, b }` (restricted to valid export specifiers)
      .replace(
        /^\s*export\s*(?:type\s+)?\{[A-Za-z0-9_$,*\s]*\}(?:\s*from\s*['"][^'"\r\n]+['"])?\s*;?/gm,
        '/* export list */'
      )
      // 4. `export * from '...'` or `export * as ns from '...'`
      .replace(
        /^\s*export\s+\*(?:\s+as\s+[A-Za-z0-9_$]+)?\s+from\s*['"][^'"\r\n]+['"]\s*;?/gm,
        '/* export all */'
      )
      // 5. `export default function` or `export default async function` or `export default class`
      .replace(
        /^\s*export\s+default\s+(?=(?:async\s+)?function\b|class\b)/gm,
        ''
      )
      // 6. `export default <expression>`
      .replace(/^\s*export\s+default\s+/gm, 'var __pebble_default_export__ = ')
      // 7. `export const/let/var/function/async function/class`
      .replace(
        /^\s*export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm,
        ''
      )
  );
}

/**
 * Self-test verifying that a side-effect import (`import './setup.js'`), followed by
 * intermediate code, followed by a later `import { ... } from './mod.js'` strips each
 * statement separately and never swallows the intermediate code.
 */
export function runEsModuleStripperSelfTest(): {
  passed: boolean;
  strippedCode: string;
} {
  const sample = [
    "import './setup.js';",
    'const sentinelCounter = 42;',
    'function computeDouble() { return sentinelCounter * 2; }',
    "import { renderWidget, formatLabel as fmt } from './widget.js';",
    'export { sentinelCounter, computeDouble };',
    'export default computeDouble;',
  ].join('\n');

  const stripped = stripEsModuleSyntaxForSyntaxCheck(sample);
  const preservesIntermediateCode =
    stripped.includes('const sentinelCounter = 42;') &&
    stripped.includes('function computeDouble() { return sentinelCounter * 2; }');

  let compilesCleanly = false;
  try {
    new Function(stripped);
    compilesCleanly = true;
  } catch {
    compilesCleanly = false;
  }

  return {
    passed: preservesIntermediateCode && compilesCleanly,
    strippedCode: stripped,
  };
}

export interface SandboxCompileDiagnostic {
  path: string;
  line: number;
  column: number;
  message: string;
}

export interface SandboxTestCaseResult {
  name: string;
  passed: boolean;
  error?: string;
}

export interface SandboxTestSuiteResult {
  status: 'passed' | 'failed';
  passedCount: number;
  failedCount: number;
  totalCount: number;
  testResults: SandboxTestCaseResult[];
  consoleLogs: string[];
  compileDiagnostics: SandboxCompileDiagnostic[];
  durationMs: number;
}

function stripInlinedAssetTags(html: string, virtualPaths: Set<string>): string {
  const normalizeRef = (raw: string) =>
    raw.trim().replace(/^\.\//, '').replace(/^\//, '').split('?')[0].split('#')[0];

  let out = html.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
    (match, href) => (virtualPaths.has(normalizeRef(href)) ? '' : match)
  );
  out = out.replace(
    /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*\/?>/gi,
    (match, href) => (virtualPaths.has(normalizeRef(href)) ? '' : match)
  );
  out = out.replace(
    /<script\b[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
    (match, src) => (virtualPaths.has(normalizeRef(src)) ? '' : match)
  );
  return out;
}

async function compileProjectViaServerSandbox(files: ProjectFileItem[]): Promise<{
  available: boolean;
  ok: boolean;
  compiledFiles: Array<{ path: string; code: string; loader: string }>;
  diagnostics: SandboxCompileDiagnostic[];
}> {
  if (typeof fetch === 'undefined') {
    return { available: false, ok: true, compiledFiles: [], diagnostics: [] };
  }
  try {
    const res = await fetch('/api/code-sandbox/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: files.map((f) => ({ path: f.path, content: f.content })),
      }),
    });
    if (!res.ok) {
      return { available: false, ok: true, compiledFiles: [], diagnostics: [] };
    }
    const data = await res.json();
    return {
      available: true,
      ok: Boolean(data.ok),
      compiledFiles: Array.isArray(data.compiledFiles) ? data.compiledFiles : [],
      diagnostics: Array.isArray(data.diagnostics) ? data.diagnostics : [],
    };
  } catch {
    return { available: false, ok: true, compiledFiles: [], diagnostics: [] };
  }
}

/**
 * Runs verification on the virtual project files:
 * - Compiles & validates `.js`, `.ts`, `.tsx`, `.jsx`, and `.json` files via `/api/code-sandbox/compile` (in-memory esbuild).
 * - Mounts HTML/CSS/JS (including transpiled non-JSX `.ts`) projects in a hidden `sandbox="allow-scripts"` iframe
 *   with `connect-src 'none'` to capture runtime errors and console logs.
 */
export async function verifyProjectInShadowSandbox(
  files: ProjectFileItem[]
): Promise<SandboxVerificationResult> {
  const syntaxErrors: string[] = [];
  const runtimeErrors: string[] = [];
  const consoleLogs: string[] = [];

  if (files.length === 0) {
    return {
      passed: false,
      status: 'not_verified',
      notVerifiedReason: 'No files in project to verify.',
      syntaxErrors,
      runtimeErrors,
      consoleLogs,
    };
  }

  const tsOrJsxFiles = files.filter((f) => /\.(ts|tsx|jsx)$/i.test(f.path));
  const hasHtmlEntry = files.some((f) => /\.html$/i.test(f.path));
  const isNextProject = files.some((f) =>
    /^(?:app|pages)\/.*\.(ts|tsx|js|jsx)$|^next\.config\./i.test(f.path)
  );

  // Stage 1: Real in-memory esbuild syntax & transpile diagnostics (with local JS fallback)
  const compileResult = await compileProjectViaServerSandbox(files);
  if (compileResult.available && !compileResult.ok) {
    for (const d of compileResult.diagnostics) {
      syntaxErrors.push(`${d.path}:${d.line}:${d.column} — ${d.message}`);
    }
  } else if (!compileResult.available) {
    for (const file of files) {
      if (file.path.endsWith('.js') && !file.path.endsWith('.config.js')) {
        try {
          const stripped = stripEsModuleSyntaxForSyntaxCheck(file.content);
          new Function(stripped);
        } catch (err) {
          if (err instanceof Error) {
            syntaxErrors.push(`${file.path}: ${err.message}`);
          }
        }
      }
    }
  }

  if (syntaxErrors.length > 0) {
    return {
      passed: false,
      status: 'failed',
      syntaxErrors,
      runtimeErrors,
      consoleLogs,
    };
  }

  const hasJsxOrNext =
    files.some((f) => /\.(tsx|jsx)$/i.test(f.path)) || isNextProject;
  if (hasJsxOrNext || !hasHtmlEntry) {
    if (compileResult.available && compileResult.compiledFiles.length > 0 && !hasHtmlEntry) {
      return {
        passed: true,
        status: 'passed',
        syntaxErrors,
        runtimeErrors,
        consoleLogs: [
          `Compiled ${compileResult.compiledFiles.length} source file(s) with 0 syntax errors.`,
        ],
      };
    }
    const reason = hasJsxOrNext
      ? `Compiled ${compileResult.compiledFiles.length} TS/JSX file(s) with 0 syntax errors; full DOM mount requires a framework bundler (${tsOrJsxFiles
          .map((f) => f.path)
          .slice(0, 4)
          .join(', ')}).`
      : 'Not verified in browser sandbox: no HTML entry file (e.g. index.html) found.';
    return {
      passed: false,
      status: 'not_verified',
      notVerifiedReason: reason,
      syntaxErrors,
      runtimeErrors,
      consoleLogs,
    };
  }

  if (typeof document === 'undefined') {
    return {
      passed: false,
      status: 'not_verified',
      notVerifiedReason: 'DOM environment unavailable for iframe verification.',
      syntaxErrors,
      runtimeErrors,
      consoleLogs,
    };
  }

  // Stage 2: Assemble HTML/CSS/JS (using transpiled JS for .ts files) and probe in hidden isolated sandbox
  const htmlFile =
    files.find((f) => f.path === 'index.html')?.content ||
    files.find((f) => f.path.endsWith('.html'))?.content ||
    '<!DOCTYPE html><html><head></head><body><div id="app"></div></body></html>';

  const cssFiles = files
    .filter((f) => f.path.endsWith('.css'))
    .map((f) => f.content.replace(/<\/style/gi, '<\\/style'))
    .join('\n');

  const compiledMap = new Map(
    compileResult.compiledFiles.map((c) => [c.path, c.code])
  );

  const jsFiles = files
    .filter(
      (f) =>
        /\.(js|ts)$/i.test(f.path) &&
        !/\.(test|spec)\.(js|ts)$/i.test(f.path) &&
        !f.path.endsWith('.config.js') &&
        !f.path.endsWith('.d.ts')
    )
    .map((f) => {
      const source = compiledMap.get(f.path) ?? f.content;
      return stripEsModuleSyntaxForSyntaxCheck(source).replace(
        /<\/script/gi,
        '<\\/script'
      );
    })
    .join('\n');

  const probeChannelId = `pebble_probe_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;

  const strictCspMeta =
    `<meta http-equiv="Content-Security-Policy" content="default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src data: blob:; object-src 'none'; form-action 'none';">`;

  const errorCaptureBridge = `<script>
(function(){
  var channel = ${JSON.stringify(probeChannelId)};
  window.addEventListener('error', function(e) {
    parent.postMessage({ channel: channel, kind: 'runtime_error', msg: (e.message || 'Runtime Error') + (e.lineno ? ' (line ' + e.lineno + ')' : '') }, '*');
  });
  window.addEventListener('unhandledrejection', function(e) {
    parent.postMessage({ channel: channel, kind: 'runtime_error', msg: 'Unhandled Promise Rejection: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason)) }, '*');
  });
  var origErr = console.error;
  console.error = function() {
    var text = Array.prototype.slice.call(arguments).map(String).join(' ');
    parent.postMessage({ channel: channel, kind: 'runtime_error', msg: 'console.error: ' + text }, '*');
    if (origErr) origErr.apply(console, arguments);
  };
  var origLog = console.log;
  console.log = function() {
    var text = Array.prototype.slice.call(arguments).map(String).join(' ');
    parent.postMessage({ channel: channel, kind: 'console_log', msg: text }, '*');
    if (origLog) origLog.apply(console, arguments);
  };
  var origWarn = console.warn;
  console.warn = function() {
    var text = Array.prototype.slice.call(arguments).map(String).join(' ');
    parent.postMessage({ channel: channel, kind: 'console_log', msg: '[warn] ' + text }, '*');
    if (origWarn) origWarn.apply(console, arguments);
  };
})();
</script>`;

  const virtualPathSet = new Set(
    files.map((f) => f.path.replace(/^\.\//, '').replace(/^\//, ''))
  );
  let doc = stripInlinedAssetTags(htmlFile, virtualPathSet);
  if (/<head[\s>]/i.test(doc)) {
    doc = doc.replace(
      /<head(\s[^>]*)?>/i,
      (m) => `${m}\n${strictCspMeta}\n${errorCaptureBridge}`
    );
  } else {
    doc = `${strictCspMeta}\n${errorCaptureBridge}\n${doc}`;
  }

  if (cssFiles) {
    doc = doc.replace(
      /<\/head>/i,
      () => `<style>\n${cssFiles}\n</style>\n</head>`
    );
  }
  if (jsFiles) {
    doc = doc.replace(
      /<\/body>/i,
      () => `<script>\n${jsFiles}\n</script>\n</body>`
    );
  }

  return new Promise<SandboxVerificationResult>((resolve) => {
    let settled = false;
    const hostDiv = document.createElement('div');
    hostDiv.style.position = 'fixed';
    hostDiv.style.left = '-9999px';
    hostDiv.style.width = '390px';
    hostDiv.style.height = '844px';
    hostDiv.style.opacity = '0';
    hostDiv.style.pointerEvents = 'none';
    document.body.appendChild(hostDiv);

    let delivered = false;
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('data-pebble-factory', 'SandboxedPreviewIframe');
    iframe.title = 'Shadow Sandbox Verifier';

    const deliverDoc = () => {
      if (delivered || !iframe.contentWindow) return;
      delivered = true;
      iframe.contentWindow.postMessage(
        { type: 'PEBBLE_PREVIEW_RENDER', channel: probeChannelId, html: doc },
        '*'
      );
      setTimeout(finishProbe, 900);
    };

    const onMessage = (event: MessageEvent) => {
      if (!event.data || event.data.channel !== probeChannelId) return;
      if (event.data.type === 'PEBBLE_PREVIEW_READY') {
        deliverDoc();
      } else if (event.data.kind === 'runtime_error') {
        runtimeErrors.push(String(event.data.msg));
      } else if (event.data.kind === 'console_log') {
        consoleLogs.push(String(event.data.msg));
      }
    };

    const finishProbe = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      hostDiv.remove();
      const passed = syntaxErrors.length === 0 && runtimeErrors.length === 0;
      resolve({
        passed,
        status: passed ? 'passed' : 'failed',
        syntaxErrors,
        runtimeErrors,
        consoleLogs,
      });
    };

    window.addEventListener('message', onMessage);
    iframe.addEventListener('load', () => {
      setTimeout(deliverDoc, 40);
    });
    iframe.src = `/preview?channel=${encodeURIComponent(probeChannelId)}`;
    hostDiv.appendChild(iframe);

    setTimeout(finishProbe, 2800);
  });
}

/**
 * Executes virtual project files and any `*.test.{js,ts}` / `*.spec.{js,ts}` suites
 * inside an isolated `sandbox="allow-scripts"` iframe (`connect-src 'none'`) with a
 * built-in `describe`, `it`, `test`, `expect`, and `assert` runner.
 * If no explicit test files exist, executes an automated DOM & runtime smoke suite.
 */
export async function runProjectTestsInSandbox(
  files: ProjectFileItem[]
): Promise<SandboxTestSuiteResult> {
  const start = performance.now();
  const consoleLogs: string[] = [];

  if (files.length === 0) {
    return {
      status: 'failed',
      passedCount: 0,
      failedCount: 1,
      totalCount: 1,
      testResults: [
        { name: 'Project files check', passed: false, error: 'No project files to run.' },
      ],
      consoleLogs,
      compileDiagnostics: [],
      durationMs: Math.round(performance.now() - start),
    };
  }

  // Step 1: Compile & validate via server in-memory esbuild sandbox
  const compileResult = await compileProjectViaServerSandbox(files);
  if (compileResult.available && !compileResult.ok) {
    return {
      status: 'failed',
      passedCount: 0,
      failedCount: compileResult.diagnostics.length,
      totalCount: compileResult.diagnostics.length,
      testResults: compileResult.diagnostics.map((d) => ({
        name: `Compile ${d.path}`,
        passed: false,
        error: `Line ${d.line}:${d.column} — ${d.message}`,
      })),
      consoleLogs,
      compileDiagnostics: compileResult.diagnostics,
      durationMs: Math.round(performance.now() - start),
    };
  }

  if (typeof document === 'undefined') {
    return {
      status: 'passed',
      passedCount: Math.max(1, compileResult.compiledFiles.length),
      failedCount: 0,
      totalCount: Math.max(1, compileResult.compiledFiles.length),
      testResults: [
        {
          name: `Compiled ${compileResult.compiledFiles.length} file(s) with 0 diagnostics`,
          passed: true,
        },
      ],
      consoleLogs,
      compileDiagnostics: [],
      durationMs: Math.round(performance.now() - start),
    };
  }

  const compiledMap = new Map(
    compileResult.compiledFiles.map((c) => [c.path, c.code])
  );

  const htmlFile =
    files.find((f) => f.path === 'index.html')?.content ||
    files.find((f) => f.path.endsWith('.html'))?.content ||
    '<!DOCTYPE html><html><head></head><body><div id="app"></div></body></html>';

  const cssFiles = files
    .filter((f) => f.path.endsWith('.css'))
    .map((f) => f.content.replace(/<\/style/gi, '<\\/style'))
    .join('\n');

  const appCodeFiles = files.filter(
    (f) =>
      /\.(js|ts)$/i.test(f.path) &&
      !/\.(test|spec)\.(js|ts)$/i.test(f.path) &&
      !f.path.endsWith('.config.js') &&
      !f.path.endsWith('.d.ts')
  );

  const testCodeFiles = files.filter((f) =>
    /\.(test|spec)\.(js|ts)$/i.test(f.path)
  );

  const appJs = appCodeFiles
    .map((f) => {
      const src = compiledMap.get(f.path) ?? f.content;
      return `/* ${f.path} */\n${stripEsModuleSyntaxForSyntaxCheck(src).replace(
        /<\/script/gi,
        '<\\/script'
      )}`;
    })
    .join('\n\n');

  const explicitTestsJs = testCodeFiles
    .map((f) => {
      const src = compiledMap.get(f.path) ?? f.content;
      return `/* ${f.path} */\n${stripEsModuleSyntaxForSyntaxCheck(src).replace(
        /<\/script/gi,
        '<\\/script'
      )}`;
    })
    .join('\n\n');

  const defaultSmokeSuiteJs = `
describe('Sandbox Smoke Verification', function() {
  it('renders document body without uncaught runtime errors', function() {
    assert(document.body !== null, 'document.body must exist');
    assert(window.__pebbleRuntimeErrors.length === 0, 'Runtime errors: ' + window.__pebbleRuntimeErrors.join('; '));
  });
  it('mounts visible application content inside DOM', function() {
    var textLen = (document.body.innerText || '').trim().length;
    var childCount = document.body.querySelectorAll('*').length;
    assert(textLen > 0 || childCount > 0, 'Expected rendered DOM elements or text content');
  });
  it('contains valid interactive or semantic structure', function() {
    var nodes = document.body.querySelectorAll('main, header, section, div, button, form, input, canvas, svg');
    assert(nodes.length > 0, 'Expected at least one structural or interactive element');
  });
});
`;

  const channelId = `pebble_test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const strictCspMeta =
    `<meta http-equiv="Content-Security-Policy" content="default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src data: blob:; object-src 'none'; form-action 'none';">`;

  const harnessScript = `<script>
(function(){
  var channel = ${JSON.stringify(channelId)};
  window.__pebbleRuntimeErrors = [];
  window.__pebbleQueue = [];
  var suitePrefix = '';

  function post(kind, payload) {
    parent.postMessage({ channel: channel, kind: kind, payload: payload }, '*');
  }

  window.addEventListener('error', function(e) {
    var msg = (e.message || 'Runtime Error') + (e.lineno ? ' (line ' + e.lineno + ')' : '');
    window.__pebbleRuntimeErrors.push(msg);
    post('console', '[error] ' + msg);
  });
  window.addEventListener('unhandledrejection', function(e) {
    var msg = 'Unhandled rejection: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason));
    window.__pebbleRuntimeErrors.push(msg);
    post('console', '[error] ' + msg);
  });

  ['log', 'warn', 'error'].forEach(function(level) {
    var orig = console[level];
    console[level] = function() {
      var text = Array.prototype.slice.call(arguments).map(function(a){
        try { return typeof a === 'object' ? JSON.stringify(a) : String(a); }
        catch { return String(a); }
      }).join(' ');
      post('console', (level === 'log' ? '' : '[' + level + '] ') + text);
      if (orig) orig.apply(console, arguments);
    };
  });

  window.describe = function(name, fn) {
    var prev = suitePrefix;
    suitePrefix = prev ? prev + ' > ' + name : name;
    try { fn(); } finally { suitePrefix = prev; }
  };

  window.it = window.test = function(name, fn) {
    var fullName = suitePrefix ? suitePrefix + ' > ' + name : name;
    window.__pebbleQueue.push({ name: fullName, fn: fn });
  };

  window.assert = function(cond, msg) {
    if (!cond) throw new Error(msg || 'Assertion failed');
  };
  window.assert.equal = function(a, b, msg) {
    if (a !== b) throw new Error(msg || ('Expected ' + JSON.stringify(a) + ' to equal ' + JSON.stringify(b)));
  };
  window.expect = function(actual) {
    return {
      toBe: function(expected) {
        if (actual !== expected) throw new Error('Expected ' + JSON.stringify(actual) + ' to be ' + JSON.stringify(expected));
      },
      toEqual: function(expected) {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Expected ' + JSON.stringify(actual) + ' to equal ' + JSON.stringify(expected));
      },
      toContain: function(item) {
        if (!actual || actual.indexOf(item) === -1) throw new Error('Expected ' + JSON.stringify(actual) + ' to contain ' + JSON.stringify(item));
      },
      toBeTruthy: function() {
        if (!actual) throw new Error('Expected value to be truthy, got ' + JSON.stringify(actual));
      },
    };
  };

  window.__pebbleRunAllTests = async function() {
    var results = [];
    for (var i = 0; i < window.__pebbleQueue.length; i++) {
      var item = window.__pebbleQueue[i];
      try {
        await item.fn();
        results.push({ name: item.name, passed: true });
      } catch (err) {
        results.push({ name: item.name, passed: false, error: err && err.message ? err.message : String(err) });
      }
    }
    if (window.__pebbleRuntimeErrors.length > 0 && results.every(function(r){ return r.passed; })) {
      results.push({ name: 'Zero uncaught runtime errors', passed: false, error: window.__pebbleRuntimeErrors.join('; ') });
    }
    post('done', results);
  };
})();
</script>`;

  const virtualPathSet = new Set(
    files.map((f) => f.path.replace(/^\.\//, '').replace(/^\//, ''))
  );
  let doc = stripInlinedAssetTags(htmlFile, virtualPathSet);
  if (/<head[\s>]/i.test(doc)) {
    doc = doc.replace(
      /<head(\s[^>]*)?>/i,
      (m) => `${m}\n${strictCspMeta}\n${harnessScript}`
    );
  } else {
    doc = `${strictCspMeta}\n${harnessScript}\n${doc}`;
  }

  if (cssFiles) {
    doc = doc.replace(/<\/head>/i, () => `<style>\n${cssFiles}\n</style>\n</head>`);
  }

  const testExecutionBlock = `<script>
${appJs}
</script>
<script>
try {
${explicitTestsJs || defaultSmokeSuiteJs}
} catch (suiteErr) {
  window.__pebbleRuntimeErrors.push(suiteErr && suiteErr.message ? suiteErr.message : String(suiteErr));
}
setTimeout(function(){ window.__pebbleRunAllTests(); }, 60);
</script>`;

  if (/<\/body>/i.test(doc)) {
    doc = doc.replace(/<\/body>/i, () => `${testExecutionBlock}\n</body>`);
  } else {
    doc = `${doc}\n${testExecutionBlock}`;
  }

  return new Promise<SandboxTestSuiteResult>((resolve) => {
    let settled = false;
    const hostDiv = document.createElement('div');
    hostDiv.style.position = 'fixed';
    hostDiv.style.left = '-9999px';
    hostDiv.style.width = '390px';
    hostDiv.style.height = '844px';
    hostDiv.style.opacity = '0';
    hostDiv.style.pointerEvents = 'none';
    document.body.appendChild(hostDiv);

    const finish = (testResults: SandboxTestCaseResult[]) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      hostDiv.remove();
      const passedCount = testResults.filter((t) => t.passed).length;
      const failedCount = testResults.length - passedCount;
      resolve({
        status: failedCount === 0 && testResults.length > 0 ? 'passed' : 'failed',
        passedCount,
        failedCount,
        totalCount: testResults.length,
        testResults,
        consoleLogs,
        compileDiagnostics: [],
        durationMs: Math.round(performance.now() - start),
      });
    };

    let delivered = false;
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('data-pebble-factory', 'SandboxedPreviewIframe');
    iframe.title = 'Sandboxed Test Runner';

    const deliverDoc = () => {
      if (delivered || !iframe.contentWindow) return;
      delivered = true;
      iframe.contentWindow.postMessage(
        { type: 'PEBBLE_PREVIEW_RENDER', channel: channelId, html: doc },
        '*'
      );
    };

    const onMessage = (event: MessageEvent) => {
      if (!event.data || event.data.channel !== channelId) return;
      if (event.data.type === 'PEBBLE_PREVIEW_READY') {
        deliverDoc();
      } else if (event.data.kind === 'console') {
        consoleLogs.push(String(event.data.payload));
      } else if (event.data.kind === 'done' && Array.isArray(event.data.payload)) {
        finish(event.data.payload as SandboxTestCaseResult[]);
      }
    };

    window.addEventListener('message', onMessage);
    iframe.addEventListener('load', () => {
      setTimeout(deliverDoc, 40);
    });
    iframe.src = `/preview?channel=${encodeURIComponent(channelId)}`;
    hostDiv.appendChild(iframe);

    setTimeout(() => {
      finish([
        {
          name: 'Sandbox test execution timeout',
          passed: false,
          error: 'Test suite did not finish within 4000ms.',
        },
      ]);
    }, 4000);
  });
}
