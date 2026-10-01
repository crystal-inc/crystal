import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runAll } from '../../src/cli/runAll';

const CWD = resolve(import.meta.dirname, '../..');

/**
 * Spawns the REAL CLI as a subprocess — the only way to prove `cli/main.ts` itself (argv ->
 * exit code -> stdout/stderr shape) works, not just the pure pieces it's built from. Uses
 * `spawnSync`, not `execFileSync`: the latter discards stderr on a successful run and only
 * populates it on the thrown-error object for a nonzero exit, so a stderr assertion on a
 * successful run would silently fail for the wrong reason. `spawnSync` returns
 * `{ stdout, stderr, status }` uniformly either way.
 */
function runCli(args: string[]): {
  status: number;
  stdout: string;
  stderr: string;
} {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--import',
      './cli/rawSvgLoader.mjs',
      'cli/main.ts',
      ...args,
    ],
    {
      cwd: CWD,
      encoding: 'utf8',
    },
  );
  return {
    status: result.status ?? 1,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

describe('cli', () => {
  // All six spawn a real subprocess; the first two also run a full script against a real
  // scene, hence their 60_000 overrides.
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
    // Checks, rather than just argues, that the CLI and the in-process suite share one host.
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
