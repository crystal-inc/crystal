import type { PerfResult } from '../metrics/result';
import type { TimingResult } from './runAll';

/** The one `target` string this CLI ever emits — the harness only runs
 *  node-headless today; a future target adds a value here, not a second field. */
export const CLI_TARGET = 'node-headless' as const;

/**
 * The CLI's plain-run output contract: `{ target, harnessVersion, results }`
 * — stated as a contract in the task brief because a later CI plan consumes
 * exactly those three fields. `timing` is additive and OMITTED unless
 * `--repeat` was given, so a consumer that destructures only the three
 * contract fields never has to special-case its presence.
 */
export interface PerfCliOutput {
  target: typeof CLI_TARGET;
  harnessVersion: number;
  results: PerfResult[];
  timing?: TimingResult[];
}

export function buildOutput(
  harnessVersion: number,
  run: { results: PerfResult[]; timing?: TimingResult[] },
): PerfCliOutput {
  return {
    target: CLI_TARGET,
    harnessVersion,
    results: run.results,
    ...(run.timing ? { timing: run.timing } : {}),
  };
}
