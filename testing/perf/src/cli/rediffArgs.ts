/**
 * Pure argv parser for `cli/rediffOpenPrs.ts` — no filesystem, no process
 * exit, no console output, so every branch is a cheap in-process unit test.
 */
import { runParseArgs } from './args';
import { renderUsage, type CliOptionSpec } from './renderUsage';

export interface RediffCliArgs {
  sha: string | null;
  help: boolean;
}

/** Keys double as flag names (`--${key}`) and feed `renderUsage` below —
 *  one declaration per option, parsed AND documented from it. */
export const OPTIONS = {
  sha: {
    type: 'string',
    valueHint: '<sha>',
    description:
      'The commit whose baseline this run re-diffs against. Required.',
  },
  help: { type: 'boolean', short: 'h', description: 'Show this help.' },
} as const satisfies Record<string, CliOptionSpec>;

export const USAGE = renderUsage({
  command: 'pnpm --filter @repo/perf exec tsx cli/rediffOpenPrs.ts --sha <sha>',
  description:
    "Re-renders every open pull request's sticky perf comment against the\n" +
    'baseline just recorded for <sha> (read from baselines/<sha>.json, the file\n' +
    'cli/recordBaseline.ts writes), without running the benchmark again.\n\n' +
    'Requires GH_TOKEN (or another gh-recognized credential) and\n' +
    'GITHUB_REPOSITORY=<owner>/<repo> in the environment.',
  options: OPTIONS,
});

export function parseRediffArgs(argv: string[]): RediffCliArgs {
  const { values } = runParseArgs({
    args: argv,
    strict: true,
    options: OPTIONS,
  });
  return { sha: values.sha ?? null, help: values.help ?? false };
}
