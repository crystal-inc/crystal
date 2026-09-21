/**
 * The local command: `pnpm perf`. Thin argv-parsing/console-I/O wrapper over `src/cli/*`,
 * which holds the actual logic so it stays unit-testable without spawning a process per case.
 *
 * `@repo/product` assumes a jsdom-shaped `window`/`document` exists at IMPORT time (a module
 * load side effect, not inside a called function), so anything reaching it —
 * `src/cli/runAll` -> `collect` -> `bootEditor` -> `@repo/product/editor-engine` — is imported
 * DYNAMICALLY, after `installGlobalJsdom()` resolves; static ESM imports are hoisted before
 * this file's body runs. `args.ts` has no such dependency and stays a top-level import, so
 * `--help` and a bad flag are answered without paying the jsdom-install cost.
 *
 * `console.log` is used for exactly ONE thing — the final JSON (or `--help`'s usage) — so
 * piping stdout into `jq` never needs to filter progress noise; everything else goes to
 * `console.error`.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs, CliArgsError, USAGE } from '../src/cli/args';

function emit(output: unknown, jsonPath: string | null): void {
  const json = JSON.stringify(output, null, 2);
  if (jsonPath) {
    writeFileSync(jsonPath, `${json}\n`, 'utf8');
    console.error(`[perf] wrote results to ${jsonPath}`);
  } else {
    console.log(json);
  }
}

async function main(): Promise<void> {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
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

  const { installGlobalJsdom } = await import('../src/env/installGlobalJsdom');
  await installGlobalJsdom();

  const [{ PERF_HARNESS_VERSION }, { compareAgainstRef }, { buildOutput }, { runAll }] = await Promise.all([
    import('../src/index'),
    import('../src/cli/compare'),
    import('../src/cli/output'),
    import('../src/cli/runAll'),
  ]);

  const log = (msg: string): void => console.error(msg);

  try {
    if (args.compareRef !== null) {
      const outcome = await compareAgainstRef(
        args.compareRef,
        { scriptIds: args.scripts, sceneIds: args.scenes, repeat: args.repeat },
        log,
      );
      emit(
        {
          target: outcome.after.target,
          harnessVersion: PERF_HARNESS_VERSION,
          compare: { ref: outcome.ref, baseCommit: outcome.baseCommit, headCommit: outcome.headCommit },
          before: outcome.before,
          after: outcome.after,
          diff: outcome.diff,
          note: outcome.note,
        },
        args.jsonPath,
      );
      return;
    }

    const run = await runAll({
      scriptIds: args.scripts,
      sceneIds: args.scenes,
      repeat: args.repeat,
      onProgress: (target, index, total) => log(`[perf] (${index}/${total}) ${target.script} @ ${target.scene}…`),
    });

    emit(buildOutput(PERF_HARNESS_VERSION, run), args.jsonPath);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

await main();
