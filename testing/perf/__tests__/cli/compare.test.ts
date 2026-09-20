import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoRoot, runAtCommit } from '../../src/cli/compare';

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
  }, 30_000);
});

describe('runAtCommit — real success path (one script, cheapest scene)', () => {
  it('runs the CLI at a real ref in an isolated worktree, and the worktree + temp directory are both gone afterward', async () => {
    // The one test in this file that pays real wall-clock for `--compare`'s
    // worktree + `pnpm install` + subprocess machinery — deliberately kept
    // to exactly ONE (script, scene) pair so it stays well under a minute.
    // `compareAgainstRef` itself is not called here specifically to avoid
    // ALSO paying for its in-process "after" run on top of this — this test
    // isolates `runAtCommit`'s own success-path cleanup.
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
});
