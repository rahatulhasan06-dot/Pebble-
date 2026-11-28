import { sanitizeZipFilePath } from '@/lib/phase2-security';

export interface ProjectFileItem {
  path: string;
  content: string;
}

export interface StagedFileDiffItem {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  oldContent: string;
  newContent: string;
  linesAdded: number;
  linesRemoved: number;
  unifiedDiffLines: Array<{
    type: 'context' | 'add' | 'del';
    text: string;
  }>;
}

/**
 * Extracts multi-file code blocks containing `// filepath: path/to/file.ext` or `<!-- filepath: index.html -->`
 * or `# filepath: main.py` from assistant messages.
 */
export function extractFilepathBlocksFromMarkdown(
  markdown: string
): ProjectFileItem[] {
  const results: ProjectFileItem[] = [];
  const codeBlockRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;

  while ((match = codeBlockRegex.exec(markdown)) !== null) {
    const body = match[2];
    const lines = body.split('\n');
    if (lines.length === 0) continue;

    const firstLine = lines[0].trim();
    const filepathMatch =
      firstLine.match(/^(?:\/\/|#|\/\*|<!--)\s*filepath:\s*([^\s*>-]+)/i) ||
      firstLine.match(/^filepath:\s*(\S+)/i);

    if (filepathMatch && filepathMatch[1]) {
      const safePath = sanitizeZipFilePath(filepathMatch[1]);
      if (!safePath) continue;
      const content = lines.slice(1).join('\n').replace(/\n$/, '');
      results.push({ path: safePath, content });
    }
  }

  return results;
}

/**
 * Computes per-file diffs between the current committed project files and the agent's staged files.
 */
export function computeProjectFileDiffs(
  baseFiles: ProjectFileItem[],
  stagedFiles: ProjectFileItem[]
): StagedFileDiffItem[] {
  const baseMap = new Map<string, ProjectFileItem>();
  for (const f of baseFiles) {
    baseMap.set(f.path, f);
  }

  const stagedMap = new Map<string, ProjectFileItem>();
  for (const f of stagedFiles) {
    stagedMap.set(f.path, f);
  }

  const allPaths = Array.from(
    new Set([...baseMap.keys(), ...stagedMap.keys()])
  );
  const diffs: StagedFileDiffItem[] = [];

  for (const path of allPaths) {
    const baseFile = baseMap.get(path);
    const stagedFile = stagedMap.get(path);

    if (!baseFile && stagedFile) {
      const newLines = stagedFile.content.split('\n');
      diffs.push({
        path,
        status: 'added',
        oldContent: '',
        newContent: stagedFile.content,
        linesAdded: newLines.length,
        linesRemoved: 0,
        unifiedDiffLines: newLines.slice(0, 120).map((text) => ({
          type: 'add',
          text,
        })),
      });
    } else if (baseFile && !stagedFile) {
      const oldLines = baseFile.content.split('\n');
      diffs.push({
        path,
        status: 'deleted',
        oldContent: baseFile.content,
        newContent: '',
        linesAdded: 0,
        linesRemoved: oldLines.length,
        unifiedDiffLines: oldLines.slice(0, 120).map((text) => ({
          type: 'del',
          text,
        })),
      });
    } else if (baseFile && stagedFile && baseFile.content !== stagedFile.content) {
      const oldLines = baseFile.content.split('\n');
      const newLines = stagedFile.content.split('\n');
      const unifiedDiffLines: Array<{
        type: 'context' | 'add' | 'del';
        text: string;
      }> = [];
      let linesAdded = 0;
      let linesRemoved = 0;

      // Simple LCS/windowed line diff for clear display
      let i = 0;
      let j = 0;
      while (i < oldLines.length || j < newLines.length) {
        if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
          unifiedDiffLines.push({ type: 'context', text: oldLines[i] });
          i++;
          j++;
        } else {
          // Look ahead up to 8 lines for resync
          let syncOld = -1;
          let syncNew = -1;
          for (let look = 1; look <= 8; look++) {
            if (
              i + look < oldLines.length &&
              j < newLines.length &&
              oldLines[i + look] === newLines[j]
            ) {
              syncOld = i + look;
              break;
            }
            if (
              j + look < newLines.length &&
              i < oldLines.length &&
              oldLines[i] === newLines[j + look]
            ) {
              syncNew = j + look;
              break;
            }
          }

          if (syncOld !== -1) {
            while (i < syncOld) {
              unifiedDiffLines.push({ type: 'del', text: oldLines[i] });
              linesRemoved++;
              i++;
            }
          } else if (syncNew !== -1) {
            while (j < syncNew) {
              unifiedDiffLines.push({ type: 'add', text: newLines[j] });
              linesAdded++;
              j++;
            }
          } else {
            if (i < oldLines.length) {
              unifiedDiffLines.push({ type: 'del', text: oldLines[i] });
              linesRemoved++;
              i++;
            }
            if (j < newLines.length) {
              unifiedDiffLines.push({ type: 'add', text: newLines[j] });
              linesAdded++;
              j++;
            }
          }
        }
      }

      diffs.push({
        path,
        status: 'modified',
        oldContent: baseFile.content,
        newContent: stagedFile.content,
        linesAdded,
        linesRemoved,
        unifiedDiffLines: unifiedDiffLines.slice(0, 160),
      });
    }
  }

  return diffs;
}
