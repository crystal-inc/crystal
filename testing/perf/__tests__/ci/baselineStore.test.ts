import { describe, expect, it } from 'vitest';

import {
  baselinePath,
  findNearestBaseline,
  parseBaseline,
  serializeBaseline,
  type BaselineRecord,
} from '../../src/ci/baselineStore';
import type {
  MeasuredPerfResult,
  UnavailablePerfResult,
} from '../../src/metrics/result';
import { PERF_HARNESS_VERSION } from '../../src/version';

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

// A real entry from `UNAVAILABLE_METRICS` — a round-trip test that never exercises this
// arm has not actually tested the union.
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
  reason:
    'DirtyTracker.flush() is private inside RenderCoreCanvasEngine with no getter.',
};

describe('baseline store', () => {
  it('round-trips a record with no results', () => {
    const record: BaselineRecord = {
      sha: 'abc123',
      harnessVersion: PERF_HARNESS_VERSION,
      results: [],
    };
    expect(parseBaseline(serializeBaseline(record))).toEqual(record);
  });

  it('round-trips a measured result', () => {
    const record: BaselineRecord = {
      sha: 'abc123',
      harnessVersion: PERF_HARNESS_VERSION,
      results: [measured],
    };
    expect(parseBaseline(serializeBaseline(record))).toEqual(record);
  });

  it('round-trips an UNAVAILABLE result — value: null, unavailable: true, and reason all survive', () => {
    const record: BaselineRecord = {
      sha: 'abc123',
      harnessVersion: PERF_HARNESS_VERSION,
      results: [unavailable],
    };
    const roundTripped = parseBaseline(serializeBaseline(record));
    expect(roundTripped).toEqual(record);
    // Guards the exact shape a JSON/non-TS consumer depends on: value: null beside
    // unavailable: true, not a measured zero and not a missing key.
    const result = roundTripped.results[0] as UnavailablePerfResult;
    expect(result.value).toBeNull();
    expect(result.unavailable).toBe(true);
    expect(typeof result.reason).toBe('string');
  });

  it('round-trips a mix of measured and unavailable results in one record', () => {
    const record: BaselineRecord = {
      sha: 'abc123',
      harnessVersion: PERF_HARNESS_VERSION,
      results: [measured, unavailable],
    };
    expect(parseBaseline(serializeBaseline(record))).toEqual(record);
  });

  it('serializes to stable, key-sorted JSON — object identity and key insertion order do not affect the output', () => {
    const record: BaselineRecord = {
      sha: 'abc123',
      harnessVersion: PERF_HARNESS_VERSION,
      results: [measured, unavailable],
    };

    // A freshly constructed object, not the same reference, rules out a cache keyed on identity.
    expect(serializeBaseline({ ...record })).toBe(serializeBaseline(record));

    // The actual "key-sorted" claim: keys inserted in the OPPOSITE order must still produce
    // BYTE-IDENTICAL output — a plain JSON.stringify would emit `results` before `sha` here.
    const reordered: BaselineRecord = {
      results: record.results,
      harnessVersion: record.harnessVersion,
      sha: record.sha,
    };
    expect(serializeBaseline(reordered)).toBe(serializeBaseline(record));
  });

  // The orphan branch keeps every baseline forever, so an ancestor walk can land on one
  // written several schema versions ago — diffing across that is the thing the field exists
  // to prevent, and it only prevents it if the parser refuses.
  it('refuses a record written by a different harness version, naming both', () => {
    const stale = serializeBaseline({
      sha: 'abc123',
      harnessVersion: PERF_HARNESS_VERSION + 1,
      results: [measured],
    });
    expect(() => parseBaseline(stale)).toThrow(
      new RegExp(
        `harness version ${PERF_HARNESS_VERSION + 1}.*version ${PERF_HARNESS_VERSION}`,
      ),
    );
  });

  // Version 2: schema 6 changed every scene's bytes (re-blessed) and three metrics were
  // added. A version-1 baseline must read as "no usable baseline", never as a diff that
  // would blame this harness change's count moves on the pull request under review.
  it('refuses every version-1 baseline', () => {
    const v1 = serializeBaseline({
      sha: 'abc123',
      harnessVersion: 1,
      results: [measured],
    });
    expect(() => parseBaseline(v1)).toThrow(/harness version 1/);
  });

  it('accepts a current record and rejects a missing baseline identity', () => {
    const record: BaselineRecord = {
      sha: 'abc123',
      harnessVersion: PERF_HARNESS_VERSION,
      results: [measured],
    };
    expect(parseBaseline(serializeBaseline(record))).toEqual(record);
    const missingIdentity = JSON.stringify({
      harnessVersion: PERF_HARNESS_VERSION,
      results: [],
    });
    expect(() => parseBaseline(missingIdentity)).toThrow(
      'missing string "sha"',
    );
  });

  it('computes the baseline path as baselines/<sha>.json', () => {
    expect(baselinePath('abc123')).toBe('baselines/abc123.json');
  });

  it('prefers the exact merge base', () => {
    const found = findNearestBaseline(
      ['a', 'b', 'c'],
      (s) => s === 'a' || s === 'c',
    );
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
