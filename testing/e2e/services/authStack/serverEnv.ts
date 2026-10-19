/**
 * Composes the server process environment for one E2E auth-stack run.
 *
 * apps/server/.env.example is the base — the same starting point the private local launcher
 * uses — so any var this module doesn't know about (a new optional knob added to env.ts)
 * flows through unchanged instead of silently vanishing. On top of that base, this run's
 * actual container endpoints, its fixed API port, its web origin, and its freshly generated
 * secrets are applied as explicit overrides.
 */

// Keys the E2E stack refuses to carry from .env.example no matter what the file contains.
// The stack never talks to Google: it holds no client secret, and admitting the client id
// alone would trip the server's own production start gate (`AUTH_GOOGLE_CLIENT_SECRET`
// becomes required the moment a Google provider is declared) instead of simply doing nothing.
//
// AUTH_OIDC_PROVIDERS_JSON goes too, because the E2E stack runs with zero OIDC providers:
// password sign-in through the real register → confirm flow is the only method it needs, and
// development's optional providers are not part of this isolated stack. Zero providers has to be
// spelled as an ABSENT variable — the server rejects an explicit '[]' at boot (its schema
// demands at least one entry whenever the variable is set).
const EXCLUDED_KEYS: ReadonlySet<string> = new Set([
  'AUTH_GOOGLE_CLIENT_ID',
  'AUTH_GOOGLE_CLIENT_SECRET',
  'AUTH_OIDC_PROVIDERS_JSON',
]);

/**
 * The application page a confirmation mail links to. Exported so the account provisioning that
 * reads the mail looks for exactly the path this module told the server to mail.
 */
export const AUTH_CONFIRM_PAGE_PATH = '/auth/confirm';

/**
 * The origin the packaged macOS app's webview sends. The server returns session tokens in a
 * response body — the bearer carrier — only to an origin in `AUTH_NATIVE_ORIGINS`, and a
 * browser page cannot claim a non-http(s) Origin, so admitting it on every run changes nothing
 * for a web run while letting a native run sign in at all.
 */
export const E2E_NATIVE_APP_ORIGIN = 'tauri://localhost';

export interface AuthStackEndpoints {
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly s3: Readonly<{
    endpoint: string;
    accessKey: string;
    secretKey: string;
    bucket: string;
  }>;
  readonly smtpUrl: string;
}

/**
 * Minimal dotenv-shaped parser for apps/server/.env.example: comments (`#`), blank lines, and
 * `KEY=VALUE` pairs, with single-quoted values unwrapped (the file's own
 * `AUTH_OIDC_PROVIDERS_JSON='[...]'` needs this). Deliberately not a shell — the file is never
 * executed, only read as key/value text, so nothing in its JSON payloads or comments can run.
 */
function parseEnvExample(source: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of source.split('\n')) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    const separatorIndex = line.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }
    const key = line.slice(0, separatorIndex).trim();
    let value = line.slice(separatorIndex + 1).trim();
    if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

export function composeServerEnv(
  input: Readonly<{
    /** Contents of apps/server/.env.example. */
    envExample: string;
    endpoints: AuthStackEndpoints;
    apiPort: number;
    /** e.g. http://localhost:4173 */
    webOrigin: string;
    /** Per-run random values (e.g. AUTH_OIDC_STATE_SIGNING_KEY), never checked into the repo. */
    secrets: Readonly<Record<string, string>>;
    teams?: boolean;
    nativeProvider?: boolean;
    localOidcProvider?: {
      issuer: string;
      clientId: string;
      redirectUri: string;
    };
  }>,
): Readonly<Record<string, string>> {
  const { envExample, endpoints, apiPort, webOrigin, secrets } = input;
  const base = parseEnvExample(envExample);

  const merged: Record<string, string> = {
    ...base,
    DATABASE_URL: endpoints.databaseUrl,
    REDIS_URL: endpoints.redisUrl,
    DESIGN_ARTIFACT_S3_ENDPOINT: endpoints.s3.endpoint,
    DESIGN_ARTIFACT_ACCESS_KEY_ID: endpoints.s3.accessKey,
    DESIGN_ARTIFACT_SECRET_ACCESS_KEY: endpoints.s3.secretKey,
    DESIGN_ARTIFACT_BUCKET: endpoints.s3.bucket,
    SMTP_URL: endpoints.smtpUrl,
    PORT: String(apiPort),
    // Loopback only. .env.example binds every interface because it serves deployments; a test
    // stack holding an account with a known password must not be reachable from the local
    // network while a run lasts.
    BIND_ADDRESS: '127.0.0.1',
    LOCAL_DOCUMENT_PROVISIONING_TENANT_ID: 'e2e-tenant',
    // The web origin doubles as the CORS/CSRF allow-list entry and the auth mail-link host —
    // one value, so the stack can never mail a link to an origin it also refuses at the door.
    CORS_ORIGINS: webOrigin,
    AUTH_APP_CONFIRM_URL: `${webOrigin}${AUTH_CONFIRM_PAGE_PATH}`,
    AUTH_APP_RESET_URL: `${webOrigin}/auth/reset`,
    AUTH_NATIVE_ORIGINS: E2E_NATIVE_APP_ORIGIN,
    // main/compose.ts and main/api.ts only mount the auth + realtime surfaces under
    // `production` — see the NODE_ENV comment in apps/server/.env.example.
    NODE_ENV: 'production',
    // The unified agent runs its real loop against a deterministic model (apps/server
    // src/main/agent/e2e-scripted-model.ts): no Vertex, no Chromium render, no device. The server
    // admits that model only on a loopback bind, which BIND_ADDRESS above already is.
    AGENT_E2E_SCRIPTED_MODEL: 'true',
    AGENT_WORKER_ENABLED: 'true',
    CRYSTAL_AGENT_LOOK: 'false',
    CRYSTAL_CRITIC_ENABLED: 'false',
    ...secrets,
  };

  for (const key of EXCLUDED_KEYS) {
    delete merged[key];
  }

  if (input.teams) merged.TEAMS_CATALOG_V2 = 'true';
  if (input.localOidcProvider) {
    const provider = input.localOidcProvider;
    merged.AUTH_OIDC_PROVIDERS_JSON = JSON.stringify([
      {
        provider: 'local',
        ...provider,
        authorizationEndpoint: `${provider.issuer}/authorize`,
        tokenEndpoint: `${provider.issuer}/token`,
        jwksUri: `${provider.issuer}/jwks`,
        scopes: ['openid', 'email', 'profile'],
      },
    ]);
    merged.AUTH_OIDC_INSECURE_LOOPBACK_COOKIES = 'true';
    if (input.nativeProvider)
      merged.AUTH_NATIVE_REDIRECT_URI = 'crystal-auth://callback';
  }
  return Object.freeze(merged);
}
