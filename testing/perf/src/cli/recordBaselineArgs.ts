/**
 * Pure argv parser for `cli/recordBaseline.ts` — no filesystem, no process
 * exit, no console output, so every branch is a cheap in-process unit test.
 */
import { runParseArgs } from './args';
import { renderUsage, type CliOptionSpec } from './renderUsage';

/** `sha: null` means "not given" — a pure parser reports absence; the caller decides whether
 *  that's an error (it is here, once `help` is ruled out). */
export interface RecordBaselineArgs {
  sha: string | null;
  help: boolean;
}

/** Keys double as flag names (`--${key}`) and feed `renderUsage` below —
 *  one declaration per option, parsed AND documented from it. */
export const OPTIONS = {
  sha: {
    type: 'string',
    valueHint: '<sha>',
    description: "The commit this run's results belong to. Required.",
  },
  help: { type: 'boolean', short: 'h', description: 'Show this help.' },
} as const satisfies Record<string, CliOptionSpec>;

export const USAGE = renderUsage({
  command:
    'pnpm --filter @repo/perf exec tsx cli/recordBaseline.ts --sha <sha>',
  description:
    'Runs every committed script against its own declared scene and writes the\n' +
    'result as baselines/<sha>.json, printing the written path on stdout.',
  options: OPTIONS,
});

export function parseRecordBaselineArgs(argv: string[]): RecordBaselineArgs {
  const { values } = runParseArgs({
    args: argv,
    strict: true,
    options: OPTIONS,
  });
  return { sha: values.sha ?? null, help: values.help ?? false };
}
