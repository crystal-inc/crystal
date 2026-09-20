/**
 * The local command: `pnpm perf`.
 *
 * The whole argument for counting work rather than timing it (see the
 * package README's "Why counters, not timings") only pays off if a
 * regression a CI gate reports is reproducible on a developer's own
 * machine — one command, the same number. This file is that command: a
 * thin argv-parsing/console-I/O wrapper over `src/cli/*`, which holds the
 * actual logic (`runAll`, `diffResults`, `compareAgainstRef`) so it stays
 * unit-testable without spawning a process per case.
 *
 * ## Why the product modules are imported dynamically, not at the top
 *
 * `@repo/product` assumes a jsdom-shaped `window`/`document` exist at IMPORT
 * time — its theme store applies a class to `document.documentElement` as a
 * side effect of the module simply being loaded, not from inside a called
 * function. Every test in this package gets that for free from
 * `vitest.config.ts`'s `environment: 'jsdom'`, which is installed before the
 * test module graph is even required. A bare `tsx` process has no such
 * thing. `src/env/installGlobalJsdom.ts` installs the SAME environment
 * vitest installs (by calling vitest's own `builtinEnvironments.jsdom.setup`
 * — see that module's doc comment for why reusing it, rather than a second
 * hand-rolled jsdom bootstrap, is what keeps the CLI and the test suite from
 * being two hosts that could quietly disagree about a number).
 *
 * That install has to run BEFORE anything reaching product code is
 * imported — including transitively, through `src/cli/runAll` ->
 * `src/metrics/collect` -> `src/boot/bootEditor` ->
 * `@repo/product/editor-engine`. Static ESM imports are hoisted and
 * evaluated before this file's own body runs, so those modules are
 * imported dynamically, AFTER `installGlobalJsdom()` resolves. `args.ts`
 * has no such dependency (pure argv parsing) and stays a normal top-level
 * import, so `--help` and a bad flag are answered without paying the
 * jsdom-install cost at all.
 *
 * `console.log` is used for exactly ONE thing here — the final JSON (or
 * `--help`'s usage text) — so a caller piping stdout into `jq`/`JSON.parse`
 * never has to filter progress noise out of it. Every other message
 * (progress, the `--json` write confirmation, errors) goes to `console.error`.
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
