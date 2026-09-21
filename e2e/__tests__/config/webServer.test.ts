import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_WEB_E2E_PORT,
  resolveWebE2EServer,
} from '../../config/webServer.ts';

test('web E2E server defaults to the documented local port', () => {
  assert.deepEqual(resolveWebE2EServer({}), {
    port: DEFAULT_WEB_E2E_PORT,
    // localhost, not 127.0.0.1: the server's origin policy (origin-policy.ts, exactOrigins)
    // admits `http:` only for hostname `localhost`, so 127.0.0.1 would be rejected as the
    // login request's origin.
    baseUrl: `http://localhost:${DEFAULT_WEB_E2E_PORT}`,
  });
});

test('web E2E server accepts one run-scoped port override', () => {
  assert.deepEqual(resolveWebE2EServer({ CRYSTAL_E2E_WEB_PORT: '4217' }), {
    port: 4217,
    baseUrl: 'http://localhost:4217',
  });
});

test('web E2E server rejects invalid port overrides before WDIO starts', () => {
  for (const value of ['', '0', '65536', '41.73', 'port']) {
    assert.throws(
      () => resolveWebE2EServer({ CRYSTAL_E2E_WEB_PORT: value }),
      /CRYSTAL_E2E_WEB_PORT must be an integer between 1 and 65535/,
    );
  }
});
