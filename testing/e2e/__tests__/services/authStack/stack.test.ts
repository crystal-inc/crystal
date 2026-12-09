import assert from 'node:assert/strict';
import { createServer, type AddressInfo } from 'node:net';
import test from 'node:test';

import {
  isPortFree,
  startAuthStack,
} from '../../../services/authStack/index.ts';

// No Docker needed: the port guard runs before any container is started, which is the point
// of it — a leftover server on the API port must never be mistaken for the one this run
// starts, since readiness is only "something answers 401 there".
test('startAuthStack refuses an occupied API port and names CRYSTAL_E2E_API_PORT', async () => {
  const occupant = createServer();
  await new Promise<void>((resolve) =>
    occupant.listen(0, '127.0.0.1', resolve),
  );
  const { port } = occupant.address() as AddressInfo;
  const previous = process.env.CRYSTAL_E2E_API_PORT;
  process.env.CRYSTAL_E2E_API_PORT = String(port);
  try {
    assert.equal(await isPortFree(port), false);
    await assert.rejects(startAuthStack(), (error: Error) => {
      assert.match(error.message, new RegExp(`\\b${port}\\b`));
      assert.match(error.message, /CRYSTAL_E2E_API_PORT/);
      return true;
    });
  } finally {
    if (previous === undefined) {
      delete process.env.CRYSTAL_E2E_API_PORT;
    } else {
      process.env.CRYSTAL_E2E_API_PORT = previous;
    }
    await new Promise<void>((resolve) => occupant.close(() => resolve()));
  }
  assert.equal(await isPortFree(port), true);
});
