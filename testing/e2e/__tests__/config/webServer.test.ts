import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_WEB_E2E_PORT,
  isHistoryNavigation,
  resolveWebE2EServer,
} from '../../config/webServer.ts';

test('an app address is answered with the app, a missing file is not', () => {
  const html = 'text/html,application/xhtml+xml';
  assert.equal(
    isHistoryNavigation({
      method: 'GET',
      url: '/auth/confirm?token=a.b',
      accept: html,
    }),
    true,
  );
  assert.equal(
    isHistoryNavigation({ method: 'GET', url: '/profile', accept: html }),
    true,
  );
  assert.equal(
    isHistoryNavigation({ method: 'HEAD', url: '/profile', accept: html }),
    true,
  );
  assert.equal(
    isHistoryNavigation({
      method: 'GET',
      url: '/assets/missing.js',
      accept: html,
    }),
    false,
  );
  assert.equal(
    isHistoryNavigation({
      method: 'GET',
      url: '/profile',
      accept: 'application/json',
    }),
    false,
  );
  assert.equal(
    isHistoryNavigation({ method: 'POST', url: '/profile', accept: html }),
    false,
  );
});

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

test('selected Teams alone enables an immutable local provider mode and rejects invalid modes', async () => {
  const { resolveTeamsLocalOidc } = await import('../../config/targets/web.ts');
  assert.equal(resolveTeamsLocalOidc({}, false), false);
  assert.equal(
    resolveTeamsLocalOidc({ CRYSTAL_E2E_LOCAL_OIDC_COOP: 'ambient' }, false),
    false,
  );
  assert.equal(resolveTeamsLocalOidc({}, true), true);
  for (const coop of ['same-origin', 'same-origin-allow-popups'])
    assert.deepEqual(
      resolveTeamsLocalOidc({ CRYSTAL_E2E_LOCAL_OIDC_COOP: coop }, true),
      { coop },
    );
  for (const coop of ['', 'same-site', 'ambient'])
    assert.throws(
      () => resolveTeamsLocalOidc({ CRYSTAL_E2E_LOCAL_OIDC_COOP: coop }, true),
      /CRYSTAL_E2E_LOCAL_OIDC_COOP/,
    );
});
