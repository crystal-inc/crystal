/**
 * Pure argv parser for `cli/main.ts` — no filesystem, no process exit, no
 * console output, so every branch is a cheap in-process unit test. `main.ts`
 * is the only caller that turns a `CliArgsError` into a stderr message and a
 * nonzero exit code.
 */
import { parseArgs as parseNodeArgs, type ParseArgsConfig } from 'node:util';
import { renderUsage, type CliOptionSpec } from './renderUsage';

export interface CliArgs {
  /** `--script` values, in the order given. Empty means "not specified" —
   *  the caller (`runAll`) defaults to every committed script. */
  scripts: string[];
  /** Empty means "not specified" — each script runs against its OWN declared `.scene`.
   *  Non-empty is the deliberately opt-in expensive path: crossed with every script. */
  scenes: string[];
  /** `--json <path>` — write results there instead of stdout. */
  jsonPath: string | null;
  /** `undefined` (flag never given) means counters only, no timing field at all. */
  repeat: number | undefined;
  /** `--compare <ref>` — a git ref to diff the current tree against. */
  compareRef: string | null;
  help: boolean;
}

export class CliArgsError extends Error {}

function parseRepeat(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new CliArgsError(`--repeat must be a positive integer, got "${raw}"`);
  }
  return n;
}

/** `node:util`'s `parseArgs`, with every thrown error turned into a
 *  `CliArgsError` — the one shape every CLI in this package turns into a
 *  stderr message and a nonzero exit. Shared by every `src/cli/*Args.ts`. */
export function runParseArgs<T extends ParseArgsConfig>(
  config: T,
): ReturnType<typeof parseNodeArgs<T>> {
  try {
    return parseNodeArgs(config);
  } catch (err) {
    throw new CliArgsError(err instanceof Error ? err.message : String(err));
  }
}

/** Keys double as flag names (`--${key}`) and feed `renderUsage` below —
 *  one declaration per option, parsed AND documented from it. */
export const OPTIONS = {
  script: {
    type: 'string',
    multiple: true,
    valueHint: '<id>',
    description:
      'Run only this script. Default: every committed script (testing/perf/scripts/*.json).',
  },
  scene: {
    type: 'string',
    multiple: true,
    valueHint: '<id>',
    description:
      "Run the selected script(s) against this scene instead of each script's own declared scene. " +
      'With multiple values, every selected script runs against every given scene. This is the ' +
      'deliberately OPT-IN expensive path: mixed-15006 costs 25-55s PER SCRIPT in this headless harness.',
  },
  json: {
    type: 'string',
    valueHint: '<path>',
    description: 'Write JSON to this file instead of stdout.',
  },
  repeat: {
    type: 'string',
    valueHint: '<n>',
    description:
      'Run each (script, scene) pair n times and report wall-clock timing (totalMs/meanMs) alongside ' +
      'the counters. Timing is a human signal only — never gated, never diffed by --compare. ' +
      'Omitted: counters only.',
  },
  compare: {
    type: 'string',
    valueHint: '<ref>',
    description:
      'Run the CURRENT tree and a real, isolated `git worktree` checkout of <ref>, then print a ' +
      'before/after diff of the counters (never the timing). Meaningful only on one constant machine — ' +
      'see the package README\'s "Why counters, not timings".',
  },
  help: { type: 'boolean', short: 'h', description: 'Show this help.' },
} as const satisfies Record<string, CliOptionSpec>;

export const USAGE = renderUsage({
  command: 'pnpm perf [options]',
  description:
    "Runs the perf harness's committed scenario scripts against the real,\n" +
    'headless editor and prints one JSON object of work-count results.',
  options: OPTIONS,
  examples: [
    'pnpm perf',
    'pnpm perf --script marquee --scene mixed-1506',
    'pnpm perf --repeat 5 --json out.json',
    'pnpm perf --compare main',
  ],
});

export function parseArgs(argv: string[]): CliArgs {
  const { values } = runParseArgs({
    args: argv,
    strict: true,
    options: OPTIONS,
  });

  return {
    scripts: values.script ?? [],
    scenes: values.scene ?? [],
    jsonPath: values.json ?? null,
    repeat:
      values.repeat === undefined ? undefined : parseRepeat(values.repeat),
    compareRef: values.compare ?? null,
    help: values.help ?? false,
  };
}
