import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runAll } from '../../src/cli/runAll';

const CWD = resolve(import.meta.dirname, '../..');

/** Spawns the REAL CLI as a subprocess — the only way to prove `cli/main.ts`
 *  itself (argv → process exit code → stdout/stderr shape) works, as opposed
 *  to the pure/in-process pieces it's built from (`args.test.ts`,
 *  `runAll.test.ts`, `diffResults.test.ts`). Kept to a handful of cases,
 *  every one pinned to the cheapest scene, because each spawn pays real
 *  `tsx`/Node startup cost on top of the scenario itself.
 *
 * `spawnSync` (not `execFileSync`) deliberately: `execFileSync` returns ONLY
 * stdout on a successful (exit 0) run — its stderr is discarded rather than
 * captured, and is only ever populated on the thrown-error object taken for
 * a NONZERO exit. A `try { execFileSync(...) } catch` helper therefore looks
 * like it captures stderr but silently returns `''` for it on every success
 * path, which is exactly the shape that would make a stderr assertion on a
 * successful run always fail for the wrong reason. `spawnSync` returns
 * `{ stdout, stderr, status }` uniformly whether the process exits zero or
 * not, so there is one code path instead of a success path that quietly
 * drops a stream.
 */
function runCli(args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync('pnpm', ['exec', 'tsx', 'cli/main.ts', ...args], {
    cwd: CWD,
    encoding: 'utf8',
  });
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

describe('cli', () => {
  // EVERY test in this file spawns a REAL subprocess through `runCli` above —
  // `pnpm exec tsx cli/main.ts` pays its own pnpm/tsx/Node startup cost on top
  // of whatever it then does, which nothing else measured in this package
  // does. What separates the first two is not that they spawn but what they
  // spawn a scenario FOR: they each run a full script against a real scene and
  // then assert on its results, which measured across three full-suite runs at
  // a max of 10,160ms and 10,735ms — only ~2.8x headroom under
  // `vitest.config.ts`'s package-wide 30_000 `testTimeout`, so they keep
  // 60_000. The other four spawn just as really but do far less once running
  // (a smaller run, an argument-parse failure, `--help`) and measured at a max
  // of 4,862ms — ≥6x headroom — so their overrides were removed.
  it('prints parseable results for one script on stdout', () => {
    const { status, stdout } = runCli(['--script', 'marquee', '--scene', 'mixed-1506']);
    expect(status).toBe(0);
    const parsed = JSON.parse(stdout);
    expect(parsed.target).toBe('node-headless');
    expect(typeof parsed.harnessVersion).toBe('number');
    expect(Array.isArray(parsed.results)).toBe(true);
    expect(parsed.results.length).toBeGreaterThan(0);
    expect(parsed.results.every((r: { scene: string }) => r.scene === 'mixed-1506')).toBe(true);
    expect(parsed.timing).toBeUndefined();
  }, 60_000);

  it('reproduces the same numbers the in-process suite (runAll) produces for the identical (script, scene) pair', async () => {
    // The acceptance claim this closes: "the same command reproduces the
    // suite's numbers" is not just an argument that the CLI and the test
    // suite share one module graph (`runAll` -> `runScenario` -> `bootEditor`
    // either way) — it is a CHECKED property. Without this, the CLI-vs-suite
    // host-equality argument in `cli/main.ts`'s doc comment was sound but
    // unverified.
    const { status, stdout } = runCli(['--script', 'hover', '--scene', 'mixed-1506']);
    expect(status).toBe(0);
    const fromCli = JSON.parse(stdout);

    const inProcess = await runAll({ scriptIds: ['hover'], sceneIds: ['mixed-1506'] });

    expect(fromCli.results).toEqual(inProcess.results);
  }, 60_000);

  it('--json <path> writes the JSON to a file, leaves stdout empty, and confirms on stderr', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perf-cli-json-'));
    try {
      const outPath = join(dir, 'out.json');
      const { status, stdout, stderr } = runCli(['--script', 'hover', '--scene', 'mixed-1506', '--json', outPath]);
      expect(status).toBe(0);
      expect(stdout).toBe(''); // the JSON payload went to the file, not stdout
      expect(stderr).toMatch(new RegExp(`wrote results to ${outPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
      const written = JSON.parse(readFileSync(outPath, 'utf8'));
      expect(written.target).toBe('node-headless');
      expect(Array.isArray(written.results)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('--repeat adds a timing section alongside the counters', () => {
    const { status, stdout } = runCli(['--script', 'hover', '--scene', 'mixed-1506', '--repeat', '2']);
    expect(status).toBe(0);
    const parsed = JSON.parse(stdout);
    expect(Array.isArray(parsed.timing)).toBe(true);
    expect(parsed.timing).toHaveLength(1);
    expect(parsed.timing[0]).toMatchObject({ script: 'hover', scene: 'mixed-1506', iterations: 2 });
    expect(parsed.timing[0].totalMs).toBeGreaterThan(0);
  });

  it('exits nonzero with a legible error and no stdout JSON for an unknown script', () => {
    const { status, stdout, stderr } = runCli(['--script', 'not-a-real-script']);
    expect(status).not.toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toMatch(/no script "not-a-real-script\.json"/);
  });

  it('exits 0 and prints usage for --help, without running anything', () => {
    const { status, stdout } = runCli(['--help']);
    expect(status).toBe(0);
    expect(stdout).toMatch(/Usage: pnpm perf/);
  });
});
