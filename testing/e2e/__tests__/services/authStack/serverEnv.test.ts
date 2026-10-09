import assert from 'node:assert/strict';
import test from 'node:test';

import { composeServerEnv } from '../../../services/authStack/serverEnv.ts';

// A small, synthetic stand-in for apps/server/.env.example — enough shape to exercise the
// parser (comments, blank lines, a single-quoted JSON value) and every override this module
// makes, without coupling the test to the real file's full contents.
const SYNTHETIC_ENV_EXAMPLE = `
# server environment example
NODE_ENV=development

FOO=bar
PORT=3001
BIND_ADDRESS=0.0.0.0
CORS_ORIGINS=http://localhost:5173
DATABASE_URL=postgresql://crystal:crystal@localhost:5442/crystal_agent
REDIS_URL=redis://localhost:6389
DESIGN_ARTIFACT_BUCKET=crystal-design-agent
DESIGN_ARTIFACT_S3_ENDPOINT=http://localhost:9100
DESIGN_ARTIFACT_ACCESS_KEY_ID=crystallocal
DESIGN_ARTIFACT_SECRET_ACCESS_KEY=crystallocal
SMTP_URL=smtp://localhost:1035
AUTH_OIDC_PROVIDERS_JSON='[{"provider":"local","issuer":"http://localhost:5556"}]'
AUTH_APP_CONFIRM_URL=http://localhost:5173/auth/confirm
AUTH_APP_RESET_URL=http://localhost:5173/auth/reset
AUTH_GOOGLE_CLIENT_ID=example-google-client-id
AUTH_GOOGLE_CLIENT_SECRET=example-google-client-secret
SOME_QUOTED_JSON='{"a":1}'
`;

const ENDPOINTS = {
  databaseUrl: 'postgresql://test:test@127.0.0.1:55432/test_db',
  redisUrl: 'redis://127.0.0.1:55379',
  s3: {
    endpoint: 'http://127.0.0.1:59000',
    accessKey: 'test-access-key',
    secretKey: 'test-secret-key',
    bucket: 'test-artifact-bucket',
  },
  smtpUrl: 'smtp://127.0.0.1:51025',
} as const;

const WEB_ORIGIN = 'http://localhost:4173';
const API_PORT = 3021;
const SECRETS = {
  AUTH_OIDC_STATE_SIGNING_KEY: 'random-per-run-signing-key',
} as const;

function compose() {
  return composeServerEnv({
    envExample: SYNTHETIC_ENV_EXAMPLE,
    endpoints: ENDPOINTS,
    apiPort: API_PORT,
    webOrigin: WEB_ORIGIN,
    secrets: SECRETS,
  });
}

test('composeServerEnv passes through .env.example keys the stack does not override', () => {
  const env = compose();
  assert.equal(env.FOO, 'bar');
});

test('composeServerEnv unwraps single-quoted .env.example values it does not override', () => {
  const env = compose();
  assert.equal(env.SOME_QUOTED_JSON, '{"a":1}');
});

test('composeServerEnv overrides the auth stack endpoints, port, and web origin', () => {
  const env = compose();
  assert.equal(env.DATABASE_URL, ENDPOINTS.databaseUrl);
  assert.equal(env.REDIS_URL, ENDPOINTS.redisUrl);
  assert.equal(env.DESIGN_ARTIFACT_S3_ENDPOINT, ENDPOINTS.s3.endpoint);
  assert.equal(env.DESIGN_ARTIFACT_ACCESS_KEY_ID, ENDPOINTS.s3.accessKey);
  assert.equal(env.DESIGN_ARTIFACT_SECRET_ACCESS_KEY, ENDPOINTS.s3.secretKey);
  assert.equal(env.DESIGN_ARTIFACT_BUCKET, ENDPOINTS.s3.bucket);
  assert.equal(env.SMTP_URL, ENDPOINTS.smtpUrl);
  assert.equal(env.PORT, String(API_PORT));
  assert.equal(env.CORS_ORIGINS, WEB_ORIGIN);
  // Absent, not '[]': the server reads an unset variable as zero providers but rejects an
  // explicit empty array at boot (its schema demands at least one entry when the var is set).
  assert.equal('AUTH_OIDC_PROVIDERS_JSON' in env, false);
  assert.equal(env.AUTH_APP_CONFIRM_URL, `${WEB_ORIGIN}/auth/confirm`);
  assert.equal(env.AUTH_APP_RESET_URL, `${WEB_ORIGIN}/auth/reset`);
  assert.equal(env.NODE_ENV, 'production');
  assert.equal(env.LOCAL_DOCUMENT_PROVISIONING_TENANT_ID, 'e2e-tenant');
});

test('composeServerEnv binds the server to loopback even when .env.example binds every interface', () => {
  // The synthetic .env.example says 0.0.0.0, like the real one (which serves deployments).
  // A test stack holding an account with a known password must not be reachable from the
  // local network for the length of a run.
  assert.match(SYNTHETIC_ENV_EXAMPLE, /^BIND_ADDRESS=0\.0\.0\.0$/m);
  assert.equal(compose().BIND_ADDRESS, '127.0.0.1');
});

test('composeServerEnv serves the deterministic agent model and keeps the agent offline', () => {
  const env = compose();
  assert.equal(env.AGENT_E2E_SCRIPTED_MODEL, 'true');
  assert.equal(env.AGENT_WORKER_ENABLED, 'true');
  assert.equal(env.CRYSTAL_AGENT_LOOK, 'false');
  assert.equal(env.CRYSTAL_CRITIC_ENABLED, 'false');
  // The server refuses the scripted model off loopback; the stack already binds loopback.
  assert.equal(env.BIND_ADDRESS, '127.0.0.1');
});

test('composeServerEnv admits the packaged native app as a bearer origin', () => {
  // The E2E macOS build loads from tauri://localhost. The server hands tokens in a response
  // body only to an origin listed here, so without it the native app could never sign in.
  // It is harmless to a web run: a browser page cannot claim a non-http(s) Origin.
  assert.equal(compose().AUTH_NATIVE_ORIGINS, 'tauri://localhost');
});

test('composeServerEnv includes every per-run secret', () => {
  const env = compose();
  assert.equal(
    env.AUTH_OIDC_STATE_SIGNING_KEY,
    SECRETS.AUTH_OIDC_STATE_SIGNING_KEY,
  );
});

test('composeServerEnv never carries a Google OAuth client id or secret, even when .env.example has one', () => {
  const env = compose();
  // The E2E stack never configures Google: it holds no client secret, and admitting the
  // client id without one would trip the server's own production start gate
  // (`AUTH_GOOGLE_CLIENT_SECRET` becomes required the moment a Google provider is declared).
  assert.equal('AUTH_GOOGLE_CLIENT_ID' in env, false);
  assert.equal('AUTH_GOOGLE_CLIENT_SECRET' in env, false);
});

test('composeServerEnv result matches exactly, key for key', () => {
  const env = compose();
  assert.deepStrictEqual(env, {
    NODE_ENV: 'production',
    AGENT_E2E_SCRIPTED_MODEL: 'true',
    AGENT_WORKER_ENABLED: 'true',
    CRYSTAL_AGENT_LOOK: 'false',
    CRYSTAL_CRITIC_ENABLED: 'false',
    FOO: 'bar',
    PORT: '3021',
    BIND_ADDRESS: '127.0.0.1',
    LOCAL_DOCUMENT_PROVISIONING_TENANT_ID: 'e2e-tenant',
    CORS_ORIGINS: WEB_ORIGIN,
    DATABASE_URL: ENDPOINTS.databaseUrl,
    REDIS_URL: ENDPOINTS.redisUrl,
    DESIGN_ARTIFACT_BUCKET: ENDPOINTS.s3.bucket,
    DESIGN_ARTIFACT_S3_ENDPOINT: ENDPOINTS.s3.endpoint,
    DESIGN_ARTIFACT_ACCESS_KEY_ID: ENDPOINTS.s3.accessKey,
    DESIGN_ARTIFACT_SECRET_ACCESS_KEY: ENDPOINTS.s3.secretKey,
    SMTP_URL: ENDPOINTS.smtpUrl,
    AUTH_APP_CONFIRM_URL: `${WEB_ORIGIN}/auth/confirm`,
    AUTH_APP_RESET_URL: `${WEB_ORIGIN}/auth/reset`,
    SOME_QUOTED_JSON: '{"a":1}',
    AUTH_NATIVE_ORIGINS: 'tauri://localhost',
    AUTH_OIDC_STATE_SIGNING_KEY: SECRETS.AUTH_OIDC_STATE_SIGNING_KEY,
  });
});

test('Teams stack opts into real V2 and local public-PKCE provider without admitting ambient OAuth', () => {
  const env = composeServerEnv({
    envExample: SYNTHETIC_ENV_EXAMPLE,
    endpoints: ENDPOINTS,
    apiPort: API_PORT,
    webOrigin: WEB_ORIGIN,
    secrets: { ...SECRETS, INVITATION_DELIVERY_KEY: 'a'.repeat(64) },
    teams: true,
    localOidcProvider: {
      issuer: 'http://localhost:5556',
      clientId: 'isolated',
      redirectUri: 'http://localhost:3021/auth/oidc/local/callback',
    },
  });
  assert.equal(env.TEAMS_CATALOG_V2, 'true');
  assert.equal(env.LOCAL_DOCUMENT_PROVISIONING_TENANT_ID, 'e2e-tenant');
  assert.equal(env.HOSTED_DOCUMENT_PROVISIONING_TENANT_ID, undefined);
  assert.equal(env.INVITATION_DELIVERY_KEY, 'a'.repeat(64));
  assert.equal(env.AUTH_OIDC_INSECURE_LOOPBACK_COOKIES, 'true');
  assert.equal(env.AUTH_GOOGLE_CLIENT_ID, undefined);
  const providers = JSON.parse(env.AUTH_OIDC_PROVIDERS_JSON!) as {
    provider: string;
    clientId: string;
    scopes: string[];
  }[];
  assert.equal(providers.length, 1);
  assert.equal(providers[0]?.provider, 'local');
  assert.equal(providers[0]?.clientId, 'isolated');
  assert.deepEqual(providers[0]?.scopes, ['openid', 'email', 'profile']);
});

test('native callback requires both selected provider activation and explicit local fixture', () => {
  const base = {
    envExample: SYNTHETIC_ENV_EXAMPLE,
    endpoints: ENDPOINTS,
    apiPort: API_PORT,
    webOrigin: WEB_ORIGIN,
    secrets: SECRETS,
  };
  const localOidcProvider = {
    issuer: 'http://localhost:5556',
    clientId: 'isolated',
    redirectUri: 'http://localhost:3021/auth/oidc/local/callback',
  };
  assert.equal(
    composeServerEnv({ ...base, nativeProvider: true })
      .AUTH_NATIVE_REDIRECT_URI,
    undefined,
  );
  assert.equal(
    composeServerEnv({ ...base, localOidcProvider }).AUTH_NATIVE_REDIRECT_URI,
    undefined,
  );
  assert.equal(
    composeServerEnv({ ...base, nativeProvider: true, localOidcProvider })
      .AUTH_NATIVE_REDIRECT_URI,
    'crystal-auth://callback',
  );
});
