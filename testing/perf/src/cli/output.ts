import type { PerfResult, DragReleaseTiming } from '../metrics/result';
import type { TimingResult } from './runAll';

/** The one `target` string this CLI ever emits — the harness only runs
 *  node-headless today; a future target adds a value here, not a second field. */
const CLI_TARGET = 'node-headless' as const;

/** The CLI's output contract: `{ target, harnessVersion, results }`. `timing` is additive
 *  and OMITTED unless `--repeat` was given, as is `releaseTiming`. */
export interface PerfCliOutput {
  target: typeof CLI_TARGET;
  harnessVersion: number;
  results: PerfResult[];
  timing?: TimingResult[];
  releaseTiming?: DragReleaseTiming[];
}

export function buildOutput(
  harnessVersion: number,
  run: {
    results: PerfResult[];
    timing?: TimingResult[];
    releaseTiming?: DragReleaseTiming[];
  },
): PerfCliOutput {
  return {
    target: CLI_TARGET,
    harnessVersion,
    results: run.results,
    ...(run.timing ? { timing: run.timing } : {}),
    ...(run.releaseTiming ? { releaseTiming: run.releaseTiming } : {}),
  };
}
