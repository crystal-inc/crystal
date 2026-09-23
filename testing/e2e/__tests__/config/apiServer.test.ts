import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_E2E_API_PORT,
  resolveE2EApiServer,
} from '../../config/apiServer.ts';

test('API E2E server defaults to the documented local port', () => {
  assert.deepEqual(resolveE2EApiServer({}), {
    port: DEFAULT_E2E_API_PORT,
    origin: `http://localhost:${DEFAULT_E2E_API_PORT}`,
  });
});

test('API E2E server accepts one run-scoped port override', () => {
  assert.deepEqual(resolveE2EApiServer({ CRYSTAL_E2E_API_PORT: '3055' }), {
    port: 3055,
    origin: 'http://localhost:3055',
  });
});

test('API E2E server rejects invalid port overrides before the stack starts', () => {
  for (const value of ['', '0', '70000', '41.73', 'abc']) {
    assert.throws(
      () => resolveE2EApiServer({ CRYSTAL_E2E_API_PORT: value }),
      /CRYSTAL_E2E_API_PORT must be an integer between 1 and 65535/,
    );
  }
});
