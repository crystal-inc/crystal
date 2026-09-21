/**
 * Pure argv parser for `cli/recordBaseline.ts` — no filesystem, no process
 * exit, no console output, so every branch is a cheap in-process unit test.
 */
import { runParseArgs } from './args';

/** `sha: null` means "not given" — a pure parser reports absence; the caller decides whether
 *  that's an error (it is here, once `help` is ruled out). */
export interface RecordBaselineArgs {
  sha: string | null;
  help: boolean;
}

export const USAGE = `Usage: pnpm --filter @repo/perf exec tsx cli/recordBaseline.ts --sha <sha>

Runs every committed script against its own declared scene and writes the
result as baselines/<sha>.json, printing the written path on stdout.

Options:
  --sha <sha>   The commit this run's results belong to. Required.
  -h, --help    Show this help.
`;

/** Keys double as flag names (`--${key}`) — `usageDrift.test.ts` checks
 *  every one of them appears in `USAGE`. */
export const OPTIONS = {
  sha: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

export function parseRecordBaselineArgs(argv: string[]): RecordBaselineArgs {
  const { values } = runParseArgs({ args: argv, strict: true, options: OPTIONS });
  return { sha: values.sha ?? null, help: values.help ?? false };
}
