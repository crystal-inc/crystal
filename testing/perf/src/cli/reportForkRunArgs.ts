/** Pure argv parser for `cli/reportForkRun.ts`. */
import { CliArgsError, runParseArgs } from './args';
import { renderUsage, type CliOptionSpec } from './renderUsage';

export interface ReportForkRunArgs {
  run: string | null;
  out: string | null;
  help: boolean;
}

export const OPTIONS = {
  run: {
    type: 'string',
    valueHint: '<id>',
    description: 'The finished perf run to report. Required.',
  },
  out: {
    type: 'string',
    valueHint: '<dir>',
    description:
      'Where to write counters.md and timing.md, each only when the run measured it. Required.',
  },
  help: { type: 'boolean', short: 'h', description: 'Show this help.' },
} as const satisfies Record<string, CliOptionSpec>;

export const USAGE = renderUsage({
  command:
    'pnpm --filter @repo/perf exec tsx cli/reportForkRun.ts --run <id> --out <dir>',
  description:
    "Renders the comments for a pull request from a fork out of its run's artifacts,\n" +
    'which are read as untrusted data. Posts nothing: prints `pull_request=<number>`\n' +
    'and `head_sha=<sha>`, or nothing when there is no comment to post.\n\n' +
    'Requires GH_TOKEN (or another gh-recognized credential),\n' +
    'GITHUB_REPOSITORY=<owner>/<repo>, and a checkout with the full history of\n' +
    'the base branch and origin/perf-baselines.',
  options: OPTIONS,
});

export function parseReportForkRunArgs(argv: string[]): ReportForkRunArgs {
  const { values } = runParseArgs({
    args: argv,
    strict: true,
    options: OPTIONS,
  });
  if (values.run !== undefined && !/^[0-9]+$/.test(values.run))
    throw new CliArgsError('--run must be a run id');
  return {
    run: values.run ?? null,
    out: values.out ?? null,
    help: values.help ?? false,
  };
}
