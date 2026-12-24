import assert from 'node:assert/strict';
import test from 'node:test';
import { devStack, serverEnv } from '../dev-stack';

for (const mode of ['native', 'web'] as const) {
  test(`${mode}:dev serves the server catalog its clients read`, () => {
    const env = serverEnv(devStack(1), mode);
    assert.equal(env.TEAMS_CATALOG_V2, 'true');
    // Teams needs a document tenant and an invitation key to compose.
    assert.equal(env.LOCAL_DOCUMENT_PROVISIONING_TENANT_ID, 'tenant-local-1');
    assert.match(env.INVITATION_DELIVERY_KEY ?? '', /^[0-9a-f]{64}$/);
    assert.equal(env.BIND_ADDRESS, '127.0.0.1');
    assert.match(
      env.LOCAL_BENCH_WORKSPACES_DIR ?? '',
      /node_modules\/\.cache\/crystal-bench-workspaces\/current$/,
    );
    // Inherit the server's document policy instead of imposing a smaller dev cap.
    assert.equal(env.DOCUMENT_MAX_MIB, undefined);
    assert.equal(
      env.API_PUBLIC_ORIGIN,
      mode === 'native' ? devStack(1).nativeOrigin : devStack(1).webOrigin,
    );
    assert.deepEqual(
      Object.keys(env).filter(
        (key) =>
          key === 'CORS_ORIGINS' ||
          [
            'AUTH_APP_CONFIRM_URL',
            'AUTH_APP_RESET_URL',
            'AUTH_ACCOUNT_ACTION_URL',
          ].includes(key),
      ),
      [],
    );
  });
}

test('each stack scopes its agent worker to its own turns', () => {
  const scopes = [0, 1, 2].flatMap((slot) =>
    (['native', 'web'] as const).map(
      (mode) => serverEnv(devStack(slot), mode).AGENT_WORKER_SCOPE,
    ),
  );
  assert.deepEqual(scopes, [
    'dev-3011',
    'dev-3011',
    'dev-3111',
    'dev-3111',
    'dev-3211',
    'dev-3211',
  ]);
});

test('each stack receives its own provider callbacks, on its own API port', () => {
  for (const mode of ['native', 'web'] as const) {
    const env = serverEnv(devStack(1), mode);
    assert.equal(
      env.AUTH_GOOGLE_REDIRECT_URI,
      'http://localhost:3111/auth/oidc/google/callback',
    );
    assert.equal(
      env.AUTH_GITHUB_REDIRECT_URI,
      'http://localhost:3111/auth/oidc/github/callback',
    );
    // Apple refuses localhost callbacks, so a stack never claims one for it.
    assert.equal(env.AUTH_APPLE_REDIRECT_URI, undefined);
  }
});
