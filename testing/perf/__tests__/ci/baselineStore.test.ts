import { describe, expect, it } from 'vitest';

import {
  baselinePath,
  findNearestBaseline,
  parseBaseline,
  serializeBaseline,
  type BaselineRecord,
} from '../../src/ci/baselineStore';
import type { MeasuredPerfResult, UnavailablePerfResult } from '../../src/metrics/result';

const measured: MeasuredPerfResult = {
  target: 'node-headless',
  scene: 'mixed-1506',
  script: 'hover',
  phase: 'settle',
  metric: 'deltaBytes',
  label: 'Delta bytes',
  unit: 'bytes',
  lowerIsBetter: true,
  value: 42,
  unavailable: false,
};

// A real entry from `UNAVAILABLE_METRICS` (`src/metrics/collect.ts`) — every
// committed run reports exactly four of these per phase, so a round-trip
// test that never exercises this arm has not actually tested the union.
const unavailable: UnavailablePerfResult = {
  target: 'node-headless',
  scene: 'mixed-1506',
  script: 'hover',
  phase: 'settle',
  metric: 'dirtyNodes',
  label: 'Dirty nodes',
  unit: 'count',
  lowerIsBetter: true,
  value: null,
  unavailable: true,
  reason: 'DirtyTracker.flush() is private inside RenderCoreCanvasEngine with no getter.',
};

describe('baseline store', () => {
  it('round-trips a record with no results', () => {
    const record: BaselineRecord = { sha: 'abc123', harnessVersion: 1, results: [] };
    expect(parseBaseline(serializeBaseline(record))).toEqual(record);
  });

  it('round-trips a measured result', () => {
    const record: BaselineRecord = { sha: 'abc123', harnessVersion: 1, results: [measured] };
    expect(parseBaseline(serializeBaseline(record))).toEqual(record);
  });

  it('round-trips an UNAVAILABLE result — value: null, unavailable: true, and reason all survive', () => {
    const record: BaselineRecord = { sha: 'abc123', harnessVersion: 1, results: [unavailable] };
    const roundTripped = parseBaseline(serializeBaseline(record));
    expect(roundTripped).toEqual(record);
    // Guard the exact shape a JSON/non-TS consumer (the CI comment step)
    // depends on — `value: null` sitting next to `unavailable: true`, not a
    // measured zero and not a missing key.
    const result = roundTripped.results[0] as UnavailablePerfResult;
    expect(result.value).toBeNull();
    expect(result.unavailable).toBe(true);
    expect(typeof result.reason).toBe('string');
  });

  it('round-trips a mix of measured and unavailable results in one record', () => {
    const record: BaselineRecord = {
      sha: 'abc123',
      harnessVersion: 1,
      results: [measured, unavailable],
    };
    expect(parseBaseline(serializeBaseline(record))).toEqual(record);
  });

  it('serializes to stable, key-sorted JSON — object identity and key insertion order do not affect the output', () => {
    const record: BaselineRecord = { sha: 'abc123', harnessVersion: 1, results: [measured, unavailable] };

    // A freshly constructed object carrying the same content, not the same
    // reference, serializes identically — rules out a cache or memo keyed on
    // object identity rather than on content.
    expect(serializeBaseline({ ...record })).toBe(serializeBaseline(record));

    // The actual "key-sorted" claim: the SAME content with its keys inserted
    // in the OPPOSITE order must produce BYTE-IDENTICAL output. This is the
    // assertion that would actually fail without key sorting — a plain
    // `JSON.stringify` preserves insertion order, so an unsorted serializer
    // would emit `results` before `sha` here and disagree with `record`.
    const reordered: BaselineRecord = {
      results: record.results,
      harnessVersion: record.harnessVersion,
      sha: record.sha,
    };
    expect(serializeBaseline(reordered)).toBe(serializeBaseline(record));
  });

  it('computes the baseline path as baselines/<sha>.json', () => {
    expect(baselinePath('abc123')).toBe('baselines/abc123.json');
  });

  it('prefers the exact merge base', () => {
    const found = findNearestBaseline(['a', 'b', 'c'], (s) => s === 'a' || s === 'c');
    expect(found).toEqual({ sha: 'a', distance: 0 });
  });

  it('falls back to the nearest ancestor and reports the distance', () => {
    const found = findNearestBaseline(['a', 'b', 'c'], (s) => s === 'c');
    expect(found).toEqual({ sha: 'c', distance: 2 });
  });

  it('returns null when nothing is stored', () => {
    expect(findNearestBaseline(['a', 'b'], () => false)).toBeNull();
  });
});
