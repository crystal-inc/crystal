import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const CWD = resolve(import.meta.dirname, '../..');

/** Spawns the REAL CLI as a subprocess — the only way to prove `cli/main.ts`
 *  itself (argv → process exit code → stdout/stderr shape) works, as opposed
 *  to the pure/in-process pieces it's built from (`args.test.ts`,
 *  `runAll.test.ts`, `diffResults.test.ts`). Kept to a handful of cases,
 *  every one pinned to the cheapest scene, because each spawn pays real
 *  `tsx`/Node startup cost on top of the scenario itself.
 */
function runCli(args: string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync('pnpm', ['exec', 'tsx', 'cli/main.ts', ...args], {
      cwd: CWD,
      encoding: 'utf8',
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    const e = err as { status: number | null; stdout: string; stderr: string };
    return { status: e.status ?? 1, stdout: e.stdout, stderr: e.stderr };
  }
}

describe('cli', () => {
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

  it('--json <path> writes the JSON to a file and leaves stdout for a human status line only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perf-cli-json-'));
    try {
      const outPath = join(dir, 'out.json');
      const { status, stdout } = runCli(['--script', 'hover', '--scene', 'mixed-1506', '--json', outPath]);
      expect(status).toBe(0);
      expect(() => JSON.parse(stdout)).toThrow(); // stdout is NOT the JSON payload
      const written = JSON.parse(readFileSync(outPath, 'utf8'));
      expect(written.target).toBe('node-headless');
      expect(Array.isArray(written.results)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('--repeat adds a timing section alongside the counters', () => {
    const { status, stdout } = runCli(['--script', 'hover', '--scene', 'mixed-1506', '--repeat', '2']);
    expect(status).toBe(0);
    const parsed = JSON.parse(stdout);
    expect(Array.isArray(parsed.timing)).toBe(true);
    expect(parsed.timing).toHaveLength(1);
    expect(parsed.timing[0]).toMatchObject({ script: 'hover', scene: 'mixed-1506', iterations: 2 });
    expect(parsed.timing[0].totalMs).toBeGreaterThan(0);
  }, 60_000);

  it('exits nonzero with a legible error and no stdout JSON for an unknown script', () => {
    const { status, stdout, stderr } = runCli(['--script', 'not-a-real-script']);
    expect(status).not.toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toMatch(/no script "not-a-real-script\.json"/);
  }, 30_000);

  it('exits 0 and prints usage for --help, without running anything', () => {
    const { status, stdout } = runCli(['--help']);
    expect(status).toBe(0);
    expect(stdout).toMatch(/Usage: pnpm perf/);
  }, 15_000);
});
