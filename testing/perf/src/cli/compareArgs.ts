/**
 * Pure argv parser for `cli/compare.ts` — no filesystem, no process exit, no
 * console output, so every branch is a cheap in-process unit test.
 */
import { CliArgsError, runParseArgs } from './args';
import { renderUsage, type CliOptionSpec } from './renderUsage';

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

/** Keys double as flag names (`--${key}`) and feed `renderUsage` below —
 *  one declaration per option, parsed AND documented from it. */
export const OPTIONS = {
  head: {
    type: 'string',
    valueHint: '<path>',
    description:
      "Path to the harness's --json output ({ target, harnessVersion, results, timing? }). Required.",
  },
  out: {
    type: 'string',
    valueHint: '<path>',
    description: 'Where to write the rendered markdown. Required.',
  },
  'baselines-dir': {
    type: 'string',
    valueHint: '<path>',
    description:
      'Directory the orphan perf-baselines branch was checked out into (holds baselines/<sha>.json, ' +
      'per baselineStore.ts\'s baselinePath). Omit for "no baseline found".',
  },
  candidates: {
    type: 'string',
    valueHint: '<sha,sha,…>',
    description:
      'Comma-separated ancestor SHAs, nearest first. Required, and non-empty, whenever ' +
      '--baselines-dir is given; ignored alone.',
  },
  'baseline-error': {
    type: 'string',
    valueHint: '<msg>',
    description:
      'The workflow\'s OWN baseline-fetch step failed (not merely "branch absent") — rendered as a ' +
      'loud banner instead of the ordinary no-baseline text.',
  },
  help: { type: 'boolean', short: 'h', description: 'Show this help.' },
} as const satisfies Record<string, CliOptionSpec>;

export const USAGE = renderUsage({
  command:
    'pnpm --filter @repo/perf exec tsx cli/compare.ts --head <path> --out <path> [options]',
  description:
    'Diffs a HEAD perf run against the nearest recorded baseline and writes the\n' +
    'rendered pull-request comment as markdown. Exits 0 once arguments are valid —\n' +
    'a missing, distant, or malformed baseline is reported in the output, never a\n' +
    'process failure.',
  options: OPTIONS,
});

export function parseCompareArgs(argv: string[]): CompareCliArgs {
  const { values } = runParseArgs({
    args: argv,
    strict: true,
    options: OPTIONS,
  });

  const candidates = (values.candidates ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  // A directory with nothing to look up in it resolves to "no baseline found",
  // which is the signal for a repository that has never recorded one. A caller
  // error must not be able to wear it.
  if (values['baselines-dir'] !== undefined && candidates.length === 0) {
    throw new CliArgsError(
      '--baselines-dir requires a non-empty --candidates <sha,sha,…>',
    );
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
