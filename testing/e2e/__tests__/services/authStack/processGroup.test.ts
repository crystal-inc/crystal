import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);
const FIXTURE = fileURLToPath(
  new URL('./_processGroupFixture.ts', import.meta.url),
);

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function orphanedGroup(armed: boolean): Promise<number> {
  const { stdout } = await run(process.execPath, [
    '--import',
    'tsx',
    FIXTURE,
    ...(armed ? ['--armed'] : []),
  ]);
  return Number(stdout.trim());
}

test('a detached server group outlives a launcher that exits without stopping it', async () => {
  const pid = await orphanedGroup(false);
  try {
    assert.equal(groupAlive(pid), true);
  } finally {
    process.kill(-pid, 'SIGKILL');
  }
});

test('the exit guard takes the detached group down with the launcher', async () => {
  const pid = await orphanedGroup(true);
  // The signal is sent synchronously on exit, but the kernel may reap a moment later.
  const deadline = Date.now() + 2_000;
  while (groupAlive(pid) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const alive = groupAlive(pid);
  if (alive) process.kill(-pid, 'SIGKILL');
  assert.equal(alive, false);
});
