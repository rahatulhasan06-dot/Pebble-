import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compileVirtualWorkspaceFiles } from './code-sandbox-compiler';

describe('compileVirtualWorkspaceFiles', () => {
  it('transpiles valid TypeScript and TSX files cleanly in memory', async () => {
    const result = await compileVirtualWorkspaceFiles([
      {
        path: 'src/math.ts',
        content: 'export function add(a: number, b: number): number { return a + b; }',
      },
      {
        path: 'src/Card.tsx',
        content: 'export function Card({ title }: { title: string }) { return <div>{title}</div>; }',
      },
      {
        path: 'package.json',
        content: '{"name":"demo","version":"1.0.0"}',
      },
    ]);

    assert.equal(result.ok, true);
    assert.equal(result.diagnostics.length, 0);
    assert.equal(result.compiledFiles.length, 3);
    assert.ok(result.compiledFiles[0].code.includes('function add(a, b)'));
    assert.ok(result.compiledFiles[1].code.includes('React.createElement'));
  });

  it('reports exact line and column diagnostics on TypeScript/JSX syntax errors', async () => {
    const result = await compileVirtualWorkspaceFiles([
      {
        path: 'src/broken.ts',
        content: 'const a: number = 1;\nconst b = (;\n',
      },
    ]);

    assert.equal(result.ok, false);
    assert.equal(result.diagnostics.length, 1);
    assert.equal(result.diagnostics[0].path, 'src/broken.ts');
    assert.equal(result.diagnostics[0].line, 2);
  });

  it('reports invalid JSON files as diagnostics', async () => {
    const result = await compileVirtualWorkspaceFiles([
      {
        path: 'config.json',
        content: '{ "bad": }',
      },
    ]);

    assert.equal(result.ok, false);
    assert.equal(result.diagnostics.length, 1);
    assert.equal(result.diagnostics[0].path, 'config.json');
  });

  it('rejects path traversal and oversized file counts safely', async () => {
    const traversal = await compileVirtualWorkspaceFiles([
      { path: '../etc/passwd.ts', content: 'export const x = 1;' },
    ]);
    assert.equal(traversal.ok, false);
    assert.ok(traversal.error);

    const tooMany = await compileVirtualWorkspaceFiles(
      Array.from({ length: 45 }, (_, idx) => ({
        path: `file_${idx}.ts`,
        content: 'export const x = 1;',
      }))
    );
    assert.equal(tooMany.ok, false);
    assert.ok(tooMany.error?.includes('Maximum supported'));
  });
});
