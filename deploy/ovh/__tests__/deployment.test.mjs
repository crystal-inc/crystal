import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const checker = new URL('../check-config.mjs', import.meta.url).pathname;
const compose = {
  POSTGRES_PASSWORD: 'pg-fixture',
  REDIS_PASSWORD: 'redis-fixture',
  GARAGE_RPC_SECRET: 'a'.repeat(64),
  GARAGE_ADMIN_TOKEN: 'b'.repeat(64),
  S3_APP_ACCESS_KEY_ID: 'GK' + 'c'.repeat(24),
  S3_APP_SECRET_ACCESS_KEY: 'd'.repeat(64),
};
const api = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://crystal:pg-fixture@127.0.0.1/crystal',
  REDIS_URL: 'redis://:redis-fixture@127.0.0.1',
  DESIGN_ARTIFACT_ACCESS_KEY_ID: compose.S3_APP_ACCESS_KEY_ID,
  DESIGN_ARTIFACT_SECRET_ACCESS_KEY: compose.S3_APP_SECRET_ACCESS_KEY,
  DESIGN_ARTIFACT_REGION: 'us-east-1',
  DESIGN_ARTIFACT_BUCKET: 'crystal-data',
  AUTH_REGISTRATION_ALLOWED_EMAILS: 'one@crystal.test,two@crystal.test',
  TEAMS_CATALOG_V2: 'true',
  INVITATION_DELIVERY_KEY: 'e'.repeat(64),
  AUTH_OIDC_STATE_SIGNING_KEY: 'f'.repeat(64),
  SMTP_URL: 'smtps://fixture@smtp.crystal.test:465',
  EMAIL_FROM: 'sender@crystal.test',
  API_PUBLIC_ORIGIN: 'https://api.crystal.test',
  HOSTED_DOCUMENT_PROVISIONING_TENANT_ID: 'crystal-hosted',
  AUTH_NATIVE_ORIGINS: 'tauri://localhost',
  AUTH_NATIVE_REDIRECT_URI: 'crystal-auth://callback',
  INVITATION_NATIVE_REDIRECT_URI: 'crystal-auth://invitations',
};
function check(changes = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'crystal-env-'));
  const values = { ...api, ...changes };
  try {
    for (const [name, obj] of [
      ['compose', compose],
      ['api', values],
    ])
      writeFileSync(
        join(dir, name),
        Object.entries(obj)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${k}=${v}`)
          .join('\n'),
      );
    return spawnSync(
      process.execPath,
      [checker, join(dir, 'compose'), join(dir, 'api')],
      { encoding: 'utf8' },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
test('valid enabled native-only configuration passes', () =>
  assert.equal(check().status, 0));
test('explicit false migration stage permits omitted invitation delivery key', () =>
  assert.equal(
    check({ TEAMS_CATALOG_V2: 'false', INVITATION_DELIVERY_KEY: undefined })
      .status,
    0,
  ));
for (const key of [
  'TEAMS_CATALOG_V2',
  'INVITATION_DELIVERY_KEY',
  'SMTP_URL',
  'EMAIL_FROM',
  'AUTH_OIDC_STATE_SIGNING_KEY',
  'API_PUBLIC_ORIGIN',
  'HOSTED_DOCUMENT_PROVISIONING_TENANT_ID',
  'INVITATION_NATIVE_REDIRECT_URI',
])
  test(`missing ${key} fails before activation`, () =>
    assert.equal(check({ [key]: undefined }).status, 1));
for (const changes of [
  { TEAMS_CATALOG_V2: 'yes' },
  { INVITATION_DELIVERY_KEY: 'short' },
  { INVITATION_DELIVERY_KEY: api.AUTH_OIDC_STATE_SIGNING_KEY },
  { SMTP_URL: 'https://smtp.crystal.test' },
  { EMAIL_FROM: 'invalid' },
  { AUTH_REGISTRATION_ALLOWED_EMAILS: 'bad-address' },
  { AUTH_REGISTRATION_ALLOWED_EMAILS: '@localhost' },
  { AUTH_REGISTRATION_ALLOWED_EMAILS: '@@crystal.test' },
  { API_PUBLIC_ORIGIN: 'https://api.crystal.test/path' },
  { API_PUBLIC_ORIGIN: 'https://user:pass@api.crystal.test' },
  { API_PUBLIC_ORIGIN: 'http://api.crystal.test' },
  { INVITATION_NATIVE_REDIRECT_URI: 'https://api.crystal.test/invitations' },
  { INVITATION_NATIVE_REDIRECT_URI: 'other-app://invitations' },
  { INVITATION_NATIVE_REDIRECT_URI: 'crystal-auth://invitations/' },
  { AUTH_NATIVE_REDIRECT_URI: 'crystal-auth://other' },
  { AUTH_OIDC_PROVIDERS_JSON: '[]' },
  { LOCAL_DOCUMENT_PROVISIONING_TENANT_ID: 'local' },
  { AUTH_OIDC_INSECURE_LOOPBACK_COOKIES: 'true' },
])
  test(`invalid native-only config ${Object.keys(changes).join()}`, () => {
    const result = check(changes);
    assert.equal(result.status, 1);
    for (const v of [
      api.INVITATION_DELIVERY_KEY,
      api.AUTH_OIDC_STATE_SIGNING_KEY,
    ])
      assert.ok(!result.stderr.includes(v));
  });
test('landing API credentials are independent of optional product invites', () => {
  const landingKey = 'A'.repeat(43);
  const tokenKey = 'B'.repeat(42) + 'A';
  assert.equal(check({ LANDING_API_KEY: landingKey }).status, 0);
  assert.equal(check({ LANDING_API_KEY: landingKey, PRODUCT_INVITES_TOKEN_KEY: tokenKey }).status, 0);
  for (const invalid of [
    { LANDING_API_KEY: 'short' },
    { PRODUCT_INVITES_TOKEN_KEY: tokenKey },
    { LANDING_API_KEY: landingKey, PRODUCT_INVITES_TOKEN_KEY: 'short' },
    { LANDING_API_KEY: landingKey, PRODUCT_INVITES_TOKEN_KEY: landingKey },
  ]) {
    const result = check(invalid);
    assert.equal(result.status, 1);
    assert.ok(!result.stderr.includes(landingKey));
    assert.ok(!result.stderr.includes(tokenKey));
  }
});
const providers = {
  AUTH_GOOGLE_CLIENT_ID: 'google-client',
  AUTH_GOOGLE_CLIENT_SECRET: 'google-secret-fixture',
  AUTH_GOOGLE_REDIRECT_URI: 'https://api.crystal.test/auth/oidc/google/callback',
  AUTH_GITHUB_CLIENT_ID: 'github-client',
  AUTH_GITHUB_CLIENT_SECRET: 'github-secret-fixture',
  AUTH_GITHUB_REDIRECT_URI: 'https://api.crystal.test/auth/oidc/github/callback',
  AUTH_APPLE_CLIENT_ID: 'test.crystal.signin',
  AUTH_APPLE_TEAM_ID: 'TEAM123456',
  AUTH_APPLE_KEY_ID: 'KEY1234567',
  AUTH_APPLE_PRIVATE_KEY: 'apple-key-fixture',
  AUTH_APPLE_REDIRECT_URI: 'https://api.crystal.test/auth/oidc/apple/callback',
};
test('hosted OVH accepts fully configured Google, GitHub and Apple sign-in', () => {
  assert.equal(check(providers).status, 0);
});
for (const changes of [
  { ...providers, AUTH_GOOGLE_CLIENT_SECRET: undefined },
  { ...providers, AUTH_GITHUB_CLIENT_SECRET: undefined },
  { ...providers, AUTH_APPLE_PRIVATE_KEY: undefined },
  { ...providers, AUTH_APPLE_TEAM_ID: undefined },
  {
    ...providers,
    AUTH_GOOGLE_REDIRECT_URI: 'https://other.crystal.test/auth/oidc/google/callback',
  },
  {
    ...providers,
    AUTH_APPLE_REDIRECT_URI: 'https://api.crystal.test/auth/oidc/github/callback',
  },
])
  test(`incomplete provider ${Object.entries(changes).find(([key, value]) => value !== providers[key])?.[0]}`, () => {
    const result = check(changes);
    assert.equal(result.status, 1);
    for (const secret of [
      providers.AUTH_GOOGLE_CLIENT_SECRET,
      providers.AUTH_GITHUB_CLIENT_SECRET,
      providers.AUTH_APPLE_PRIVATE_KEY,
    ])
      assert.ok(!result.stderr.includes(secret));
  });
test('a registration allowlist entry may name a whole domain', () => {
  assert.equal(
    check({ AUTH_REGISTRATION_ALLOWED_EMAILS: '@crystal.test,one@other.test' })
      .status,
    0,
  );
});
test('runtime validator requires exact booleans, readiness and configured rollout', () => {
  const script = new URL('../deployment-health.mjs', import.meta.url).pathname;
  for (const [body, mode, status] of [
    [{ writeReady: true, teamsCatalogV2: true }, 'true', 0],
    [{ writeReady: true, teamsCatalogV2: false }, 'false', 0],
    [{ writeReady: false, teamsCatalogV2: true }, 'true', 1],
    [{ writeReady: true, teamsCatalogV2: false }, 'true', 1],
    [{ writeReady: 'true', teamsCatalogV2: true }, 'true', 1],
    [
      { writeReady: true, teamsCatalogV2: true, failedComponent: 'private' },
      'true',
      1,
    ],
    [{ ok: true }, 'true', 1],
  ]) {
    const result = spawnSync(process.execPath, [script, mode], {
      input: JSON.stringify(body),
      encoding: 'utf8',
    });
    assert.equal(result.status, status, JSON.stringify(body));
  }
});
