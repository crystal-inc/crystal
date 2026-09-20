import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PERF_HARNESS_VERSION } from '../version';
import { diffResults, type ComparisonRow } from './diffResults';
import { buildOutput, type PerfCliOutput } from './output';
import { runAll, type RunAllOptions } from './runAll';

const INSTALL_TIMEOUT_MS = 5 * 60_000;
const RUN_TIMEOUT_MS = 20 * 60_000;

export interface CompareOutcome {
  ref: string;
  baseCommit: string;
  headCommit: string;
  before: PerfCliOutput;
  after: PerfCliOutput;
  diff: ComparisonRow[];
  note: string;
}

/** Exported for `compare.test.ts` — the fast failure-path test resolves its
 *  own fixture repo's root independently, but the real-ref success-path
 *  test needs the SAME resolution `compareAgainstRef` uses. */
export function repoRoot(): string {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
}

function resolveCommit(ref: string, cwd: string): string {
  try {
    return execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    throw new Error(`--compare: "${ref}" does not resolve to a commit in this repository`);
  }
}

function buildPassthroughArgs(opts: RunAllOptions, jsonPath: string): string[] {
  const args: string[] = [];
  for (const s of opts.scriptIds ?? []) args.push('--script', s);
  for (const s of opts.sceneIds ?? []) args.push('--scene', s);
  if (opts.repeat !== undefined) args.push('--repeat', String(opts.repeat));
  args.push('--json', jsonPath);
  return args;
}

/**
 * Run the perf CLI as it existed at `commit`, inside an isolated
 * `git worktree` — never touching the caller's own checkout, branch, or
 * uncommitted changes. This is deliberately the LITERAL "run twice and
 * diff": no cached checkout, no incremental sync, no bespoke dependency
 * wiring beyond what `pnpm install` already gives for free through its
 * content-addressable store (a warm store turns this into local hardlinking
 * rather than a fresh download — seconds, not minutes, on a machine that has
 * already installed this workspace once, which a machine running `pnpm perf`
 * always has).
 *
 * Exported for `compare.test.ts`: it is the one function that can be
 * exercised directly against a git ref WITHOUT also paying for
 * `compareAgainstRef`'s in-process "after" run, which is what lets the
 * failure-path (missing CLI at `commit`) test stay fast and independent of
 * this repository's own history — it points `root` at a disposable fixture
 * repo instead.
 */
export async function runAtCommit(
  commit: string,
  root: string,
  opts: RunAllOptions,
  log: (msg: string) => void,
): Promise<PerfCliOutput> {
  const worktreeDir = mkdtempSync(join(tmpdir(), 'crystal-perf-compare-'));
  // `mkdtempSync` already creates the directory; `git worktree add` refuses
  // a non-empty target, so clear the placeholder and let it recreate one.
  rmSync(worktreeDir, { recursive: true, force: true });

  try {
    log(`[compare] creating a worktree at ${commit.slice(0, 12)}…`);
    execFileSync('git', ['worktree', 'add', '--detach', worktreeDir, commit], {
      cwd: root,
      stdio: 'pipe',
    });

    const cliPath = join(worktreeDir, 'testing/perf/cli/main.ts');
    if (!existsSync(cliPath)) {
      throw new Error(
        `--compare: ${commit.slice(0, 12)} has no testing/perf/cli/main.ts — this CLI must exist ` +
          `at both refs to compare them`,
      );
    }

    log(`[compare] pnpm install --frozen-lockfile at ${commit.slice(0, 12)} (this can take a while on a cold store)…`);
    execFileSync('pnpm', ['install', '--frozen-lockfile', '--filter', '@repo/perf...'], {
      cwd: worktreeDir,
      stdio: 'pipe',
      timeout: INSTALL_TIMEOUT_MS,
    });

    const resultPath = join(worktreeDir, 'compare-result.json');
    const args = buildPassthroughArgs(opts, resultPath);
    log(`[compare] running the perf harness at ${commit.slice(0, 12)}…`);
    execFileSync('pnpm', ['exec', 'tsx', 'cli/main.ts', ...args], {
      cwd: join(worktreeDir, 'testing/perf'),
      stdio: 'pipe',
      timeout: RUN_TIMEOUT_MS,
    });

    return JSON.parse(readFileSync(resultPath, 'utf8')) as PerfCliOutput;
  } finally {
    log(`[compare] removing the temporary worktree…`);
    try {
      execFileSync('git', ['worktree', 'remove', '--force', worktreeDir], { cwd: root, stdio: 'pipe' });
    } catch {
      // Best-effort fallback: the worktree was never registered (a failure
      // before `git worktree add` completed) or `remove` itself failed —
      // either way, delete the temp directory directly so nothing lingers
      // under the OS tmp dir.
      rmSync(worktreeDir, { recursive: true, force: true });
    }
  }
}

/**
 * The `--compare <ref>` entry point: run the CURRENT tree (in-process, so it
 * reflects uncommitted changes too — the whole point of a local A/B) and a
 * real checkout of `ref` (via `runAtCommit`, above), then diff their
 * counters. Timing (`--repeat`) is run on both sides if requested and
 * reported unmodified on each side — `diffResults` never touches it.
 */
export async function compareAgainstRef(
  ref: string,
  opts: RunAllOptions,
  log: (msg: string) => void = () => {},
): Promise<CompareOutcome> {
  const root = repoRoot();
  const headCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const baseCommit = resolveCommit(ref, root);

  log('[compare] running the CURRENT tree…');
  const afterRun = await runAll({ ...opts, onProgress: (t, i, n) => log(`[compare] (${i}/${n}) ${t.script} @ ${t.scene}…`) });
  const after = buildOutput(PERF_HARNESS_VERSION, afterRun);

  const before = await runAtCommit(baseCommit, root, opts, log);

  const note =
    (opts.sceneIds?.length ?? 0) > 0
      ? 'Every selected script ran against every --scene given, on both sides.'
      : 'No --scene given: each side ran every selected script against ITS OWN declared scene. ' +
        'If a script\'s default scene differs between the two refs, its rows appear as ' +
        'before-only/after-only rather than a diff — pass --scene explicitly to force a pairing.';

  return {
    ref,
    baseCommit,
    headCommit,
    before,
    after,
    diff: diffResults(before.results, after.results),
    note,
  };
}
