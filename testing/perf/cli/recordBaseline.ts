/**
 * Records ONE commit's complete baseline: runs every committed script
 * against its own declared scene (the same default `runAll()` uses with no
 * `scriptIds`/`sceneIds` given), writes the result as `baselines/<sha>.json`
 * (`src/ci/baselineStore.ts`'s `writeBaselineFile`), and prints the path on
 * stdout — nothing else goes to stdout, so a caller piping it straight into
 * a following `git add "$(…)"` never has to filter progress noise out.
 *
 * Deliberately thin, mirroring `cli/main.ts`'s split against `src/cli/*`:
 * this file is argv parsing and process I/O; `src/ci/baselineStore.ts` holds
 * the format and the filesystem write.
 *
 * ## Why `--sha` is a required flag, never `git rev-parse HEAD`
 *
 * This script keeps git OUT of it on purpose — committing and pushing the
 * written file to the orphan baseline branch is a later task's WORKFLOW
 * step, not this script's, and a script that shells out to git to learn its
 * own identity is a script that can only be tested by controlling the
 * repository state around it. Requiring the caller (a human, or the CI
 * workflow that already knows `github.sha`) to pass `--sha` explicitly keeps
 * this file a pure function of its arguments plus the real editor it boots,
 * exactly like `runScenario` is a pure function of `(scene, script)`.
 *
 * ## Why the product/renderer modules are imported dynamically
 *
 * Same reason as `cli/main.ts`: `@repo/product` assumes a jsdom-shaped
 * `window`/`document` exist at IMPORT time, which a bare `tsx` process does
 * not have until `installGlobalJsdom()` has run. Static top-level imports
 * are hoisted ahead of this file's own body, so everything that reaches
 * product code — including transitively through `runAll` — is imported with
 * a dynamic `import()` AFTER the jsdom install resolves.
 */
import { CliArgsError } from '../src/cli/args';

/** `sha: null` means "not given" — mirrors `args.ts`'s `compareRef: string |
 *  null` for the same reason: a pure parser reports absence, and the caller
 *  decides whether that's an error (it is here, once `help` is ruled out). */
interface RecordBaselineArgs {
  sha: string | null;
  help: boolean;
}

const USAGE = `Usage: pnpm --filter @repo/perf exec tsx cli/recordBaseline.ts --sha <sha>

Runs every committed script against its own declared scene and writes the
result as baselines/<sha>.json, printing the written path on stdout.

Options:
  --sha <sha>   The commit this run's results belong to. Required.
  -h, --help    Show this help.
`;

function parseRecordBaselineArgs(argv: string[]): RecordBaselineArgs {
  let sha: string | null = null;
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
      case '--sha': {
        const value = argv[i + 1];
        if (value === undefined) throw new CliArgsError('--sha requires a value');
        sha = value;
        i += 2;
        break;
      }
      default:
        throw new CliArgsError(`unknown flag "${arg}"`);
    }
  }

  return { sha, help };
}

async function main(): Promise<void> {
  let args: RecordBaselineArgs;
  try {
    args = parseRecordBaselineArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof CliArgsError ? err.message : String(err));
    console.error(`\n${USAGE}`);
    process.exitCode = 1;
    return;
  }

  if (args.help) {
    console.log(USAGE);
    return;
  }

  if (args.sha === null) {
    console.error('--sha <sha> is required');
    console.error(`\n${USAGE}`);
    process.exitCode = 1;
    return;
  }
  const sha = args.sha;

  const { installGlobalJsdom } = await import('../src/env/installGlobalJsdom');
  await installGlobalJsdom();

  const [{ PERF_HARNESS_VERSION }, { runAll }, { writeBaselineFile }] = await Promise.all([
    import('../src/index'),
    import('../src/cli/runAll'),
    import('../src/ci/baselineStore'),
  ]);

  try {
    const { results } = await runAll({
      onProgress: (target, index, total) =>
        console.error(`[record-baseline] (${index}/${total}) ${target.script} @ ${target.scene}…`),
    });
    const path = writeBaselineFile({ sha, harnessVersion: PERF_HARNESS_VERSION, results });
    console.log(path);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

await main();
