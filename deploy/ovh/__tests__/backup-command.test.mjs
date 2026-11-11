import test from 'node:test';
import assert from 'node:assert/strict';
import { command } from '../backups/command.mjs';
test(
  'disk watchdog terminates a running writer rather than waiting until export finishes',
  { timeout: 10000 },
  async () => {
    let checks = 0;
    await assert.rejects(
      command(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        guard: () => {
          if (++checks > 1) throw Error('test disk reserve exceeded');
        },
        timeout: 3000,
      }),
      /test disk reserve exceeded/,
    );
    assert.ok(checks > 1);
  },
);
