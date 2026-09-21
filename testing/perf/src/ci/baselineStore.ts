/**
 * The baseline record format this package's CI comparator reads/writes, plus the pure
 * nearest-ancestor lookup a compare step uses to pick which baseline to diff against.
 *
 * Stored as `baselines/<sha>.json` on a dedicated orphan branch rather than `actions/cache`:
 * cache entries evict after 7 days/LRU, but a baseline must stay addressable by SHA
 * indefinitely for a later re-diff against whichever ancestor actually has one. This module
 * owns the FORMAT and the LOOKUP only — committing/pushing to the orphan branch is a
 * separate workflow (see `cli/recordBaseline.ts`).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { canonicalJsonStringify } from '@repo/shared';
import type { PerfResult } from '../metrics/result';

/** One commit's complete recorded run — every `PerfResult` `runAll` produced,
 *  addressed by the commit it was measured at. */
export interface BaselineRecord {
  sha: string;
  /** `PERF_HARNESS_VERSION` at record time — lets a reader tell an older-schema baseline
   *  apart from a same-version one instead of silently diffing across a format change. */
  harnessVersion: number;
  results: PerfResult[];
}

const BASELINES_DIR = 'baselines';

/** Where a commit's baseline lives, relative to the orphan branch's checkout root. Pure
 *  string function — callers join this against their own checkout path to read/write. */
export function baselinePath(sha: string): string {
  return `${BASELINES_DIR}/${sha}.json`;
}

/** Stable, key-sorted JSON via `@repo/shared`'s canonical writer: re-recording an IDENTICAL
 *  result set must produce a byte-identical file, so a no-op re-run never dirties the branch. */
export function serializeBaseline(record: BaselineRecord): string {
  return `${canonicalJsonStringify(record)}\n`;
}

/**
 * The inverse of `serializeBaseline`. Validates only the record's own three fields, failing
 * loudly at load time; individual `PerfResult` entries are NOT re-validated — they were
 * written by this package's own `serializeBaseline`.
 */
export function parseBaseline(text: string): BaselineRecord {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`expected a baseline record object, got ${JSON.stringify(raw)}`);
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.sha !== 'string') {
    throw new Error('baseline record missing string "sha"');
  }
  if (typeof record.harnessVersion !== 'number') {
    throw new Error('baseline record missing number "harnessVersion"');
  }
  if (!Array.isArray(record.results)) {
    throw new Error('baseline record missing array "results"');
  }
  return {
    sha: record.sha,
    harnessVersion: record.harnessVersion,
    results: record.results as PerfResult[],
  };
}

/** Writes `record` to its `baselinePath`, creating the containing directory if needed, and
 *  returns the path written — the one piece of filesystem I/O this module owns. */
export function writeBaselineFile(record: BaselineRecord): string {
  const path = baselinePath(record.sha);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, serializeBaseline(record), 'utf8');
  return path;
}

/**
 * The nearest SHA in `candidates` (nearest-first ancestor chain) that `exists` reports a
 * baseline for, paired with how many steps away it was — `null` if none do. `distance`
 * matters: a fallback past the merge-base means intervening commits could have moved
 * counters the comparison would otherwise blame on this pull request.
 */
export function findNearestBaseline(
  candidates: readonly string[],
  exists: (sha: string) => boolean,
): { sha: string; distance: number } | null {
  for (let distance = 0; distance < candidates.length; distance += 1) {
    const sha = candidates[distance]!;
    if (exists(sha)) return { sha, distance };
  }
  return null;
}
