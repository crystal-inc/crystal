/**
 * Pure argv parser for `cli/main.ts` — no filesystem, no process exit, no
 * console output, so every branch is a cheap in-process unit test. `main.ts`
 * is the only caller that turns a `CliArgsError` into a stderr message and a
 * nonzero exit code.
 */
export interface CliArgs {
  /** `--script` values, in the order given. Empty means "not specified" —
   *  the caller (`runAll`) defaults to every committed script. */
  scripts: string[];
  /** `--scene` values, in the order given. Empty means "not specified" —
   *  each selected script runs against its OWN declared `.scene` instead.
   *  Non-empty is the deliberately opt-in expensive path: every selected
   *  script runs against every given scene. */
  scenes: string[];
  /** `--json <path>` — write results there instead of stdout. */
  jsonPath: string | null;
  /** `--repeat <n>` — run each (script, scene) pair `n` times and report
   *  wall-clock timing alongside the counters. `undefined` (the flag was
   *  never given) means counters only, no timing field at all — see the
   *  package README's "Why counters, not timings". */
  repeat: number | undefined;
  /** `--compare <ref>` — a git ref to diff the current tree against. */
  compareRef: string | null;
  help: boolean;
}

export class CliArgsError extends Error {}

export const USAGE = `Usage: pnpm perf [options]

Runs the perf harness's committed scenario scripts against the real,
headless editor and prints one JSON object of work-count results.

Options:
  --script <id>    Run only this script. Repeatable. Default: every
                   committed script (testing/perf/scripts/*.json).
  --scene <id>     Run the selected script(s) against this scene instead of
                   each script's own declared scene. Repeatable — with
                   multiple values, every selected script runs against
                   every given scene. This is the deliberately OPT-IN
                   expensive path: mixed-15006 costs 25-55s PER SCRIPT in
                   this headless harness.
  --repeat <n>     Run each (script, scene) pair n times and report
                   wall-clock timing (totalMs/meanMs) alongside the
                   counters. Timing is a human signal only — never gated,
                   never diffed by --compare. Omitted: counters only.
  --compare <ref>  Run the CURRENT tree and a real, isolated
                   \`git worktree\` checkout of <ref>, then print a
                   before/after diff of the counters (never the timing).
                   Meaningful only on one constant machine — see the
                   package README's "Why counters, not timings".
  --json <path>    Write JSON to this file instead of stdout.
  -h, --help       Show this help.

Examples:
  pnpm perf
  pnpm perf --script marquee --scene mixed-1506
  pnpm perf --repeat 5 --json out.json
  pnpm perf --compare main
`;

function takeValue(argv: string[], flag: string, i: number): { value: string; next: number } {
  const value = argv[i + 1];
  if (value === undefined) throw new CliArgsError(`${flag} requires a value`);
  return { value, next: i + 2 };
}

function parseRepeat(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new CliArgsError(`--repeat must be a positive integer, got "${raw}"`);
  }
  return n;
}

export function parseArgs(argv: string[]): CliArgs {
  const scripts: string[] = [];
  const scenes: string[] = [];
  let jsonPath: string | null = null;
  let repeat: number | undefined;
  let compareRef: string | null = null;
  let help = false;

  let i = 0;
  while (i < argv.length) {
    const arg = argv[i]!;
    switch (arg) {
      case '--help':
      case '-h':
        help = true;
        i += 1;
        break;
      case '--script': {
        const { value, next } = takeValue(argv, arg, i);
        scripts.push(value);
        i = next;
        break;
      }
      case '--scene': {
        const { value, next } = takeValue(argv, arg, i);
        scenes.push(value);
        i = next;
        break;
      }
      case '--json': {
        const { value, next } = takeValue(argv, arg, i);
        jsonPath = value;
        i = next;
        break;
      }
      case '--repeat': {
        const { value, next } = takeValue(argv, arg, i);
        repeat = parseRepeat(value);
        i = next;
        break;
      }
      case '--compare': {
        const { value, next } = takeValue(argv, arg, i);
        compareRef = value;
        i = next;
        break;
      }
      default:
        throw new CliArgsError(`unknown flag "${arg}"`);
    }
  }

  return { scripts, scenes, jsonPath, repeat, compareRef, help };
}
