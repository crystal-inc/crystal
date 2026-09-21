/**
 * Pure argv parser for `cli/rediffOpenPrs.ts` — no filesystem, no process
 * exit, no console output, so every branch is a cheap in-process unit test.
 */
import { runParseArgs } from './args';

export interface RediffCliArgs {
  sha: string | null;
  help: boolean;
}

export const USAGE = `Usage: pnpm --filter @repo/perf exec tsx cli/rediffOpenPrs.ts --sha <sha>

Re-renders every open pull request's sticky perf comment against the
baseline just recorded for <sha> (read from baselines/<sha>.json, the file
cli/recordBaseline.ts writes), without running the benchmark again.

Requires GH_TOKEN (or another gh-recognized credential) and
GITHUB_REPOSITORY=<owner>/<repo> in the environment.

Options:
  --sha <sha>   The commit whose baseline this run re-diffs against. Required.
  -h, --help    Show this help.
`;

/** Keys double as flag names (`--${key}`) — `usageDrift.test.ts` checks
 *  every one of them appears in `USAGE`. */
export const OPTIONS = {
  sha: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

export function parseRediffArgs(argv: string[]): RediffCliArgs {
  const { values } = runParseArgs({ args: argv, strict: true, options: OPTIONS });
  return { sha: values.sha ?? null, help: values.help ?? false };
}
