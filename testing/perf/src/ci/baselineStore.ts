/**
 * The baseline record format this package's CI comparator reads and writes,
 * plus the pure nearest-ancestor lookup a compare step uses to pick WHICH
 * baseline to diff against.
 *
 * ## Why an orphan branch, not `actions/cache`
 *
 * `actions/cache` entries evict after 7 days unused and then by LRU — a
 * baseline recorded on `main` has to stay addressable by commit SHA
 * indefinitely, because a later task's free re-diff (comparing a pull
 * request against whichever ancestor of `main` actually has a baseline)
 * depends on history that cache eviction would quietly delete. Writing each
 * commit's results as `baselines/<sha>.json` on a dedicated orphan branch
 * also gets a trend for free — the branch's own commit history IS the
 * baseline history — for nothing beyond `git add`/`git commit`/`git push`,
 * which stays OUTSIDE this module (and outside `cli/recordBaseline.ts`) by
 * design — see that file's doc comment.
 *
 * This module owns the FORMAT and the LOOKUP. Committing/pushing the
 * resulting file to the orphan branch is a later task's workflow, not this
 * one's.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { canonicalJsonStringify } from '@repo/shared';
import type { PerfResult } from '../metrics/result';

/** One commit's complete recorded run — every `PerfResult` `runAll` produced,
 *  addressed by the commit it was measured at. */
export interface BaselineRecord {
  sha: string;
  /** `PERF_HARNESS_VERSION` at record time — lets a future reader tell a
   *  baseline recorded under an older wire/schema version apart from a
   *  same-version one instead of silently diffing across a format change. */
  harnessVersion: number;
  results: PerfResult[];
}

const BASELINES_DIR = 'baselines';

/** Where a commit's baseline lives, relative to the orphan branch's own
 *  checkout root: `baselines/<sha>.json`. A pure string function — it knows
 *  nothing about the filesystem or which directory the orphan branch is
 *  checked out into; callers that need to READ or WRITE the file join this
 *  against their own checkout path. */
export function baselinePath(sha: string): string {
  return `${BASELINES_DIR}/${sha}.json`;
}

/**
 * Stable, key-sorted JSON — routed through `@repo/shared`'s ONE canonical
 * JSON writer (`canonicalJsonStringify`) rather than a second one, per this
 * repo's "Consolidate after every extraction" rule. Stability is the whole
 * point: re-recording an IDENTICAL result set must produce a byte-identical
 * file, so a no-op re-run never dirties the orphan branch and a real change
 * is the only thing that ever shows up in its diff.
 */
export function serializeBaseline(record: BaselineRecord): string {
  return `${canonicalJsonStringify(record)}\n`;
}

/**
 * The inverse of `serializeBaseline`. Validates only the record's own three
 * fields (mirroring `gates/scaling.ts`'s `loadScalingGates` — fail loudly at
 * load time with a message naming what was wrong, rather than handing a
 * malformed value to a caller that assumes the shape). Individual
 * `PerfResult` entries are NOT re-validated here — they were written by this
 * package's own `serializeBaseline`, and `PERF_METRICS`/`METRIC_UNITS`
 * already own what shape one is.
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

/**
 * Writes `record` to its `baselinePath`, creating the containing directory
 * if it does not exist yet, and returns the path written. The one piece of
 * filesystem I/O this module owns, so `cli/recordBaseline.ts` stays a thin
 * argv/console wrapper — the same split this package already uses between
 * `cli/main.ts` and `src/cli/*`.
 */
export function writeBaselineFile(record: BaselineRecord): string {
  const path = baselinePath(record.sha);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, serializeBaseline(record), 'utf8');
  return path;
}

/**
 * The nearest SHA in `candidates` (an ancestor chain, nearest-first — e.g. a
 * pull request's merge-base walked back toward the root) that `exists`
 * reports a baseline for, paired with how many steps away it was. `null`
 * when none of them do.
 *
 * `distance` is not incidental: a pull request compared against its own
 * merge-base commit (`distance: 0`) is being judged against the code it
 * actually branched from, but a merge-base with no recorded baseline falls
 * back to whatever ancestor DOES have one — and every commit between that
 * ancestor and the merge-base could have changed counters the comparison
 * will then blame on the pull request instead. Reporting `distance` is what
 * lets the comment say so, rather than presenting someone else's drift as
 * this pull request's regression.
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
