import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoRoot, runAtCommit } from '../../src/cli/compare';

/**
 * `runAtCommit`'s real success-path test is opt-in, gated by
 * `CRYSTAL_LIVE_PERF_COMPARE=1` — the repo's established convention for a
 * test that reaches outside its own process (see
 * `testing/e2e/harness/design-agent/liveRunConfiguration.ts`'s
 * `CRYSTAL_LIVE_AI`, `testing/e2e/__tests__/cli/liveMacosOrchestration.test.ts`'s
 * `CRYSTAL_LIVE_MACOS_E2E`), applied here for the first time inside
 * `@repo/perf`.
 *
 * Unlike the failure-path test above (a throwaway fixture repo it creates
 * and destroys itself), this one runs `git worktree add` against the ACTUAL
 * repository this file lives in, then `pnpm install --frozen-lockfile`
 * inside that worktree — under a 120s timeout, with cleanup that is only a
 * best-effort `finally` (a SIGKILL mid-run leaves a registered worktree
 * behind). It also assumes HEAD already contains `testing/perf/cli/main.ts`
 * and a warm pnpm content store. None of that is true of every checkout this
 * suite runs in, and `turbo run test` at the repo root includes this
 * package — so left ungated, every `pnpm test` anywhere in the monorepo
 * would mutate the caller's real git worktree list on disk, which is the one
 * thing a machine-independent harness cannot let depend on the machine.
 *
 * `describe.skipIf` (not excluding the file from `vitest.config.ts`'s
 * `include` glob) is the chosen gate specifically so the skip is VISIBLE:
 * vitest's default reporter lists a skipped test by its full title, so the
 * env var needed to opt in is right there in `pnpm --filter @repo/perf test`
 * output. Moving the file out of the default `test` script (a `.live.test.ts`
 * suffix excluded from `include`) was the other option on the table and was
 * rejected for exactly that reason: an excluded file is invisible to the
 * default run rather than visibly skipped, so a developer who never opts in
 * would never learn this coverage exists at all.
 */
const liveCompareEnabled = process.env.CRYSTAL_LIVE_PERF_COMPARE === '1';

/** Every `crystal-perf-compare-*` directory currently sitting under the OS
 *  temp dir — a snapshot taken before/after a `runAtCommit` call proves it
 *  neither leaves one behind nor removes an unrelated one it didn't create. */
function compareTempDirs(): string[] {
  return readdirSync(tmpdir()).filter((name) => name.startsWith('crystal-perf-compare-'));
}

/** Number of worktrees `git` has registered against `root` — a snapshot
 *  before/after proves `runAtCommit`'s `finally` really removed the one it
 *  created, on whichever path (success or throw) got there. */
function worktreeCount(root: string): number {
  const out = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8' });
  return out.split(/\n\n+/).filter((block) => block.trim().length > 0).length;
}

describe('runAtCommit — missing CLI at ref (fast, repo-independent failure path)', () => {
  it('throws naming the ref, and the worktree + temp directory are both gone afterward', async () => {
    // A throwaway git repo, deliberately WITHOUT testing/perf/cli/main.ts —
    // this is what any commit before Task 15 (or any unrelated repository)
    // looks like to `runAtCommit`. Using a fixture repo rather than a real
    // historical commit of THIS repository keeps the test fast (no install,
    // no scenario run — the missing-file check fires before either) and
    // immune to this branch's own history ever being rebased or squashed.
    const fixtureRepo = mkdtempSync(join(tmpdir(), 'crystal-perf-fixture-repo-'));
    try {
      execFileSync('git', ['init', '--quiet'], { cwd: fixtureRepo });
      execFileSync('git', ['config', 'user.email', 'perf-test@example.com'], { cwd: fixtureRepo });
      execFileSync('git', ['config', 'user.name', 'Perf Test'], { cwd: fixtureRepo });
      writeFileSync(join(fixtureRepo, 'README.md'), 'fixture repo with no testing/perf/cli/main.ts\n');
      execFileSync('git', ['add', '-A'], { cwd: fixtureRepo });
      execFileSync('git', ['commit', '--quiet', '-m', 'initial'], { cwd: fixtureRepo });
      const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: fixtureRepo, encoding: 'utf8' }).trim();

      const tempDirsBefore = compareTempDirs();
      const worktreesBefore = worktreeCount(fixtureRepo);

      await expect(runAtCommit(sha, fixtureRepo, {}, () => {})).rejects.toThrow(
        /has no testing\/perf\/cli\/main\.ts/,
      );

      expect(compareTempDirs()).toEqual(tempDirsBefore);
      expect(worktreeCount(fixtureRepo)).toBe(worktreesBefore);
    } finally {
      rmSync(fixtureRepo, { recursive: true, force: true });
    }
  });
  // No `it(...)` timeout above: this path fails before any install or
  // scenario runs (measured max 306ms across three full-suite runs), well
  // inside `vitest.config.ts`'s package-wide `testTimeout`.
});

describe.skipIf(!liveCompareEnabled)(
  'runAtCommit — real success path (one script, cheapest scene) [requires CRYSTAL_LIVE_PERF_COMPARE=1]',
  () => {
    it('runs the CLI at a real ref in an isolated worktree, and the worktree + temp directory are both gone afterward', async () => {
      // The one test in this file that pays real wall-clock for `--compare`'s
      // worktree + `pnpm install` + subprocess machinery — deliberately kept
      // to exactly ONE (script, scene) pair so it stays well under a minute.
      // `compareAgainstRef` itself is not called here specifically to avoid
      // ALSO paying for its in-process "after" run on top of this — this test
      // isolates `runAtCommit`'s own success-path cleanup.
      //
      // Its own `120_000` override (below) is deliberately kept ABOVE
      // `vitest.config.ts`'s package-wide `testTimeout` (30_000): a fresh
      // `git worktree add` plus `pnpm install --frozen-lockfile` is real
      // network/disk work no other test in this package does, categorically
      // heavier than an in-process editor boot — the package default was
      // never meant to size for it.
      const root = repoRoot();
      const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();

      const tempDirsBefore = compareTempDirs();
      const worktreesBefore = worktreeCount(root);
      const progress: string[] = [];

      const output = await runAtCommit(
        headSha,
        root,
        { scriptIds: ['hover'], sceneIds: ['mixed-1506'] },
        (msg) => progress.push(msg),
      );

      expect(output.target).toBe('node-headless');
      expect(Array.isArray(output.results)).toBe(true);
      expect(output.results.length).toBeGreaterThan(0);
      expect(output.results.every((r) => r.scene === 'mixed-1506' && r.script === 'hover')).toBe(true);
      expect(progress.some((m) => m.includes('pnpm install'))).toBe(true);

      expect(compareTempDirs()).toEqual(tempDirsBefore);
      expect(worktreeCount(root)).toBe(worktreesBefore);
    }, 120_000);
  },
);
