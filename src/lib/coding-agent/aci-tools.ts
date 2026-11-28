import { ProjectFileItem } from './project-files';
import { sanitizeZipFilePath } from '@/lib/phase2-security';
import { ParsedAgentSkill } from './universal-skills';

export type AgentToolName =
  | 'list_files'
  | 'read_file'
  | 'search_code'
  | 'edit_file'
  | 'apply_patch' // OpenAI Codex native patch tool
  | 'write_file'
  | 'delete_file'
  | 'load_skill' // Claude Code / Antigravity Progressive Skill Disclosure
  | 'todo_write' // Claude Code / Codex task checklist synchronization
  | 'spawn_subagent' // Google Antigravity isolated sub-agent delegation
  | 'save_memory' // Constitutional memory persistence into AGENTS.md
  | 'verify_preview'
  | 'run_tests'
  | 'finish_task';

export interface AgentToolCall {
  thought: string;
  tool: AgentToolName;
  args: {
    path?: string;
    startLine?: number;
    endLine?: number;
    pattern?: string;
    oldSnippet?: string;
    newSnippet?: string;
    content?: string;
    patchText?: string; // For Codex `apply_patch`
    skillName?: string; // For Claude/Antigravity `load_skill`
    todos?: Array<{
      task: string;
      status: 'pending' | 'in_progress' | 'completed';
    }>; // For `todo_write`
    subagentRole?: 'frontend-ui' | 'state-logic' | 'qa-reviewer'; // For Antigravity `spawn_subagent`
    subagentTask?: string;
    memoryFact?: string; // For `save_memory`
    summary?: string;
  };
}

export interface AgentToolResult {
  tool: AgentToolName;
  success: boolean;
  output: string;
  mutatedPath?: string;
  linesAdded?: number;
  linesRemoved?: number;
}

/**
 * Finds the closest existing lines in `fileContent` to help the agent recover when a hunk or snippet fails to match.
 */
function findClosestExistingLines(
  fileContent: string,
  targetLines: string[]
): string {
  const allFileLines = fileContent.split('\n');
  const firstNonEmpty = targetLines.find((l) => l.trim().length > 2)?.trim();
  if (!firstNonEmpty) {
    const preview = allFileLines
      .slice(0, 10)
      .map((l, i) => `${i + 1}: ${l}`)
      .join('\n');
    return `First lines of file:\n${preview}`;
  }

  const lowerNeedle = firstNonEmpty.toLowerCase();
  let bestLineIdx = -1;

  for (let i = 0; i < allFileLines.length; i++) {
    const candidate = allFileLines[i].trim().toLowerCase();
    if (
      candidate.includes(lowerNeedle) ||
      (candidate.length > 4 && lowerNeedle.includes(candidate))
    ) {
      bestLineIdx = i;
      break;
    }
  }

  if (bestLineIdx === -1) {
    // Fallback token overlap search
    const needleTokens = lowerNeedle
      .split(/[^a-z0-9_$]+/)
      .filter((t) => t.length > 2);
    let bestScore = 0;
    for (let i = 0; i < allFileLines.length; i++) {
      const lineLower = allFileLines[i].toLowerCase();
      let score = 0;
      for (const tok of needleTokens) {
        if (lineLower.includes(tok)) score++;
      }
      if (score > bestScore) {
        bestScore = score;
        bestLineIdx = i;
      }
    }
  }

  if (bestLineIdx === -1) {
    const preview = allFileLines
      .slice(0, 12)
      .map((l, i) => `${i + 1}: ${l}`)
      .join('\n');
    return `No similar lines found. File starts with:\n${preview}`;
  }

  const windowStart = Math.max(0, bestLineIdx - 3);
  const windowEnd = Math.min(allFileLines.length, bestLineIdx + 8);
  const snippet = allFileLines
    .slice(windowStart, windowEnd)
    .map((l, idx) => `${windowStart + idx + 1}: ${l}`)
    .join('\n');
  return `Closest existing lines in file (lines ${windowStart + 1}–${windowEnd}):\n${snippet}`;
}

/**
 * Whitespace-tolerant line-anchored replacement (Myers/LCS line anchor fallback).
 * If exact substring match fails due to minor indentation or trailing whitespace drift,
 * matches contiguous lines by trimmed content. Succeeds only if the line block matches uniquely (exactly once).
 */
function fuzzyReplaceSnippetByLines(
  fileContent: string,
  oldSnippet: string,
  newSnippet: string
): { matchedCount: number; updatedContent: string } {
  const normalizedFile = fileContent.replace(/\r\n/g, '\n');
  const normalizedOld = oldSnippet.replace(/\r\n/g, '\n');
  const fileLines = normalizedFile.split('\n');
  const oldLines = normalizedOld.split('\n');

  // Trim leading/trailing blank lines from oldLines if needed
  while (oldLines.length > 0 && oldLines[0].trim() === '') {
    oldLines.shift();
  }
  while (oldLines.length > 0 && oldLines[oldLines.length - 1].trim() === '') {
    oldLines.pop();
  }

  if (oldLines.length === 0 || oldLines.length > fileLines.length) {
    return { matchedCount: 0, updatedContent: fileContent };
  }

  const matchIndices: number[] = [];
  for (let i = 0; i <= fileLines.length - oldLines.length; i++) {
    let allMatch = true;
    for (let j = 0; j < oldLines.length; j++) {
      if (fileLines[i + j].trim() !== oldLines[j].trim()) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      matchIndices.push(i);
    }
  }

  if (matchIndices.length !== 1) {
    return { matchedCount: matchIndices.length, updatedContent: fileContent };
  }

  const startIdx = matchIndices[0];
  const newLines = newSnippet.replace(/\r\n/g, '\n').split('\n');
  const resultLines = [
    ...fileLines.slice(0, startIdx),
    ...newLines,
    ...fileLines.slice(startIdx + oldLines.length),
  ];

  return {
    matchedCount: 1,
    updatedContent: resultLines.join('\n'),
  };
}

/**
 * Parses an `<agent_action>{...}</agent_action>` JSON block (or fallback SEARCH/REPLACE block)
 * from the model's response.
 * Detects malformed or truncated JSON (including unclosed `<agent_action>` blocks)
 * and returns `parseError` so the loop can prompt the model to retry instead of exiting silently.
 */
export function parseAgentResponse(rawContent: string): {
  toolCall: AgentToolCall | null;
  parseError?: string;
  cleanDisplayMarkdown: string;
} {
  const closedMatch = rawContent.match(
    /<agent_action>\s*([\s\S]*?)\s*<\/agent_action>/i
  );

  if (!closedMatch) {
    // Check if the model started an <agent_action> block that truncated before </agent_action>
    const unclosedMatch = rawContent.match(/<agent_action>\s*([\s\S]*)$/i);
    if (unclosedMatch) {
      const cleanDisplayMarkdown = rawContent
        .replace(/<agent_action>[\s\S]*$/i, '')
        .trim();
      return {
        toolCall: null,
        parseError:
          'Truncated <agent_action> block (missing closing </agent_action> tag; output was cut off mid-JSON).',
        cleanDisplayMarkdown,
      };
    }

    // Fallback: Check if the model emitted a unified SEARCH/REPLACE block:
    // // filepath: path/to/file
    // <<<<<<< SEARCH
    // ...
    // =======
    // ...
    // >>>>>>> REPLACE
    const searchReplaceMatch = rawContent.match(
      /(?:\/\/\s*filepath:\s*([^\r\n]+)\s*\r?\n)?<<<<<<<\s*SEARCH\r?\n([\s\S]*?)\r?\n=======\r?\n([\s\S]*?)\r?\n>>>>>>>\s*REPLACE/i
    );
    if (searchReplaceMatch) {
      const targetPath = (searchReplaceMatch[1] || 'index.html').trim();
      const oldSnippet = searchReplaceMatch[2];
      const newSnippet = searchReplaceMatch[3];
      const cleanDisplayMarkdown = rawContent
        .replace(searchReplaceMatch[0], '')
        .trim();
      return {
        toolCall: {
          thought: `Applying SEARCH/REPLACE block to ${targetPath}`,
          tool: 'edit_file',
          args: {
            path: targetPath,
            oldSnippet,
            newSnippet,
          },
        },
        cleanDisplayMarkdown,
      };
    }

    return { toolCall: null, cleanDisplayMarkdown: rawContent };
  }

  const rawJson = closedMatch[1]
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const cleanDisplayMarkdown = rawContent
    .replace(/<agent_action>[\s\S]*?<\/agent_action>/gi, '')
    .trim();

  try {
    const parsed = JSON.parse(rawJson) as AgentToolCall;
    if (!parsed || typeof parsed !== 'object' || !parsed.tool) {
      return {
        toolCall: null,
        parseError:
          'Invalid <agent_action> JSON: missing required "tool" property.',
        cleanDisplayMarkdown,
      };
    }
    return {
      toolCall: {
        thought: parsed.thought || '',
        tool: parsed.tool,
        args: parsed.args || {},
      },
      cleanDisplayMarkdown,
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Invalid JSON syntax in tool call';
    return {
      toolCall: null,
      parseError: `Malformed JSON inside <agent_action>: ${msg}`,
      cleanDisplayMarkdown,
    };
  }
}

/**
 * OpenAI Codex `apply_patch` parser (`*** Begin Patch` -> `*** Update File: path` / `*** Add File: path`).
 * - Accepts any hunk header line starting with `@@` (`/^[ \t]*@@.*$/m` / `/^@@.*$/m`).
 * - Preserves exact indentation (never calls `.trim()` on `oldBlock` / `newBlock`).
 * - Uses function replacement (`() => newBlock`) so `$$`, `$&`, and `$'` are preserved literally.
 * - Fails atomically (`success: false`) if any hunk fails to match, reporting the failed hunk and closest existing lines.
 */
function isAllowedPlanModeTarget(filePath: string): boolean {
  const clean = sanitizeZipFilePath(filePath).toLowerCase();
  return clean === 'architecture.md' || clean === 'agents.md';
}

export function applyCodexPatchToVirtualFiles(
  patchText: string,
  files: ProjectFileItem[],
  selectedMode?: string
): {
  nextFiles: ProjectFileItem[];
  result: AgentToolResult;
} {
  const fileSections = patchText.split(
    /^\*\*\*\s+(Update|Add|Delete)\s+File:\s*(.+)$/m
  );
  if (fileSections.length < 3) {
    return {
      nextFiles: files,
      result: {
        tool: 'apply_patch',
        success: false,
        output:
          'Error: Invalid Codex patch format. Expected "*** Update File: <path>" or "*** Add File: <path>".',
      },
    };
  }

  let workingFiles = files.map((f) => ({ ...f }));
  const touchedPaths: string[] = [];
  let totalAdded = 0;
  let totalRemoved = 0;

  for (let i = 1; i < fileSections.length; i += 3) {
    const action = fileSections[i].trim();
    const rawTarget = fileSections[i + 1].trim();
    const body = (fileSections[i + 2] || '').replace(
      /^\*\*\*\s*End Patch[\s\S]*$/im,
      ''
    );
    const rawSafePath = sanitizeZipFilePath(rawTarget);
    const safePath =
      rawSafePath.toLowerCase() === 'architecture.md'
        ? 'ARCHITECTURE.md'
        : rawSafePath.toLowerCase() === 'agents.md'
        ? 'AGENTS.md'
        : rawSafePath;
    if (!safePath) {
      return {
        nextFiles: files,
        result: {
          tool: 'apply_patch',
          success: false,
          output: `Error: Invalid file path "${rawTarget}" in patch.`,
        },
      };
    }

    if (selectedMode === 'Plan' && !isAllowedPlanModeTarget(safePath)) {
      return {
        nextFiles: files,
        result: {
          tool: 'apply_patch',
          success: false,
          output: `Error: In Plan mode, apply_patch may only touch ARCHITECTURE.md or AGENTS.md (attempted to patch "${safePath}"). Write the architecture blueprint to ARCHITECTURE.md, call todo_write, and then call finish_task.`,
        },
      };
    }

    if (action === 'Delete') {
      const exists = workingFiles.some((f) => f.path === safePath);
      if (!exists) {
        return {
          nextFiles: files,
          result: {
            tool: 'apply_patch',
            success: false,
            output: `Error: Cannot delete non-existent file "${safePath}".`,
          },
        };
      }
      workingFiles = workingFiles.filter((f) => f.path !== safePath);
      touchedPaths.push(safePath);
      continue;
    }

    if (action === 'Add') {
      const normalizedBody = body.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
      const addedLines = normalizedBody
        .split(/\r?\n/)
        .map((l) => (l.startsWith('+') ? l.slice(1) : l));
      const content = addedLines.join('\n');
      totalAdded += addedLines.length;
      const exists = workingFiles.some((f) => f.path === safePath);
      workingFiles = exists
        ? workingFiles.map((f) =>
            f.path === safePath ? { ...f, content } : f
          )
        : [...workingFiles, { path: safePath, content }];
      touchedPaths.push(safePath);
      continue;
    }

    // Update File: apply hunk lines (`-` old, `+` new, ` ` context)
    const targetFile = workingFiles.find((f) => f.path === safePath);
    if (!targetFile) {
      return {
        nextFiles: files,
        result: {
          tool: 'apply_patch',
          success: false,
          output: `Error: Cannot update non-existent file "${safePath}".`,
        },
      };
    }

    // Accept any hunk header line starting with `@@` (e.g. bare `@@` or `@@ -1,4 +1,5 @@`)
    const hasAtHeader = /^@@.*$/m.test(body);
    const rawHunks = hasAtHeader
      ? body.split(/^@@.*$/m).slice(1)
      : [body];

    const nonEmptyHunks = rawHunks.filter(
      (h) => h.replace(/[\r\n]+/g, '').length > 0
    );

    if (nonEmptyHunks.length === 0) {
      return {
        nextFiles: files,
        result: {
          tool: 'apply_patch',
          success: false,
          output: `Error: No valid diff hunks found for "${safePath}". Start each hunk with "@@" followed by "-" / "+" lines.`,
        },
      };
    }

    let updatedContent = targetFile.content.replace(/\r\n/g, '\n');

    for (let hunkIndex = 0; hunkIndex < nonEmptyHunks.length; hunkIndex++) {
      const rawHunk = nonEmptyHunks[hunkIndex]
        .replace(/^\r?\n/, '')
        .replace(/\r?\n$/, '');
      const lines = rawHunk.split(/\r?\n/);
      const oldLines: string[] = [];
      const newLines: string[] = [];

      for (const line of lines) {
        if (line === '\\ No newline at end of file') continue;
        if (line.startsWith('-')) {
          oldLines.push(line.slice(1));
          totalRemoved += 1;
        } else if (line.startsWith('+')) {
          newLines.push(line.slice(1));
          totalAdded += 1;
        } else if (line.startsWith(' ')) {
          oldLines.push(line.slice(1));
          newLines.push(line.slice(1));
        } else {
          oldLines.push(line);
          newLines.push(line);
        }
      }

      // IMPORTANT: Do NOT .trim() oldBlock or newBlock so leading/trailing indentation is preserved
      const oldBlock = oldLines.join('\n');
      const newBlock = newLines.join('\n');

      if (!oldBlock) {
        return {
          nextFiles: files,
          result: {
            tool: 'apply_patch',
            success: false,
            output: `Error: Hunk #${hunkIndex + 1} has empty old lines in "${safePath}".`,
          },
        };
      }

      if (updatedContent.includes(oldBlock)) {
        // Use function replacement so `$$`, `$&`, `$'` and `` $` `` in code are never interpreted
        updatedContent = updatedContent.replace(oldBlock, () => newBlock);
      } else {
        // Whitespace-tolerant fuzzy line anchor fallback
        const fuzzy = fuzzyReplaceSnippetByLines(
          updatedContent,
          oldBlock,
          newBlock
        );
        if (fuzzy.matchedCount === 1) {
          updatedContent = fuzzy.updatedContent;
        } else {
          const closestHint = findClosestExistingLines(updatedContent, oldLines);
          return {
            nextFiles: files,
            result: {
              tool: 'apply_patch',
              success: false,
              output: `Error: Hunk #${
                hunkIndex + 1
              } failed to match in "${safePath}".\nFailed hunk old lines:\n${oldLines
                .slice(0, 8)
                .join('\n')}\n\n${closestHint}`,
            },
          };
        }
      }
    }

    workingFiles = workingFiles.map((f) =>
      f.path === safePath ? { ...f, content: updatedContent } : f
    );
    touchedPaths.push(safePath);
  }

  return {
    nextFiles: workingFiles,
    result: {
      tool: 'apply_patch',
      success: true,
      output: `Applied Codex patch across ${touchedPaths.join(', ')} (+${totalAdded} / -${totalRemoved} lines).`,
      mutatedPath: touchedPaths[0],
      linesAdded: totalAdded,
      linesRemoved: totalRemoved,
    },
  };
}

/**
 * Executes a single ACI tool call deterministically against the in-memory `ProjectFileItem[]` state.
 */
export function executeVirtualAciTool(
  call: AgentToolCall,
  currentFiles: ProjectFileItem[],
  skills: ParsedAgentSkill[] = [],
  selectedMode?: string
): {
  nextFiles: ProjectFileItem[];
  result: AgentToolResult;
} {
  const { tool, args } = call;

  switch (tool) {
    case 'list_files': {
      if (currentFiles.length === 0) {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: true,
            output: 'Project file tree is currently empty (0 files).',
          },
        };
      }
      const listing = currentFiles
        .map((f) => {
          const lineCount = f.content.split('\n').length;
          return `- ${f.path} (${lineCount} lines, ${f.content.length} chars)`;
        })
        .join('\n');
      return {
        nextFiles: currentFiles,
        result: {
          tool,
          success: true,
          output: `Project Files (${currentFiles.length}):\n${listing}`,
        },
      };
    }

    case 'read_file': {
      const targetPath = sanitizeZipFilePath(args.path || '');
      const file = currentFiles.find(
        (f) => f.path.toLowerCase() === targetPath.toLowerCase()
      );
      if (!file) {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: false,
            output: `Error: File "${targetPath}" not found. Available files: ${
              currentFiles.map((f) => f.path).join(', ') || 'none'
            }`,
          },
        };
      }
      const allLines = file.content.split('\n');
      const start = Math.max(1, args.startLine || 1);
      // Cap read_file at 400 lines per call
      const maxAllowedEnd = Math.min(allLines.length, start + 399);
      const requestedEnd = args.endLine
        ? Math.max(start, args.endLine)
        : allLines.length;
      const end = Math.min(maxAllowedEnd, requestedEnd);

      const numberedLines = allLines
        .slice(start - 1, end)
        .map((line, idx) => `${start + idx}: ${line}`)
        .join('\n');

      const capNote =
        end < requestedEnd
          ? `\n[Truncated at 400-line cap per read_file call. Pass startLine=${
              end + 1
            } to read remaining lines.]`
          : '';

      return {
        nextFiles: currentFiles,
        result: {
          tool,
          success: true,
          output: `File: ${file.path} (Lines ${start}–${end} of ${allLines.length}):\n${numberedLines}${capNote}`,
        },
      };
    }

    case 'search_code': {
      const pattern = (args.pattern || '').trim();
      if (!pattern) {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: false,
            output: 'Error: Missing search pattern.',
          },
        };
      }
      const matches: string[] = [];
      const lowerPattern = pattern.toLowerCase();
      for (const file of currentFiles) {
        const lines = file.content.split('\n');
        lines.forEach((line, idx) => {
          if (line.toLowerCase().includes(lowerPattern)) {
            matches.push(`${file.path}:${idx + 1}: ${line.trim()}`);
          }
        });
      }
      // Cap search results at 60 matches
      const cappedMatches = matches.slice(0, 60);
      const capSuffix =
        matches.length > 60
          ? `\n[Showing first 60 of ${matches.length} matches]`
          : '';
      return {
        nextFiles: currentFiles,
        result: {
          tool,
          success: true,
          output:
            matches.length > 0
              ? `Found ${matches.length} match(es):\n${cappedMatches.join('\n')}${capSuffix}`
              : `No matches found for "${pattern}".`,
        },
      };
    }

    case 'edit_file': {
      const targetPath = sanitizeZipFilePath(args.path || '');
      if (selectedMode === 'Plan' && !isAllowedPlanModeTarget(targetPath)) {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: false,
            output: `Error: In Plan mode, edit_file may only touch ARCHITECTURE.md or AGENTS.md (attempted to edit "${
              targetPath || args.path || ''
            }"). Write the architecture blueprint to ARCHITECTURE.md, call todo_write, and then call finish_task.`,
          },
        };
      }
      const oldSnippet = args.oldSnippet ?? '';
      const newSnippet = args.newSnippet ?? '';
      const fileIndex = currentFiles.findIndex(
        (f) => f.path.toLowerCase() === targetPath.toLowerCase()
      );
      if (fileIndex === -1) {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: false,
            output: `Error: File "${targetPath}" does not exist. Use "write_file" to create a new file.`,
          },
        };
      }
      const targetFile = currentFiles[fileIndex];
      if (!oldSnippet) {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: false,
            output: `Error: "oldSnippet" cannot be empty in edit_file for "${targetFile.path}".`,
          },
        };
      }

      const occurrences = targetFile.content.split(oldSnippet).length - 1;
      let updatedContent = targetFile.content;
      let usedFuzzyAnchor = false;

      if (occurrences === 1) {
        // Exact match: Use function replacement so `$$`, `$&`, and `$'` in code are never interpreted
        updatedContent = targetFile.content.replace(
          oldSnippet,
          () => newSnippet
        );
      } else if (occurrences > 1) {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: false,
            output: `Error: oldSnippet matched ${occurrences} times in "${targetFile.path}". Include more surrounding lines so oldSnippet matches uniquely (exactly once).`,
          },
        };
      } else {
        // Fallback: Whitespace-tolerant Myers/LCS line anchoring
        const fuzzy = fuzzyReplaceSnippetByLines(
          targetFile.content,
          oldSnippet,
          newSnippet
        );
        if (fuzzy.matchedCount === 1) {
          updatedContent = fuzzy.updatedContent;
          usedFuzzyAnchor = true;
        } else if (fuzzy.matchedCount > 1) {
          return {
            nextFiles: currentFiles,
            result: {
              tool,
              success: false,
              output: `Error: oldSnippet matched ${fuzzy.matchedCount} locations by line content in "${targetFile.path}". Include more surrounding context lines to match uniquely.`,
            },
          };
        } else {
          const closestHint = findClosestExistingLines(
            targetFile.content,
            oldSnippet.split('\n')
          );
          return {
            nextFiles: currentFiles,
            result: {
              tool,
              success: false,
              output: `Error: Exact oldSnippet not found in "${targetFile.path}". Call "read_file" to inspect exact line contents.\n${closestHint}`,
            },
          };
        }
      }

      const nextFiles = currentFiles.map((f, idx) =>
        idx === fileIndex ? { ...f, content: updatedContent } : f
      );
      const linesRemoved = oldSnippet.split('\n').length;
      const linesAdded = newSnippet.split('\n').length;

      return {
        nextFiles,
        result: {
          tool,
          success: true,
          output: `Successfully patched "${targetFile.path}" (+${linesAdded} / -${linesRemoved} lines${
            usedFuzzyAnchor ? ', whitespace-anchored' : ''
          }).`,
          mutatedPath: targetFile.path,
          linesAdded,
          linesRemoved,
        },
      };
    }

    case 'delete_file': {
      const targetPath = sanitizeZipFilePath(args.path || '');
      if (!targetPath) {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: false,
            output: 'Error: Missing valid file path for delete_file.',
          },
        };
      }
      if (selectedMode === 'Plan') {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: false,
            output: 'Error: delete_file is not allowed in Plan mode.',
          },
        };
      }
      const existing = currentFiles.find(
        (f) => f.path.toLowerCase() === targetPath.toLowerCase()
      );
      if (!existing) {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: false,
            output: `Error: File "${targetPath}" does not exist.`,
          },
        };
      }
      const linesRemoved = existing.content.split('\n').length;
      const nextFiles = currentFiles.filter(
        (f) => f.path.toLowerCase() !== targetPath.toLowerCase()
      );
      return {
        nextFiles,
        result: {
          tool,
          success: true,
          output: `Deleted "${existing.path}" (-${linesRemoved} lines).`,
          mutatedPath: existing.path,
          linesAdded: 0,
          linesRemoved,
        },
      };
    }

    case 'write_file': {
      const targetPath = sanitizeZipFilePath(args.path || '');
      if (!targetPath) {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: false,
            output: 'Error: Missing valid file path for write_file.',
          },
        };
      }
      if (selectedMode === 'Plan' && !isAllowedPlanModeTarget(targetPath)) {
        return {
          nextFiles: currentFiles,
          result: {
            tool,
            success: false,
            output: `Error: In Plan mode, write_file may only touch ARCHITECTURE.md or AGENTS.md (attempted to write "${targetPath}"). Write the architecture blueprint to ARCHITECTURE.md, call todo_write, and then call finish_task.`,
          },
        };
      }
      const canonicalPath =
        targetPath.toLowerCase() === 'architecture.md'
          ? 'ARCHITECTURE.md'
          : targetPath.toLowerCase() === 'agents.md'
          ? 'AGENTS.md'
          : targetPath;
      const newContent = (args.content ?? '').replace(
        /^\/\/\s*filepath:.*\n/i,
        ''
      );
      const existing = currentFiles.find(
        (f) => f.path.toLowerCase() === canonicalPath.toLowerCase()
      );
      const nextFiles = existing
        ? currentFiles.map((f) =>
            f.path.toLowerCase() === canonicalPath.toLowerCase()
              ? { path: canonicalPath, content: newContent }
              : f
          )
        : [...currentFiles, { path: canonicalPath, content: newContent }];

      const linesAdded = newContent.split('\n').length;
      const linesRemoved = existing ? existing.content.split('\n').length : 0;

      return {
        nextFiles,
        result: {
          tool,
          success: true,
          output: `${existing ? 'Updated' : 'Created'} "${canonicalPath}" (${linesAdded} lines).`,
          mutatedPath: canonicalPath,
          linesAdded,
          linesRemoved,
        },
      };
    }

    case 'apply_patch': {
      return applyCodexPatchToVirtualFiles(
        args.patchText || '',
        currentFiles,
        selectedMode
      );
    }

    case 'load_skill': {
      const requested = (args.skillName || '').toLowerCase().trim();
      const matched = skills.find(
        (s) =>
          s.id.toLowerCase() === requested ||
          s.name.toLowerCase().includes(requested) ||
          s.triggerCommand?.toLowerCase() === requested
      );
      if (!matched) {
        return {
          nextFiles: currentFiles,
          result: {
            tool: 'load_skill',
            success: false,
            output: `Skill "${args.skillName}" not found. Available skills: ${skills
              .map((s) => `${s.id} (${s.name})`)
              .join(', ')}`,
          },
        };
      }
      return {
        nextFiles: currentFiles,
        result: {
          tool: 'load_skill',
          success: true,
          output: `=== LOADED SKILL: ${matched.name} (${matched.ecosystem.toUpperCase()}) ===\n${matched.fullInstructions}`,
        },
      };
    }

    case 'todo_write': {
      const todos = args.todos || [];
      if (todos.length === 0) {
        return {
          nextFiles: currentFiles,
          result: {
            tool: 'todo_write',
            success: false,
            output: 'Error: No todo items provided.',
          },
        };
      }
      const checklistMd = todos
        .map((t) => `- [${t.status === 'completed' ? 'x' : ' '}] ${t.task}`)
        .join('\n');

      const archFile = currentFiles.find(
        (f) => f.path.toLowerCase() === 'architecture.md'
      );
      // Use function replacement so `$` characters in task descriptions are never interpreted
      const nextArchContent = archFile
        ? archFile.content.includes('## 4. Implementation Task Checklist')
          ? archFile.content.replace(
              /## 4\. Implementation Task Checklist[\s\S]*$/i,
              () => `## 4. Implementation Task Checklist\n${checklistMd}\n`
            )
          : `${archFile.content.trimEnd()}\n\n## 4. Implementation Task Checklist\n${checklistMd}\n`
        : `# Planning Architecture\n\n## 1. Product Brief\nAutonomous Agent Task Plan\n\n## 4. Implementation Task Checklist\n${checklistMd}\n`;

      const nextFiles = archFile
        ? currentFiles.map((f) =>
            f.path.toLowerCase() === 'architecture.md'
              ? { ...f, path: 'ARCHITECTURE.md', content: nextArchContent }
              : f
          )
        : [
            ...currentFiles,
            { path: 'ARCHITECTURE.md', content: nextArchContent },
          ];

      return {
        nextFiles,
        result: {
          tool: 'todo_write',
          success: true,
          output: `Synced ${todos.length} task(s) to ARCHITECTURE.md.`,
          mutatedPath: 'ARCHITECTURE.md',
        },
      };
    }

    case 'save_memory': {
      const fact = (args.memoryFact || '').trim();
      if (!fact) {
        return {
          nextFiles: currentFiles,
          result: {
            tool: 'save_memory',
            success: false,
            output: 'Error: Missing memoryFact string.',
          },
        };
      }
      const agentsFile = currentFiles.find(
        (f) => f.path.toLowerCase() === 'agents.md'
      );
      const nextContent = agentsFile
        ? `${agentsFile.content.trimEnd()}\n- ${fact}\n`
        : `# AGENTS.md — Constitutional Project Memory\n\n## Learned Architecture & Conventions\n- ${fact}\n`;

      const nextFiles = agentsFile
        ? currentFiles.map((f) =>
            f.path.toLowerCase() === 'agents.md'
              ? { ...f, path: 'AGENTS.md', content: nextContent }
              : f
          )
        : [...currentFiles, { path: 'AGENTS.md', content: nextContent }];

      return {
        nextFiles,
        result: {
          tool: 'save_memory',
          success: true,
          output: `Saved constitutional memory to AGENTS.md: "${fact}"`,
          mutatedPath: 'AGENTS.md',
        },
      };
    }

    default:
      return {
        nextFiles: currentFiles,
        result: {
          tool,
          success: true,
          output: args.summary || 'Action completed.',
        },
      };
  }
}
