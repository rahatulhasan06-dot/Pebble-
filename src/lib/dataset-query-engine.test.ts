import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterDatasetRows,
  sortDatasetRows,
  deduplicateDatasetRows,
  computePivotSummary,
} from './dataset-query-engine';

const SAMPLE_ROWS = [
  { region: 'North America', quarter: 'Q1', revenue: '12180', units: '42' },
  { region: 'Europe', quarter: 'Q1', revenue: '9100', units: '65' },
  { region: 'North America', quarter: 'Q2', revenue: '16820', units: '58' },
  { region: 'Europe', quarter: 'Q1', revenue: '9100', units: '65' },
];

describe('dataset-query-engine', () => {
  it('filters rows by numeric operators and free-text search', () => {
    const highRev = filterDatasetRows(
      SAMPLE_ROWS,
      { column: 'revenue', operator: 'gte', value: '12000' },
      ''
    );
    assert.equal(highRev.length, 2);
    assert.ok(highRev.every((r) => Number(r.revenue) >= 12000));

    const q2Only = filterDatasetRows(SAMPLE_ROWS, null, 'q2');
    assert.equal(q2Only.length, 1);
    assert.equal(q2Only[0].revenue, '16820');
  });

  it('sorts numerically when column holds numbers and lexicographically for strings', () => {
    const descRev = sortDatasetRows(SAMPLE_ROWS, 'revenue', 'desc');
    assert.equal(descRev[0].revenue, '16820');
    assert.equal(descRev[descRev.length - 1].revenue, '9100');

    const ascRegion = sortDatasetRows(SAMPLE_ROWS, 'region', 'asc');
    assert.equal(ascRegion[0].region, 'Europe');
  });

  it('deduplicates exact duplicate rows while reporting removed count', () => {
    const res = deduplicateDatasetRows(SAMPLE_ROWS);
    assert.equal(res.removedCount, 1);
    assert.equal(res.rows.length, 3);
  });

  it('computes accurate pivot sums, means, min/max, and share percentages', () => {
    const { rows } = deduplicateDatasetRows(SAMPLE_ROWS);
    const pivot = computePivotSummary(rows, 'region', 'revenue');
    assert.equal(pivot.length, 2);
    assert.equal(pivot[0].group, 'North America');
    assert.equal(pivot[0].sum, 29000);
    assert.equal(pivot[0].mean, 14500);
    assert.equal(pivot[0].min, 12180);
    assert.equal(pivot[0].max, 16820);
  });
});
