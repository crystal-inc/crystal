/**
 * Pure argv parser for `cli/compare.ts` — no filesystem, no process exit, no
 * console output, so every branch is a cheap in-process unit test.
 */
import { CliArgsError, runParseArgs } from './args';

export interface CompareCliArgs {
  head: string | null;
  out: string | null;
  baselinesDir: string | null;
  /** Ancestor SHAs, nearest first — the workflow's own `git rev-list` walk,
   *  passed through rather than recomputed here. */
  candidates: string[];
  /** Set when the workflow's OWN baseline-fetch step failed (not merely
   *  "branch absent") — surfaced as a loud banner, never silently folded
   *  into the ordinary no-baseline comment. */
  baselineError: string | null;
  help: boolean;
}

export const USAGE = `Usage: pnpm --filter @repo/perf exec tsx cli/compare.ts --head <path> --out <path> [options]

Diffs a HEAD perf run against the nearest recorded baseline and writes the
rendered pull-request comment as markdown. Exits 0 once arguments are valid —
a missing, distant, or malformed baseline is reported in the output, never a
process failure.

Options:
  --head <path>             Path to the harness's --json output
                             ({ target, harnessVersion, results, timing? }).
                             Required.
  --out <path>               Where to write the rendered markdown. Required.
  --baselines-dir <path>     Directory the orphan perf-baselines branch was
                              checked out into (holds baselines/<sha>.json,
                              per baselineStore.ts's baselinePath). Omit for
                              "no baseline found".
  --candidates <sha,sha,…>  Comma-separated ancestor SHAs, nearest first.
                             Required, and non-empty, whenever
                             --baselines-dir is given; ignored alone.
  --baseline-error <msg>     The workflow's OWN baseline-fetch step failed
                              (not merely "branch absent") — rendered as a
                              loud banner instead of the ordinary
                              no-baseline text.
  -h, --help                 Show this help.
`;

/** Keys double as flag names (`--${key}`) — `usageDrift.test.ts` checks
 *  every one of them appears in `USAGE`. */
export const OPTIONS = {
  head: { type: 'string' },
  out: { type: 'string' },
  'baselines-dir': { type: 'string' },
  candidates: { type: 'string' },
  'baseline-error': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

export function parseCompareArgs(argv: string[]): CompareCliArgs {
  const { values } = runParseArgs({ args: argv, strict: true, options: OPTIONS });

  const candidates = (values.candidates ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  // A directory with nothing to look up in it resolves to "no baseline found",
  // which is the signal for a repository that has never recorded one. A caller
  // error must not be able to wear it.
  if (values['baselines-dir'] !== undefined && candidates.length === 0) {
    throw new CliArgsError('--baselines-dir requires a non-empty --candidates <sha,sha,…>');
  }

  return {
    head: values.head ?? null,
    out: values.out ?? null,
    baselinesDir: values['baselines-dir'] ?? null,
    candidates,
    baselineError: values['baseline-error'] ?? null,
    help: values.help ?? false,
  };
}
