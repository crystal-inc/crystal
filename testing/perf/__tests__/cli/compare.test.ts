import { describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoRoot, runAtCommit } from '../../src/cli/compare';

/**
 * Gated by `CRYSTAL_LIVE_PERF_COMPARE=1` (this repo's convention for a test reaching outside
 * its own process). Ungated, this would run `git worktree add` + `pnpm install
 * --frozen-lockfile` against the ACTUAL repo on every `pnpm test` anywhere in the monorepo —
 * mutating the caller's real git worktree list, the one thing a machine-independent harness
 * cannot depend on. `describe.skipIf` (not a file-exclusion suffix) keeps the skip VISIBLE in
 * the default reporter output rather than invisible to a developer who never opts in.
 */
const liveCompareEnabled = process.env.CRYSTAL_LIVE_PERF_COMPARE === '1';

/** `crystal-perf-compare-*` dirs under the OS temp dir — a before/after snapshot proves
 *  `runAtCommit` neither leaves one behind nor removes an unrelated one. */
function compareTempDirs(): string[] {
  return readdirSync(tmpdir()).filter((name) =>
    name.startsWith('crystal-perf-compare-'),
  );
}

/** Registered `git` worktrees against `root` — a before/after snapshot proves `runAtCommit`'s
 *  `finally` really removed the one it created, on either path (success or throw). */
function worktreeCount(root: string): number {
  const out = execFileSync('git', ['worktree', 'list', '--porcelain'], {
    cwd: root,
    encoding: 'utf8',
  });
  return out.split(/\n\n+/).filter((block) => block.trim().length > 0).length;
}

describe('runAtCommit — missing CLI at ref (fast, repo-independent failure path)', () => {
  it('throws naming the ref, and the worktree + temp directory are both gone afterward', async () => {
    // A throwaway repo without testing/perf/cli/main.ts, rather than a real historical commit
    // of this repository — keeps the test fast (fails before install/scenario) and immune to
    // this branch's own history being rebased or squashed.
    const fixtureRepo = mkdtempSync(
      join(tmpdir(), 'crystal-perf-fixture-repo-'),
    );
    // This disposable repository has its own Git configuration.
    vi.stubEnv('GIT_CONFIG_COUNT', '0');
    try {
      execFileSync('git', ['init', '--quiet'], { cwd: fixtureRepo });
      execFileSync('git', ['config', 'user.email', 'perf-test@example.com'], {
        cwd: fixtureRepo,
      });
      execFileSync('git', ['config', 'user.name', 'Perf Test'], {
        cwd: fixtureRepo,
      });
      writeFileSync(
        join(fixtureRepo, 'README.md'),
        'fixture repo with no testing/perf/cli/main.ts\n',
      );
      execFileSync('git', ['add', '-A'], { cwd: fixtureRepo });
      execFileSync('git', ['commit', '--quiet', '-m', 'initial'], {
        cwd: fixtureRepo,
      });
      const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: fixtureRepo,
        encoding: 'utf8',
      }).trim();

      const tempDirsBefore = compareTempDirs();
      const worktreesBefore = worktreeCount(fixtureRepo);

      await expect(runAtCommit(sha, fixtureRepo, {}, () => {})).rejects.toThrow(
        /has no testing\/perf\/cli\/main\.ts/,
      );

      expect(compareTempDirs()).toEqual(tempDirsBefore);
      expect(worktreeCount(fixtureRepo)).toBe(worktreesBefore);
    } finally {
      vi.unstubAllEnvs();
      rmSync(fixtureRepo, { recursive: true, force: true });
    }
  });
  // No `it(...)` timeout above: this path fails before any install or scenario runs.
});

describe.skipIf(!liveCompareEnabled)(
  'runAtCommit — real success path (one script, cheapest scene) [requires CRYSTAL_LIVE_PERF_COMPARE=1]',
  () => {
    it('runs the CLI at a real ref in an isolated worktree, and the worktree + temp directory are both gone afterward', async () => {
      // Deliberately kept to exactly ONE (script, scene) pair to stay well under a minute.
      // `compareAgainstRef` is not called here to avoid ALSO paying for its in-process "after"
      // run — this test isolates `runAtCommit`'s own success-path cleanup. Its `120_000`
      // override is deliberately above the package-wide default: real network/disk work no
      // other test here does.
      const root = repoRoot();
      const headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: root,
        encoding: 'utf8',
      }).trim();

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
      expect(
        output.results.every(
          (r) => r.scene === 'mixed-1506' && r.script === 'hover',
        ),
      ).toBe(true);
      expect(progress.some((m) => m.includes('pnpm install'))).toBe(true);

      expect(compareTempDirs()).toEqual(tempDirsBefore);
      expect(worktreeCount(root)).toBe(worktreesBefore);
    }, 120_000);
  },
);
