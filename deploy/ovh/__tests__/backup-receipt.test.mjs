import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const script = new URL('../backups/receipt.mjs', import.meta.url).pathname;
test('deploy accepts only its fresh predeploy receipt, never daily, stale, future or malformed', () => {
  const requested = Math.floor(Date.now() / 1000);
  const valid = {
    kind: 'predeploy',
    at: new Date().toISOString(),
    snapshotId: 'a'.repeat(64),
  };
  for (const [receipt, expected] of [
    [valid, 0],
    [{ ...valid, kind: 'daily' }, 1],
    [{ ...valid, skipped: true }, 1],
    [{ ...valid, at: '2000-01-01T00:00:00Z' }, 1],
    [{ ...valid, at: '2099-01-01T00:00:00Z' }, 1],
    [{ ...valid, snapshotId: '--all' }, 1],
    [null, 1],
  ]) {
    const result = spawnSync(
      process.execPath,
      [script, 'predeploy', String(requested)],
      { input: JSON.stringify(receipt), encoding: 'utf8' },
    );
    assert.equal(result.status, expected, result.stderr);
    if (expected === 0) assert.equal(result.stdout.trim(), valid.snapshotId);
  }
});
