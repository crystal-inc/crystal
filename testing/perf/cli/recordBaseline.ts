/**
 * Records ONE commit's complete baseline: runs every committed script against its own
 * declared scene, writes `baselines/<sha>.json`, and prints the path on stdout — nothing else
 * goes to stdout, so a caller can pipe it straight into `git add "$(…)"`.
 *
 * `--sha` is required rather than shelling out to `git rev-parse HEAD`: committing/pushing to
 * the orphan baseline branch is a separate workflow step, and requiring the caller (a human,
 * or CI, which already knows `github.sha`) to pass `--sha` keeps this a pure function of its
 * arguments. Product/renderer modules are imported dynamically for the same reason as
 * `cli/main.ts`: `@repo/product` needs `installGlobalJsdom()` to have run first.
 */
import { CliArgsError } from '../src/cli/args';
import {
  parseRecordBaselineArgs,
  USAGE,
  type RecordBaselineArgs,
} from '../src/cli/recordBaselineArgs';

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

  const [{ PERF_HARNESS_VERSION }, { runAll }, { writeBaselineFile }] =
    await Promise.all([
      import('../src/index'),
      import('../src/cli/runAll'),
      import('../src/ci/baselineStore'),
    ]);

  try {
    const { results } = await runAll({
      onProgress: (target, index, total) =>
        console.error(
          `[record-baseline] (${index}/${total}) ${target.script} @ ${target.scene}…`,
        ),
    });
    const path = writeBaselineFile({
      sha,
      harnessVersion: PERF_HARNESS_VERSION,
      results,
    });
    console.log(path);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

await main();
