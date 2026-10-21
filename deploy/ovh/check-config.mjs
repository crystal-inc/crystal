import { readEnv } from './env-file.mjs';

const compose = readEnv(process.argv[2] ?? '/etc/crystal/compose.env');
const api = readEnv(process.argv[3] ?? '/etc/crystal/api.env');
const failures = [];
for (const [name, value] of [...compose, ...api]) {
  if (/REPLACE_WITH|example\.com|crystal-hosted-example/.test(value))
    failures.push(`Set a real value for ${name}`);
}
function matchSecret(name, fromApi) {
  if (compose.get(name) !== fromApi)
    failures.push(`${name} differs between Compose and API`);
}
try {
  matchSecret(
    'POSTGRES_PASSWORD',
    decodeURIComponent(new URL(api.get('DATABASE_URL')).password),
  );
  matchSecret(
    'REDIS_PASSWORD',
    decodeURIComponent(new URL(api.get('REDIS_URL')).password),
  );
} catch {
  failures.push('DATABASE_URL or REDIS_URL is invalid');
}
const legacyMinio = [...compose.keys()].filter((name) =>
  name.startsWith('MINIO_'),
);
if (legacyMinio.length)
  failures.push(
    `MinIO was replaced by Garage; remove ${legacyMinio.join(', ')} and set the GARAGE_* and S3_APP_* values (README, "Magazyn obiektów (Garage)")`,
  );

const retired = [...api.keys()].filter(
  (name) =>
    /^DESIGN_AGENT_(START_POLICY_JSON|CANDIDATE_|ANTHROPIC_TRANSPORT_JSON|OPENAI_TRANSPORT_JSON|OUTBOX_|DECISION_CIRCUIT_TRIP_THRESHOLD|ROLLBACK_GRANT_TTL_MS)/.test(
      name,
    ) ||
    [
      'ANTHROPIC_API_KEY',
      'OPENAI_API_KEY',
      'CRYSTAL_CRITIC_MAX_ROUNDS',
    ].includes(name),
);
if (retired.length)
  failures.push(
    `The design-run system was removed; delete ${retired.join(', ')} from api.env (Claude and GPT run only through the macOS app)`,
  );
function requireFormat(name, pattern, description) {
  const value = compose.get(name);
  if (value === undefined) failures.push(`Set ${name} (${description})`);
  else if (!pattern.test(value))
    failures.push(`${name} must be ${description}`);
}
requireFormat(
  'GARAGE_RPC_SECRET',
  /^[0-9a-f]{64}$/,
  '32 random bytes as 64 lower-case hex digits (openssl rand -hex 32)',
);
requireFormat(
  'GARAGE_ADMIN_TOKEN',
  /^[0-9a-f]{64}$/,
  '64 lower-case hex digits (openssl rand -hex 32)',
);
requireFormat(
  'S3_APP_ACCESS_KEY_ID',
  /^GK[0-9a-f]{24}$/,
  'a Garage key id: GK and 24 lower-case hex digits (echo GK$(openssl rand -hex 12))',
);
requireFormat(
  'S3_APP_SECRET_ACCESS_KEY',
  /^[0-9a-f]{64}$/,
  '64 lower-case hex digits (openssl rand -hex 32)',
);
if (
  /^[0-9a-f]{64}$/.test(compose.get('GARAGE_RPC_SECRET') ?? '') &&
  compose.get('GARAGE_RPC_SECRET') === compose.get('GARAGE_ADMIN_TOKEN')
)
  failures.push(
    'GARAGE_RPC_SECRET and GARAGE_ADMIN_TOKEN must be different secrets',
  );
if (
  compose.get('S3_APP_ACCESS_KEY_ID') !==
  api.get('DESIGN_ARTIFACT_ACCESS_KEY_ID')
)
  failures.push(
    'S3_APP_ACCESS_KEY_ID (compose.env) and DESIGN_ARTIFACT_ACCESS_KEY_ID (api.env) differ',
  );
if (
  compose.get('S3_APP_SECRET_ACCESS_KEY') !==
  api.get('DESIGN_ARTIFACT_SECRET_ACCESS_KEY')
)
  failures.push(
    'S3_APP_SECRET_ACCESS_KEY (compose.env) and DESIGN_ARTIFACT_SECRET_ACCESS_KEY (api.env) differ',
  );
// Garage answers only in the region its configuration names (compose.yaml, s3_region).
if (api.get('DESIGN_ARTIFACT_REGION') !== 'us-east-1')
  failures.push(
    'DESIGN_ARTIFACT_REGION must be us-east-1, the s3_region in compose.yaml',
  );
if (api.get('DESIGN_ARTIFACT_BUCKET') !== 'crystal-data')
  failures.push(
    'DESIGN_ARTIFACT_BUCKET must be crystal-data, the bucket garage-init.sh creates',
  );
const allowed =
  api
    .get('AUTH_REGISTRATION_ALLOWED_EMAILS')
    ?.split(',')
    .map((value) => value.trim().toLowerCase()) ?? [];
if (
  allowed.length === 0 ||
  allowed.some((value) => value === '') ||
  new Set(allowed).size !== allowed.length
)
  failures.push(
    'At least one distinct registration email address is required; empty and duplicate entries are not allowed',
  );
// Native-only OVH release contract; rollout remains an explicit operator choice.
function requireApi(name, pattern, description) {
  if (!pattern.test(api.get(name) ?? ''))
    failures.push(`${name} must be ${description}`);
}
const emailPattern = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
requireApi('NODE_ENV', /^production$/, 'production');
requireApi('TEAMS_CATALOG_V2', /^(true|false)$/, 'explicitly true or false');
requireApi(
  'AUTH_OIDC_STATE_SIGNING_KEY',
  /^[\s\S]{32,8192}$/,
  '32..8192 characters',
);
requireApi('EMAIL_FROM', emailPattern, 'a valid email address');
if (allowed.some((value) => !emailPattern.test(value)))
  failures.push('Registration allowlist contains an invalid email address');
try {
  const smtp = new URL(api.get('SMTP_URL'));
  if (!['smtp:', 'smtps:'].includes(smtp.protocol) || !smtp.hostname)
    throw new Error();
} catch {
  failures.push('SMTP_URL must be a real smtp:// or smtps:// URL');
}
requireApi(
  'HOSTED_DOCUMENT_PROVISIONING_TENANT_ID',
  /^\S{1,128}$/,
  'the stable hosted tenant identifier',
);
if (api.get('LOCAL_DOCUMENT_PROVISIONING_TENANT_ID'))
  failures.push('OVH cannot combine hosted and local provisioning tenants');
if (
  api.get('AUTH_OIDC_PROVIDERS_JSON') ||
  api.get('AUTH_GOOGLE_CLIENT_ID') ||
  api.get('AUTH_GOOGLE_CLIENT_SECRET')
)
  failures.push('Hosted OVH requires password-only authentication');
if (
  api.get('AUTH_OIDC_INSECURE_LOOPBACK_COOKIES') &&
  api.get('AUTH_OIDC_INSECURE_LOOPBACK_COOKIES') !== 'false'
)
  failures.push('Hosted OVH requires secure cookies');
requireApi(
  'AUTH_NATIVE_ORIGINS',
  /^tauri:\/\/localhost$/,
  'tauri://localhost for the matched macOS release',
);
requireApi(
  'AUTH_NATIVE_REDIRECT_URI',
  /^crystal-auth:\/\/callback$/,
  'crystal-auth://callback',
);
requireApi(
  'INVITATION_NATIVE_REDIRECT_URI',
  /^crystal-auth:\/\/invitations$/,
  'crystal-auth://invitations for the matched macOS release',
);
let accountOrigin;
for (const [name, path] of [
  ['AUTH_ACCOUNT_ACTION_URL', null],
  ['AUTH_APP_CONFIRM_URL', '/auth/confirm'],
  ['AUTH_APP_RESET_URL', '/auth/reset'],
]) {
  try {
    const raw = api.get(name);
    const url = new URL(raw);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.hostname === 'localhost' ||
      url.hostname.endsWith('.localhost') ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '[::1]'
    )
      throw new Error();
    if (
      path
        ? url.pathname !== path || raw !== `${url.origin}${path}`
        : raw !== url.origin
    )
      throw new Error();
    if (name === 'AUTH_ACCOUNT_ACTION_URL') accountOrigin = url.origin;
    else if (url.origin !== accountOrigin) throw new Error();
  } catch {
    failures.push(
      `${name} must use the same public HTTPS API origin and its canonical path`,
    );
  }
}
if (api.get('API_PUBLIC_ORIGIN') !== accountOrigin || !accountOrigin)
  failures.push('API_PUBLIC_ORIGIN must be the exact public HTTPS API origin');
if (api.get('CORS_ORIGINS') !== accountOrigin || !accountOrigin)
  failures.push('CORS_ORIGINS must be the exact public HTTPS API origin');
const invitationKey = api.get('INVITATION_DELIVERY_KEY');
if (api.get('TEAMS_CATALOG_V2') === 'true' || invitationKey !== undefined)
  requireApi(
    'INVITATION_DELIVERY_KEY',
    /^[0-9a-fA-F]{64}$/,
    'a dedicated 64-hex-character secret',
  );
if (invitationKey && invitationKey === api.get('AUTH_OIDC_STATE_SIGNING_KEY'))
  failures.push('Invitation and OIDC signing keys must be independent');
if (failures.length) {
  for (const message of failures) process.stderr.write(`${message}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    'Native-only deployment configuration and explicit rollout mode checked.\n',
  );
}
