'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  Database,
  Upload,
  Sparkles,
  BarChart3,
  Table2,
  Download,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  CheckCircle2,
  Code2,
  FileSpreadsheet,
  Filter,
  Search,
  ArrowUpDown,
  X,
} from 'lucide-react';
import { UserModelProfile, DecryptedSecretBundle } from '@/lib/types';
import { executeByokChatCompletion } from '@/lib/api-adapters';
import {
  MAX_DATASET_BYTES,
  neutralizeCsvCell,
  computeDeterministicDatasetProfile,
  ColumnStatsProfile,
} from '@/lib/phase2-security';
import {
  FilterOperator,
  filterDatasetRows,
  sortDatasetRows,
  deduplicateDatasetRows,
  computePivotSummary,
} from '@/lib/dataset-query-engine';
import {
  persistDatasetToIndexedDb,
  loadDatasetsFromIndexedDb,
} from '@/lib/indexeddb-manager';
import { SanitizedMarkdownRenderer } from '@/lib/markdown-sanitizer';
import {
  Skeleton,
  SkeletonRegion,
} from '@/components/skeletons/SkeletonPrimitives';
import { useDelayedLoading } from '@/components/skeletons/useSkeletonTiming';
import { ensureAiConsent } from '@/lib/ai-consent';
import { ReportFlagButton } from '@/components/ReportContentDialog';
import { AnimatePresence, motion } from 'motion/react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3SegmentedGroup,
  M3RippleButton,
  M3Switch,
  M3WavyProgress,
  M3Select,
} from '@/components/m3/M3ExpressivePrimitives';

const SAMPLE_SALES_CSV = `order_id,quarter,region,category,units_sold,unit_price,revenue,customer_tier
ORD-1001,Q1,North America,Enterprise Vault,42,290,12180,Enterprise
ORD-1002,Q1,Europe,Team Studio,65,140,9100,Mid-Market
ORD-1003,Q1,Asia Pacific,Pro Individual,110,49,5390,SMB
ORD-1004,Q2,North America,Enterprise Vault,58,290,16820,Enterprise
ORD-1005,Q2,Europe,Enterprise Vault,39,290,11310,Enterprise
ORD-1006,Q2,Asia Pacific,Team Studio,84,140,11760,Mid-Market
ORD-1007,Q3,North America,Enterprise Vault,76,290,22040,Enterprise
ORD-1008,Q3,Europe,Team Studio,92,140,12880,Mid-Market
ORD-1009,Q3,Asia Pacific,Enterprise Vault,51,290,14790,Enterprise
ORD-1010,Q3,Latin America,Pro Individual,95,49,4655,SMB
ORD-1011,Q4,North America,Enterprise Vault,94,290,27260,Enterprise
ORD-1012,Q4,Europe,Enterprise Vault,64,290,18560,Enterprise`;

function parseDelimitedRows(rawText: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < normalized.length && normalized[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      currentField = '';
      if (currentRow.some((cell) => cell.trim().length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
    } else {
      currentField += ch;
    }
  }

  currentRow.push(currentField);
  if (currentRow.some((cell) => cell.trim().length > 0)) {
    rows.push(currentRow);
  }

  return rows;
}

function parseDelimitedText(
  rawText: string,
  delimiter: ',' | '\t'
): Record<string, string>[] {
  const parsedRows = parseDelimitedRows(rawText, delimiter);
  if (parsedRows.length < 2) return [];

  const headers = parsedRows[0].map((h) => neutralizeCsvCell(h.trim()));

  return parsedRows.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => {
      const rawCell = cells[idx] ?? '';
      record[h || `col_${idx + 1}`] = neutralizeCsvCell(rawCell.trim());
    });
    return record;
  });
}

function formatCsvCellForExport(val: unknown): string {
  const safe = neutralizeCsvCell(String(val ?? ''));
  return `"${safe.replace(/"/g, '""')}"`;
}

export function DataAnalystWorkspace({
  activeProfile,
  unlockedSecretsMap,
  initialPromptHandoff,
  onClearPromptHandoff,
  onOpenModelsManager,
}: {
  activeProfile: UserModelProfile | null;
  unlockedSecretsMap: Record<string, DecryptedSecretBundle>;
  initialPromptHandoff?: string | null;
  onClearPromptHandoff?: () => void;
  onOpenModelsManager: () => void;
}) {
  const [datasetName, setDatasetName] = useState<string>(
    'sample_q1_q4_revenue.csv'
  );
  const [rows, setRows] = useState<Record<string, string>[]>(() =>
    parseDelimitedText(SAMPLE_SALES_CSV, ',')
  );
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Selected columns for SVG chart & pivot aggregation
  const [selectedMetricCol, setSelectedMetricCol] = useState<string>('revenue');
  const [selectedGroupCol, setSelectedGroupCol] = useState<string>('region');
  const [chartType, setChartType] = useState<'bar' | 'line' | 'share'>('bar');

  // Executable Filter, Search & Sort Workbench State
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterColumn, setFilterColumn] = useState<string>('');
  const [filterOperator, setFilterOperator] = useState<FilterOperator>('contains');
  const [filterValue, setFilterValue] = useState<string>('');
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [showDataTable, setShowDataTable] = useState<boolean>(false);
  const [dedupBanner, setDedupBanner] = useState<string | null>(null);

  // Area B: Analyst Chat + Expandable Calculation Steps
  const [queryInput, setQueryInput] = useState(
    'Compare revenue performance across regions and quarters, identify top growth drivers, and recommend Q1 targets.'
  );
  const [enableGeminiCodeExec, setEnableGeminiCodeExec] = useState(true);
  const [showCalcDrawer, setShowCalcDrawer] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analystReportMarkdown, setAnalystReportMarkdown] = useState<string>('');

  useEffect(() => {
    if (initialPromptHandoff && initialPromptHandoff.trim()) {
      setQueryInput(initialPromptHandoff.trim());
      onClearPromptHandoff?.();
    }
  }, [initialPromptHandoff, onClearPromptHandoff]);

  // Hydrate Data Analyst dataset from IndexedDB on workspace open
  const hydratedDatasetRef = React.useRef<boolean>(false);
  const [isHydratingDataset, setIsHydratingDataset] = useState(true);
  const showDatasetTableSkeleton = useDelayedLoading(isHydratingDataset, {
    delayMs: 150,
    minShowMs: 350,
  });

  useEffect(() => {
    let mounted = true;
    loadDatasetsFromIndexedDb()
      .then((datasets) => {
        if (!mounted) return;
        const saved = datasets.find(
          (d) =>
            d.id === 'data_analyst_active_dataset_v1' ||
            d.workspaceId === 'data_analyst'
        );
        if (saved && Array.isArray(saved.rows) && saved.rows.length > 0) {
          setDatasetName(saved.fileName || 'saved_dataset.csv');
          setRows(saved.rows as Record<string, string>[]);
        }
        hydratedDatasetRef.current = true;
        setIsHydratingDataset(false);
      })
      .catch(() => {
        hydratedDatasetRef.current = true;
        if (mounted) setIsHydratingDataset(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Persist active dataset to IndexedDB (enforces 5MB cap)
  useEffect(() => {
    if (!hydratedDatasetRef.current) return;
    const serialized = JSON.stringify(rows);
    const byteSize = new Blob([serialized]).size;
    persistDatasetToIndexedDb({
      id: 'data_analyst_active_dataset_v1',
      workspaceId: 'data_analyst',
      fileName: datasetName,
      rowCount: rows.length,
      byteSize,
      updatedAt: new Date().toISOString(),
      rows,
    }).catch((err) => {
      setUploadError(
        err instanceof Error
          ? err.message
          : 'Failed to persist dataset to IndexedDB.'
      );
    });
  }, [datasetName, rows]);

  const activeSecret = activeProfile
    ? unlockedSecretsMap[activeProfile.id]
    : undefined;

  const allColumnNames = useMemo(
    () => (rows.length > 0 ? Object.keys(rows[0]) : []),
    [rows]
  );

  // Executable Filter & Sort Pipeline (live slice feeds KPIs, SVG chart, pivot, and exports)
  const hasActiveFilter = Boolean(
    searchQuery.trim() || (filterColumn && filterValue.trim())
  );

  const activeRows = useMemo(() => {
    const filtered = filterDatasetRows(
      rows,
      filterColumn && filterValue.trim()
        ? { column: filterColumn, operator: filterOperator, value: filterValue }
        : null,
      searchQuery
    );
    return sortDatasetRows(filtered, sortColumn, sortDir);
  }, [rows, filterColumn, filterOperator, filterValue, searchQuery, sortColumn, sortDir]);

  // Deterministic statistical profile (recomputes live on active slice)
  const columnProfiles: ColumnStatsProfile[] = useMemo(
    () => computeDeterministicDatasetProfile(activeRows.length > 0 ? activeRows : rows),
    [activeRows, rows]
  );

  const numericColumns = useMemo(
    () => columnProfiles.filter((c) => c.type === 'numeric'),
    [columnProfiles]
  );
  const categoricalColumns = useMemo(
    () => columnProfiles.filter((c) => c.type === 'categorical'),
    [columnProfiles]
  );

  // Keep selected metric/group valid when dataset changes
  useEffect(() => {
    if (
      numericColumns.length > 0 &&
      !numericColumns.some((c) => c.column === selectedMetricCol)
    ) {
      setSelectedMetricCol(numericColumns[0].column);
    }
    if (
      categoricalColumns.length > 0 &&
      !categoricalColumns.some((c) => c.column === selectedGroupCol)
    ) {
      setSelectedGroupCol(categoricalColumns[0].column);
    }
  }, [numericColumns, categoricalColumns, selectedMetricCol, selectedGroupCol]);

  // Duplicate row detection on full dataset
  const duplicateRowCount = useMemo(
    () => deduplicateDatasetRows(rows).removedCount,
    [rows]
  );

  const handleDeduplicateRows = () => {
    const res = deduplicateDatasetRows(rows);
    if (res.removedCount > 0) {
      setRows(res.rows);
      setDedupBanner(`Removed ${res.removedCount} duplicate row${res.removedCount === 1 ? '' : 's'}.`);
    }
  };

  const handleToggleSortColumn = (col: string) => {
    if (sortColumn === col) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortColumn(col);
      setSortDir('desc');
    }
  };

  // Deterministic Pivot Aggregation (Group By selectedGroupCol -> Sum, Mean, Min, Max, Share)
  const pivotTableRows = useMemo(
    () => computePivotSummary(activeRows, selectedGroupCol, selectedMetricCol),
    [activeRows, selectedGroupCol, selectedMetricCol]
  );

  const activeMetricStats =
    numericColumns.find((c) => c.column === selectedMetricCol) ||
    numericColumns[0];

  const handleLoadSampleDataset = () => {
    setUploadError(null);
    setDatasetName('sample_q1_q4_revenue.csv');
    setRows(parseDelimitedText(SAMPLE_SALES_CSV, ','));
  };

  const handleDatasetFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_DATASET_BYTES) {
      setUploadError(
        `Dataset exceeds the 5 MB security limit (${(
          file.size /
          (1024 * 1024)
        ).toFixed(2)} MB). Please upload a file under 5 MB.`
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || '');
        if (file.name.endsWith('.json')) {
          const parsed = JSON.parse(text);
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          const sanitizedRows: Record<string, string>[] = arr
            .slice(0, 2500)
            .map((obj: Record<string, unknown>) => {
              const out: Record<string, string> = {};
              Object.entries(obj || {}).forEach(([k, v]) => {
                out[neutralizeCsvCell(k)] = neutralizeCsvCell(String(v ?? ''));
              });
              return out;
            });
          setDatasetName(file.name);
          setRows(sanitizedRows);
          setUploadError(null);
        } else {
          const delimiter = file.name.endsWith('.tsv') ? '\t' : ',';
          const parsedRows = parseDelimitedText(text, delimiter);
          if (parsedRows.length === 0) {
            setUploadError('Could not parse rows from uploaded file.');
            return;
          }
          setDatasetName(file.name);
          setRows(parsedRows);
          setUploadError(null);
        }
      } catch (err) {
        setUploadError(
          err instanceof Error ? err.message : 'Failed to parse dataset file.'
        );
      }
    };
    reader.readAsText(file);
  };

  const handleRunAnalystQuery = async () => {
    if (!activeProfile || !activeSecret?.rawApiKey) {
      setUploadError(
        'Connect and unlock an API key in API Keys & Models to run AI quantitative synthesis on your verified dataset stats.'
      );
      return;
    }

    try {
      await ensureAiConsent(activeProfile.provider, activeProfile.endpointUrl);
    } catch (consentErr) {
      setUploadError(
        consentErr instanceof Error
          ? consentErr.message
          : 'Analyst query cancelled: AI data-sharing consent was not granted.'
      );
      return;
    }

    setUploadError(null);
    setIsAnalyzing(true);

    try {
      const deterministicContext = JSON.stringify(
        {
          datasetName,
          rowCount: rows.length,
          duplicateRowCount,
          columnProfiles,
          pivotByGroup: {
            groupBy: selectedGroupCol,
            metric: selectedMetricCol,
            rows: pivotTableRows,
          },
        },
        null,
        2
      );

      const prompt = `You are a Principal Quantitative Data Analyst.
Below is the deterministic, pre-calculated statistical profile and pivot summary computed by our browser calculation engine (do NOT invent or alter these numbers: cite them accurately):

\`\`\`json
${deterministicContext}
\`\`\`

User Analytical Question:
"${queryInput}"

Provide:
1. Executive Quantitative Findings (citing exact totals, means, medians, and regional shares from the verified JSON above).
2. Anomaly & Distribution Diagnostics.
3. Reproducible Python (pandas) & SQL query snippets for downstream pipeline automation.`;

      const res = await executeByokChatCompletion({
        provider: activeProfile.provider,
        apiFormat: activeProfile.apiFormat,
        endpointUrl: activeProfile.endpointUrl,
        modelId: activeProfile.modelId,
        rawApiKey: activeSecret.rawApiKey,
        customHeadersJson: activeSecret.customHeadersJson,
        optionalParamsJson: activeProfile.optionalParamsJson,
        workspaceId: 'data-analyst',
        tools:
          enableGeminiCodeExec && activeProfile.provider === 'gemini'
            ? [{ codeExecution: {} }]
            : undefined,
        systemInstruction:
          'You are a Lead Data Scientist. Always ground every figure in the deterministic statistical profile provided.',
        messages: [
          {
            id: `da_${Date.now()}`,
            role: 'user',
            content: prompt,
            timestamp: Date.now(),
            modelCustomName: activeProfile.customName,
          },
        ],
        creativity: 0.3,
        replyLength: 2048,
      });

      setAnalystReportMarkdown(res.content);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Analyst query failed.'
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const downloadFile = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCleanedCsv = () => {
    const exportRows = activeRows.length > 0 ? activeRows : rows;
    if (!exportRows.length) return;
    const cols = Object.keys(exportRows[0]);
    const headerLine = cols.map((c) => formatCsvCellForExport(c)).join(',');
    const bodyLines = exportRows.map((r) =>
      cols.map((c) => formatCsvCellForExport(r[c] ?? '')).join(',')
    );
    downloadFile(
      `${hasActiveFilter ? 'filtered_' : 'cleaned_'}${datasetName.replace(/\.[^.]+$/, '')}.csv`,
      [headerLine, ...bodyLines].join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  const handleExportPivotCsv = () => {
    if (!pivotTableRows.length) return;
    const header = [
      selectedGroupCol,
      'count',
      `sum_${selectedMetricCol}`,
      `mean_${selectedMetricCol}`,
      'share_pct',
    ]
      .map((h) => formatCsvCellForExport(h))
      .join(',');
    const lines = pivotTableRows.map((r) =>
      [
        formatCsvCellForExport(r.group),
        r.count,
        r.sum,
        r.mean,
        r.sharePct,
      ].join(',')
    );
    downloadFile(
      `pivot_${selectedGroupCol}_by_${selectedMetricCol}.csv`,
      [header, ...lines].join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  const handleExportMarkdownReport = () => {
    const md = `# Pebble Data Analysts: Verified Executive Report\n\n- **Dataset**: \`${datasetName}\` (${rows.length} rows, ${columnProfiles.length} columns)\n- **Primary Metric (\`${selectedMetricCol}\`)**: Sum = ${activeMetricStats?.sum ?? 'N/A'} | Mean = ${activeMetricStats?.mean ?? 'N/A'} | Median = ${activeMetricStats?.median ?? 'N/A'}\n\n## Pivot Summary (${selectedGroupCol} × ${selectedMetricCol})\n\n| ${selectedGroupCol} | Count | Sum | Mean | Share % |\n| --- | --- | --- | --- | --- |\n${pivotTableRows
      .map(
        (r) =>
          `| ${r.group} | ${r.count} | ${r.sum} | ${r.mean} | ${r.sharePct}% |`
      )
      .join('\n')}\n\n## AI Analyst Narrative\n\n${
      analystReportMarkdown || 'Run an analyst query to populate narrative insights.'
    }\n`;
    downloadFile(
      `executive_report_${datasetName.replace(/\.[^.]+$/, '')}.md`,
      md,
      'text/markdown;charset=utf-8'
    );
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[#FFF8F3] p-5 md:p-6">
      {/* Top Studio Header + Area D Export Actions (Material 3 Expressive) */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#783D28]">
            Deterministic Data Science Studio · CSV Formula Guard Active · 5 MB Cap
          </div>
          <h2 className="mt-1 font-heading text-[21px] font-extrabold text-[#30251F]">
            Data Analysts: Schema Profiler, Verified Math &amp; Visual Canvas
          </h2>
        </div>

        {/* Area D: Export Panel */}
        <div className="flex flex-wrap items-center gap-2">
          <M3RippleButton
            tone="warm"
            onClick={handleLoadSampleDataset}
            className="min-h-[44px] bg-[#FCECE1] px-4 py-2 text-[12px] font-semibold text-[#783D28] hover:bg-[#FFE1D0]"
          >
            Load Sample Sales Dataset
          </M3RippleButton>
          <M3RippleButton
            tone="warm"
            onClick={handleExportCleanedCsv}
            className="min-h-[44px] flex items-center gap-1.5 border border-[#EBD6C8] bg-[#FFFFFF] px-4 py-2 text-[12px] font-semibold text-[#30251F] hover:border-[#F47F55] hover:bg-[#FFF0E5]"
          >
            <Download className="h-3.5 w-3.5 text-[#DF6842]" />
            Cleaned CSV
          </M3RippleButton>
          <M3RippleButton
            tone="warm"
            onClick={handleExportPivotCsv}
            className="min-h-[44px] flex items-center gap-1.5 border border-[#EBD6C8] bg-[#FFFFFF] px-4 py-2 text-[12px] font-semibold text-[#30251F] hover:border-[#F47F55] hover:bg-[#FFF0E5]"
          >
            <Table2 className="h-3.5 w-3.5 text-[#DF6842]" />
            Pivot CSV
          </M3RippleButton>
          <M3RippleButton
            tone="dark"
            onClick={handleExportMarkdownReport}
            className="min-h-[44px] flex items-center gap-1.5 bg-[#F47F55] px-4 py-2 text-[12px] font-bold text-[#30251F] hover:bg-[#EA7348]"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export MD Report
          </M3RippleButton>
        </div>
      </div>

      {isAnalyzing && (
        <div className="mb-4">
          <M3WavyProgress label="Running AI analyst query" />
        </div>
      )}

      {uploadError && (
        <div className="mb-4 flex items-center justify-between rounded-[14px] border border-[#A84436]/30 bg-[#FBEAE5] px-4 py-3 text-[13px] text-[#A84436]">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{uploadError}</span>
          </div>
          {!activeProfile && (
            <button
              type="button"
              onClick={onOpenModelsManager}
              className="rounded-[10px] bg-[#A84436] px-3 py-1 text-[12px] font-semibold text-[#FFFFFF]"
            >
              Connect Key
            </button>
          )}
        </div>
      )}

      {/* Area A: Dataset & Schema Inspector */}
      <div className="mb-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)] lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <span className="font-heading text-[15px] font-extrabold text-[#30251F]">
              Area A · Dataset &amp; Schema Inspector
            </span>
            <label className="min-h-[44px] flex cursor-pointer items-center gap-1.5 rounded-[12px] border border-[#EBD6C8] bg-[#FFF8F3] px-3.5 py-1.5 text-[12px] font-semibold text-[#30251F] hover:border-[#F47F55] hover:bg-[#FCECE1] transition-colors">
              <Upload className="h-3.5 w-3.5 text-[#DF6842]" />
              Upload CSV / TSV / JSON
              <input
                type="file"
                accept=".csv,.tsv,.json,text/csv,application/json"
                onChange={handleDatasetFileUpload}
                className="hidden"
              />
            </label>
          </div>

          <div className="mb-3 grid grid-cols-3 gap-2 rounded-[14px] bg-[#FFF8F3] p-3 text-center">
            <div>
              <div className="text-[11px] text-[#7A6459]">
                {hasActiveFilter ? 'Filtered Rows' : 'Rows'}
              </div>
              <div className="font-mono text-[16px] font-bold text-[#30251F]">
                {hasActiveFilter ? `${activeRows.length}/${rows.length}` : rows.length}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#7A6459]">Columns</div>
              <div className="font-mono text-[16px] font-bold text-[#30251F]">
                {columnProfiles.length}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#7A6459]">Duplicates</div>
              <div className="flex items-center justify-center gap-1.5">
                <span className="font-mono text-[16px] font-bold text-[#2E6F4E]">
                  {duplicateRowCount}
                </span>
                {duplicateRowCount > 0 && (
                  <button
                    type="button"
                    onClick={handleDeduplicateRows}
                    className="rounded-[8px] bg-[#FFE1D0] px-2 py-0.5 text-[10px] font-semibold text-[#783D28] hover:bg-[#F47F55]"
                  >
                    Clean
                  </button>
                )}
              </div>
            </div>
          </div>
          {dedupBanner && (
            <div className="mb-3 flex items-center justify-between rounded-[10px] bg-[#E6F4EC] px-3 py-1.5 text-[12px] font-medium text-[#2E6F4E]">
              <span>{dedupBanner}</span>
              <button
                type="button"
                onClick={() => setDedupBanner(null)}
                className="text-[#2E6F4E] hover:opacity-75"
                aria-label="Dismiss deduplication notice"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {showDatasetTableSkeleton ? (
            <SkeletonRegion
              label="dataset schema table"
              className="rounded-[12px] border border-[#F0DED2] p-3 space-y-2"
            >
              {[0, 1, 2, 3, 4].map((rowIdx) => (
                <Skeleton key={rowIdx} w="w-full" h="h-7" radius={8} />
              ))}
            </SkeletonRegion>
          ) : (
            <div className="max-h-[210px] overflow-auto rounded-[12px] border border-[#F0DED2]">
              <table className="w-full text-left text-[12px]">
                <thead className="bg-[#FFF0E5] text-[#783D28]">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Column</th>
                    <th className="px-3 py-2 font-semibold">Type</th>
                    <th className="px-3 py-2 font-semibold">Nulls</th>
                    <th className="px-3 py-2 font-semibold">Unique</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0DED2]">
                  {columnProfiles.map((col) => (
                    <tr key={col.column} className="hover:bg-[#FFF8F3]">
                      <td className="px-3 py-1.5 font-mono font-medium text-[#30251F]">
                        {col.column}
                      </td>
                      <td className="px-3 py-1.5">
                        <span
                          className={`rounded-[6px] px-2 py-0.5 text-[10px] font-semibold ${
                            col.type === 'numeric'
                              ? 'bg-[#FFE1D0] text-[#783D28]'
                              : 'bg-[#F3E6DE] text-[#7A6459]'
                          }`}
                        >
                          {col.type}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 font-mono text-[#7A6459]">
                        {col.missingCount}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-[#7A6459]">
                        {col.uniqueCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Area C: Verified Results Canvas (KPIs + SVG Chart + Pivot Table) */}
        <div className="rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)] lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="font-heading text-[15px] font-extrabold text-[#30251F]">
              Area C · Verified Results Canvas (Deterministic Math)
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <M3Select
                size="sm"
                value={selectedGroupCol}
                ariaLabel="Group by column"
                className="min-w-[140px]"
                options={categoricalColumns.map((c) => ({
                  value: c.column,
                  label: `Group: ${c.column}`,
                }))}
                onChange={setSelectedGroupCol}
              />
              <M3Select
                size="sm"
                value={selectedMetricCol}
                ariaLabel="Metric column"
                className="min-w-[140px]"
                options={numericColumns.map((c) => ({
                  value: c.column,
                  label: `Metric: ${c.column}`,
                }))}
                onChange={setSelectedMetricCol}
              />
              <M3SegmentedGroup
                size="sm"
                options={[
                  { id: 'bar', label: 'Bar' },
                  { id: 'line', label: 'Line' },
                  { id: 'share', label: 'Share' },
                ]}
                value={chartType}
                onChange={setChartType}
                layoutGroupId="data-analyst-chart-pill"
                ariaLabel="Chart visualization type"
              />
            </div>
          </div>

          {/* Interactive Filter, Search & Sort Query Bar */}
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-[16px] border border-[#EBD6C8] bg-[#FFF8F3] p-2.5">
            <div className="relative flex-1 min-w-[140px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7A6459]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search rows..."
                aria-label="Search dataset rows"
                className="w-full min-h-[38px] rounded-[10px] border border-[#E5CFC0] bg-[#FFFFFF] py-1.5 pl-8.5 pr-3 text-[12px] text-[#30251F] focus:border-[#DF6842] focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Filter className="h-3.5 w-3.5 text-[#DF6842]" />
              <M3Select
                size="sm"
                value={filterColumn}
                ariaLabel="Filter column"
                className="min-w-[120px]"
                options={[
                  { value: '', label: 'All columns' },
                  ...allColumnNames.map((col) => ({ value: col, label: col })),
                ]}
                onChange={setFilterColumn}
              />
              <M3Select
                size="sm"
                value={filterOperator}
                ariaLabel="Filter operator"
                className="min-w-[96px]"
                options={[
                  { value: 'contains', label: 'contains' },
                  { value: 'equals', label: '=' },
                  { value: 'not_equals', label: '!=' },
                  { value: 'gt', label: '>' },
                  { value: 'gte', label: '>=' },
                  { value: 'lt', label: '<' },
                  { value: 'lte', label: '<=' },
                ]}
                onChange={(val) => setFilterOperator(val as FilterOperator)}
              />
              <input
                type="text"
                value={filterValue}
                onChange={(e) => setFilterValue(e.target.value)}
                placeholder="Value..."
                aria-label="Filter value"
                className="w-24 min-h-[38px] rounded-[10px] border border-[#E5CFC0] bg-[#FFFFFF] px-3 py-1.5 text-[12px] text-[#30251F] focus:border-[#DF6842] focus:outline-none"
              />
              <AnimatePresence>
                {hasActiveFilter && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    transition={M3_SPRINGS.expressiveFastSpatial}
                  >
                    <M3RippleButton
                      type="button"
                      tone="warm"
                      morph="pill"
                      onClick={() => {
                        setSearchQuery('');
                        setFilterColumn('');
                        setFilterValue('');
                      }}
                      className="min-h-[38px] rounded-[10px] bg-[#FFE1D0] px-3 py-1.5 text-[11px] font-semibold text-[#783D28] hover:bg-[#F47F55]"
                    >
                      Clear ({activeRows.length}/{rows.length})
                    </M3RippleButton>
                  </motion.div>
                )}
              </AnimatePresence>
              <M3RippleButton
                type="button"
                tone="warm"
                morph="pill"
                onClick={() => setShowDataTable((v) => !v)}
                className="min-h-[38px] rounded-[10px] border border-[#EBD6C8] bg-[#FFFFFF] px-3.5 py-1.5 text-[11px] font-semibold text-[#30251F] hover:border-[#DF6842] hover:bg-[#FFF2E9]"
              >
                {showDataTable ? 'Hide Rows' : `Inspect Rows (${activeRows.length})`}
              </M3RippleButton>
            </div>
          </div>

          {/* Executive Summary KPI Cards */}
          {activeMetricStats && (
            <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              <div className="rounded-[14px] border border-[#F0DED2] bg-[#FFF0E5] p-3">
                <div className="text-[11px] text-[#783D28]">Sum ({activeMetricStats.column})</div>
                <div className="font-mono text-[15px] font-bold text-[#30251F]">
                  {activeMetricStats.sum?.toLocaleString()}
                </div>
              </div>
              <div className="rounded-[14px] border border-[#F0DED2] bg-[#FFF8F3] p-3">
                <div className="text-[11px] text-[#7A6459]">Mean</div>
                <div className="font-mono text-[15px] font-bold text-[#30251F]">
                  {activeMetricStats.mean?.toLocaleString()}
                </div>
              </div>
              <div className="rounded-[14px] border border-[#F0DED2] bg-[#FFF8F3] p-3">
                <div className="text-[11px] text-[#7A6459]">Median</div>
                <div className="font-mono text-[15px] font-bold text-[#30251F]">
                  {activeMetricStats.median?.toLocaleString()}
                </div>
              </div>
              <div className="rounded-[14px] border border-[#F0DED2] bg-[#FFF8F3] p-3">
                <div className="text-[11px] text-[#7A6459]">Min / Max</div>
                <div className="font-mono text-[13px] font-bold text-[#30251F]">
                  {activeMetricStats.min} / {activeMetricStats.max}
                </div>
              </div>
              <div className="rounded-[14px] border border-[#F0DED2] bg-[#FFF8F3] p-3">
                <div className="text-[11px] text-[#7A6459]">Std Dev</div>
                <div className="font-mono text-[15px] font-bold text-[#30251F]">
                  {activeMetricStats.stdDev}
                </div>
              </div>
            </div>
          )}

          {/* Interactive SVG Visualization + Pivot Summary */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-[14px] border border-[#F0DED2] bg-[#FFF8F3] p-3.5">
              <div className="mb-2 text-[11px] font-semibold text-[#7A6459]">
                SVG Visualization ({selectedGroupCol} × {selectedMetricCol})
              </div>
              {pivotTableRows.length > 0 && (
                <svg viewBox="0 0 320 155" className="h-36 w-full overflow-visible">
                  {chartType === 'bar' &&
                    (() => {
                      const maxVal = Math.max(...pivotTableRows.map((r) => r.sum), 1);
                      const barW = Math.min(44, Math.floor(240 / pivotTableRows.length));
                      return pivotTableRows.slice(0, 6).map((item, i) => {
                        const h = Math.max(8, Math.round((item.sum / maxVal) * 100));
                        const x = 24 + i * (barW + 14);
                        const y = 120 - h;
                        return (
                          <g key={item.group}>
                            <rect
                              x={x}
                              y={y}
                              width={barW}
                              height={h}
                              rx={6}
                              fill={i === 0 ? '#F47F55' : i === 1 ? '#C86D4B' : '#30251F'}
                            />
                            <text
                              x={x + barW / 2}
                              y={y - 5}
                              textAnchor="middle"
                              fontSize="9"
                              fill="#30251F"
                            >
                              {item.sum.toLocaleString()}
                            </text>
                            <text
                              x={x + barW / 2}
                              y={136}
                              textAnchor="middle"
                              fontSize="9"
                              fill="#7A6459"
                            >
                              {item.group.slice(0, 9)}
                            </text>
                          </g>
                        );
                      });
                    })()}

                  {chartType === 'line' &&
                    (() => {
                      const maxVal = Math.max(...pivotTableRows.map((r) => r.sum), 1);
                      const pts = pivotTableRows.slice(0, 6).map((item, i, arr) => {
                        const x = 30 + (i * 250) / Math.max(1, arr.length - 1);
                        const y = 118 - (item.sum / maxVal) * 95;
                        return { x, y, item };
                      });
                      const poly = pts.map((p) => `${p.x},${p.y}`).join(' ');
                      return (
                        <g>
                          <polyline
                            fill="none"
                            stroke="#F47F55"
                            strokeWidth="3"
                            points={poly}
                          />
                          {pts.map((p) => (
                            <g key={p.item.group}>
                              <circle
                                cx={p.x}
                                cy={p.y}
                                r={4.5}
                                fill="#30251F"
                                stroke="#FFF8F3"
                                strokeWidth="1.5"
                              />
                              <text
                                x={p.x}
                                y={136}
                                textAnchor="middle"
                                fontSize="9"
                                fill="#7A6459"
                              >
                                {p.item.group.slice(0, 8)}
                              </text>
                            </g>
                          ))}
                        </g>
                      );
                    })()}

                  {chartType === 'share' &&
                    pivotTableRows.slice(0, 5).map((item, i) => {
                      const y = 18 + i * 26;
                      const w = Math.max(6, Math.round((item.sharePct / 100) * 180));
                      return (
                        <g key={item.group}>
                          <text x={4} y={y + 11} fontSize="10" fill="#30251F">
                            {item.group.slice(0, 12)}
                          </text>
                          <rect
                            x={95}
                            y={y}
                            width={w}
                            height={14}
                            rx={5}
                            fill={i === 0 ? '#F47F55' : '#C86D4B'}
                          />
                          <text x={95 + w + 6} y={y + 11} fontSize="10" fill="#7A6459">
                            {item.sharePct}%
                          </text>
                        </g>
                      );
                    })}
                </svg>
              )}
            </div>

            {/* Clean Summary Pivot Table */}
            <div className="max-h-[175px] overflow-y-auto rounded-[14px] border border-[#F0DED2]">
              <table className="w-full text-left text-[12px]">
                <thead className="bg-[#FFF0E5] text-[#783D28]">
                  <tr>
                    <th className="px-2.5 py-2 font-semibold">{selectedGroupCol}</th>
                    <th className="px-2.5 py-2 font-semibold">Sum</th>
                    <th className="px-2.5 py-2 font-semibold">Mean</th>
                    <th className="px-2.5 py-2 font-semibold">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0DED2]">
                  {pivotTableRows.map((row) => (
                    <tr key={row.group}>
                      <td className="px-2.5 py-1.5 font-medium text-[#30251F]">
                        {row.group}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-[#30251F]">
                        {row.sum.toLocaleString()}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-[#7A6459]">
                        {row.mean.toLocaleString()}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-[#783D28]">
                        {row.sharePct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Collapsible Sortable Raw Data Table Preview */}
          {showDataTable && (
            <div className="mt-4 overflow-hidden rounded-[14px] border border-[#F0DED2]">
              <div className="flex items-center justify-between bg-[#FFF0E5] px-3 py-2 text-[11px] font-semibold text-[#783D28]">
                <span>
                  Live Data Slice ({activeRows.length} matching row
                  {activeRows.length === 1 ? '' : 's'}
                  {activeRows.length > 100 ? ', showing first 100' : ''})
                </span>
                {sortColumn && (
                  <span className="font-mono">
                    Sorted by {sortColumn} ({sortDir})
                  </span>
                )}
              </div>
              <div className="max-h-[220px] overflow-auto">
                <table className="w-full text-left text-[12px]">
                  <thead className="sticky top-0 bg-[#FFF8F3] text-[#783D28] border-b border-[#F0DED2]">
                    <tr>
                      {allColumnNames.map((col) => (
                        <th key={col} className="px-2.5 py-1.5 font-semibold whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleToggleSortColumn(col)}
                            className="inline-flex items-center gap-1 hover:text-[#30251F] cursor-pointer"
                          >
                            <span>{col}</span>
                            <ArrowUpDown className="h-3 w-3 opacity-70" />
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0DED2]">
                    {activeRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={Math.max(1, allColumnNames.length)}
                          className="px-3 py-4 text-center text-[#7A6459]"
                        >
                          No rows match the active filter criteria.
                        </td>
                      </tr>
                    ) : (
                      activeRows.slice(0, 100).map((row, idx) => (
                        <tr key={idx} className="hover:bg-[#FFF8F3]">
                          {allColumnNames.map((col) => (
                            <td
                              key={col}
                              className="px-2.5 py-1.5 font-mono text-[11px] text-[#30251F] whitespace-nowrap"
                            >
                              {row[col] ?? ''}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Area B: Analyst Chat + Expandable Calculation Steps */}
      <div className="rounded-[28px] border border-[#F0DED2] bg-[#FFFFFF] p-5 shadow-[0_8px_28px_rgba(48,37,31,0.05)]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-heading text-[15px] font-bold text-[#30251F]">
              Area B · Analyst Query &amp; Grounded Quantitative Synthesis
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 text-[12px] font-medium text-[#5E4B42]">
              <M3Switch
                checked={enableGeminiCodeExec}
                onChange={setEnableGeminiCodeExec}
                ariaLabel="Toggle Gemini Code Execution tool"
              />
              <span>Gemini Code Execution Tool Ready</span>
            </div>

            <button
              type="button"
              onClick={() => setShowCalcDrawer((v) => !v)}
              className="min-h-[44px] flex items-center gap-1 rounded-[10px] border border-[#F0DED2] bg-[#FFF8F3] px-3 py-1 text-[12px] font-semibold text-[#30251F] hover:border-[#F47F55]"
            >
              <Code2 className="h-3.5 w-3.5 text-[#DF6842]" />
              Calculation Steps Drawer
              {showCalcDrawer ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {showCalcDrawer && (
          <div className="mb-4 rounded-[14px] bg-[#30251F] p-4 font-mono text-[12px] text-[#FFF4EC]">
            <div className="mb-1.5 text-[11px] font-semibold text-[#FFE1D0]">
              {'// Deterministic Browser Calculation Steps & Equivalent Python / SQL'}
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap">
              {`# 1. Deterministic Type & Null Profiler (lib/phase2-security.ts)
df = pd.read_csv("${datasetName}")
summary = df.groupby("${selectedGroupCol}")["${selectedMetricCol}"].agg(["count", "sum", "mean"])
summary["share_pct"] = (summary["sum"] / summary["sum"].sum() * 100).round(1)

-- Equivalent Verified SQL:
SELECT ${selectedGroupCol},
       COUNT(*) AS row_count,
       SUM(${selectedMetricCol}) AS total_${selectedMetricCol},
       AVG(${selectedMetricCol}) AS mean_${selectedMetricCol}
FROM dataset
GROUP BY ${selectedGroupCol}
ORDER BY total_${selectedMetricCol} DESC;`}
            </pre>
          </div>
        )}

        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Ask an analytical question about your dataset..."
            className="flex-1 rounded-[14px] border border-[#F0DED2] bg-[#FFF8F3] px-4 py-2.5 text-[14px] text-[#30251F] focus:border-[#F47F55] focus:outline-none"
          />
          <button
            type="button"
            disabled={isAnalyzing}
            onClick={handleRunAnalystQuery}
            className="flex items-center justify-center gap-2 rounded-[14px] bg-[#F47F55] px-5 py-2.5 text-[13px] font-semibold text-[#30251F] transition-colors hover:bg-[#DF6842] disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" />
            {isAnalyzing ? 'Analyzing Dataset...' : 'Run Grounded Analysis'}
          </button>
        </div>

        {analystReportMarkdown && (
          <div className="mt-4 rounded-[16px] border border-[#F0DED2] bg-[#FFF0E5] p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[12px] font-semibold text-[#783D28]">
                Grounded AI Quantitative Synthesis
              </span>
              <ReportFlagButton
                workspace="data-analyst"
                provider={activeProfile?.provider}
                model={activeProfile?.modelId}
                excerpt={analystReportMarkdown}
                onHideReply={() => setAnalystReportMarkdown('')}
              />
            </div>
            <SanitizedMarkdownRenderer content={analystReportMarkdown} />
          </div>
        )}
      </div>
    </div>
  );
}
