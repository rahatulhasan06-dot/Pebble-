export type FilterOperator =
  | 'contains'
  | 'equals'
  | 'not_equals'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte';

export interface DatasetFilterRule {
  column: string;
  operator: FilterOperator;
  value: string;
}

export interface PivotSummaryRow {
  group: string;
  count: number;
  sum: number;
  mean: number;
  min: number;
  max: number;
  sharePct: number;
}

export function parseNumericCell(raw: string | undefined): number {
  if (raw === undefined || raw === null) return Number.NaN;
  const cleaned = String(raw).trim().replace(/[$,%\s,]/g, '');
  if (!cleaned) return Number.NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : Number.NaN;
}

export function matchesFilterRule(
  row: Record<string, string>,
  rule: DatasetFilterRule
): boolean {
  const value = rule.value.trim();
  if (!rule.column || !value) return true;

  const cellRaw = String(row[rule.column] ?? '').trim();
  const cellLower = cellRaw.toLowerCase();
  const targetLower = value.toLowerCase();

  switch (rule.operator) {
    case 'contains':
      return cellLower.includes(targetLower);
    case 'equals': {
      const a = parseNumericCell(cellRaw);
      const b = parseNumericCell(value);
      if (Number.isFinite(a) && Number.isFinite(b)) return a === b;
      return cellLower === targetLower;
    }
    case 'not_equals': {
      const a = parseNumericCell(cellRaw);
      const b = parseNumericCell(value);
      if (Number.isFinite(a) && Number.isFinite(b)) return a !== b;
      return cellLower !== targetLower;
    }
    case 'gt': {
      const a = parseNumericCell(cellRaw);
      const b = parseNumericCell(value);
      return Number.isFinite(a) && Number.isFinite(b) && a > b;
    }
    case 'gte': {
      const a = parseNumericCell(cellRaw);
      const b = parseNumericCell(value);
      return Number.isFinite(a) && Number.isFinite(b) && a >= b;
    }
    case 'lt': {
      const a = parseNumericCell(cellRaw);
      const b = parseNumericCell(value);
      return Number.isFinite(a) && Number.isFinite(b) && a < b;
    }
    case 'lte': {
      const a = parseNumericCell(cellRaw);
      const b = parseNumericCell(value);
      return Number.isFinite(a) && Number.isFinite(b) && a <= b;
    }
    default:
      return true;
  }
}

export function filterDatasetRows(
  rows: Record<string, string>[],
  rule: DatasetFilterRule | null,
  searchQuery = ''
): Record<string, string>[] {
  const q = searchQuery.trim().toLowerCase();
  return rows.filter((row) => {
    if (rule && rule.column && rule.value.trim() && !matchesFilterRule(row, rule)) {
      return false;
    }
    if (q) {
      const matched = Object.values(row).some((val) =>
        String(val ?? '').toLowerCase().includes(q)
      );
      if (!matched) return false;
    }
    return true;
  });
}

export function sortDatasetRows(
  rows: Record<string, string>[],
  sortColumn: string | null,
  direction: 'asc' | 'desc' = 'desc'
): Record<string, string>[] {
  if (!sortColumn) return rows;
  const factor = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const rawA = String(a[sortColumn] ?? '');
    const rawB = String(b[sortColumn] ?? '');
    const numA = parseNumericCell(rawA);
    const numB = parseNumericCell(rawB);
    if (Number.isFinite(numA) && Number.isFinite(numB)) {
      return (numA - numB) * factor;
    }
    return rawA.localeCompare(rawB, undefined, { numeric: true, sensitivity: 'base' }) * factor;
  });
}

export function deduplicateDatasetRows(rows: Record<string, string>[]): {
  rows: Record<string, string>[];
  removedCount: number;
} {
  const seen = new Set<string>();
  const unique: Record<string, string>[] = [];
  let removedCount = 0;

  for (const row of rows) {
    const keys = Object.keys(row).sort();
    const signature = JSON.stringify(keys.map((k) => [k, row[k] ?? '']));
    if (seen.has(signature)) {
      removedCount += 1;
    } else {
      seen.add(signature);
      unique.push(row);
    }
  }

  return { rows: unique, removedCount };
}

export function computePivotSummary(
  rows: Record<string, string>[],
  groupColumn: string,
  metricColumn: string
): PivotSummaryRow[] {
  if (!rows.length || !groupColumn || !metricColumn) return [];

  const groups: Record<
    string,
    { group: string; count: number; sum: number; min: number; max: number }
  > = {};

  for (const row of rows) {
    const key = row[groupColumn]?.trim() || 'Unspecified';
    const parsed = parseNumericCell(row[metricColumn]);
    const val = Number.isFinite(parsed) ? parsed : 0;

    if (!groups[key]) {
      groups[key] = { group: key, count: 0, sum: 0, min: val, max: val };
    }
    groups[key].count += 1;
    groups[key].sum += val;
    if (val < groups[key].min) groups[key].min = val;
    if (val > groups[key].max) groups[key].max = val;
  }

  const totalSum = Object.values(groups).reduce((acc, g) => acc + g.sum, 0) || 1;
  return Object.values(groups)
    .map((g) => ({
      group: g.group,
      count: g.count,
      sum: Number(g.sum.toFixed(2)),
      mean: Number((g.sum / g.count).toFixed(2)),
      min: Number(g.min.toFixed(2)),
      max: Number(g.max.toFixed(2)),
      sharePct: Number(((g.sum / totalSum) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.sum - a.sum);
}
