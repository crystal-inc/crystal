import { readFileSync } from 'node:fs';

function readEnv(path) {
  const entries = new Map();
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (!match) continue;
    let value = match[2];
    if ((value.startsWith("'") && value.endsWith("'")) ||
        (value.startsWith('"') && value.endsWith('"')))
      value = value.slice(1, -1);
    entries.set(match[1], value);
  }
  return entries;
}

const compose = readEnv(process.argv[2] ?? '/etc/crystal/compose.env');
const api = readEnv(process.argv[3] ?? '/etc/crystal/api.env');
const failures = [];
for (const [name, value] of [...compose, ...api]) {
  if (/REPLACE_WITH|example\.com|crystal-hosted-example/.test(value))
    failures.push(`Set a real value for ${name}`);
}
function matchSecret(name, fromApi) {
  if (compose.get(name) !== fromApi) failures.push(`${name} differs between Compose and API`);
}
try {
  matchSecret('POSTGRES_PASSWORD', decodeURIComponent(new URL(api.get('DATABASE_URL')).password));
  matchSecret('REDIS_PASSWORD', decodeURIComponent(new URL(api.get('REDIS_URL')).password));
} catch {
  failures.push('DATABASE_URL or REDIS_URL is invalid');
}
const legacyMinio = [...compose.keys()].filter((name) => name.startsWith('MINIO_'));
if (legacyMinio.length)
  failures.push(`MinIO was replaced by Garage; remove ${legacyMinio.join(', ')} and set the GARAGE_* and S3_APP_* values (README, "Magazyn obiektów (Garage)")`);

const retired = [...api.keys()].filter((name) =>
  /^DESIGN_AGENT_(START_POLICY_JSON|CANDIDATE_|ANTHROPIC_TRANSPORT_JSON|OPENAI_TRANSPORT_JSON|OUTBOX_|DECISION_CIRCUIT_TRIP_THRESHOLD|ROLLBACK_GRANT_TTL_MS)/.test(name) ||
  ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'CRYSTAL_CRITIC_MAX_ROUNDS'].includes(name));
if (retired.length)
  failures.push(`The design-run system was removed; delete ${retired.join(', ')} from api.env (Claude and GPT run only through the macOS app)`);
function requireFormat(name, pattern, description) {
  const value = compose.get(name);
  if (value === undefined) failures.push(`Set ${name} (${description})`);
  else if (!pattern.test(value)) failures.push(`${name} must be ${description}`);
}
requireFormat('GARAGE_RPC_SECRET', /^[0-9a-f]{64}$/, '32 random bytes as 64 lower-case hex digits (openssl rand -hex 32)');
requireFormat('GARAGE_ADMIN_TOKEN', /^[0-9a-f]{64}$/, '64 lower-case hex digits (openssl rand -hex 32)');
requireFormat('S3_APP_ACCESS_KEY_ID', /^GK[0-9a-f]{24}$/, "a Garage key id: GK and 24 lower-case hex digits (echo GK$(openssl rand -hex 12))");
requireFormat('S3_APP_SECRET_ACCESS_KEY', /^[0-9a-f]{64}$/, '64 lower-case hex digits (openssl rand -hex 32)');
if (/^[0-9a-f]{64}$/.test(compose.get('GARAGE_RPC_SECRET') ?? '') && compose.get('GARAGE_RPC_SECRET') === compose.get('GARAGE_ADMIN_TOKEN'))
  failures.push('GARAGE_RPC_SECRET and GARAGE_ADMIN_TOKEN must be different secrets');
if (compose.get('S3_APP_ACCESS_KEY_ID') !== api.get('DESIGN_ARTIFACT_ACCESS_KEY_ID'))
  failures.push('S3_APP_ACCESS_KEY_ID (compose.env) and DESIGN_ARTIFACT_ACCESS_KEY_ID (api.env) differ');
if (compose.get('S3_APP_SECRET_ACCESS_KEY') !== api.get('DESIGN_ARTIFACT_SECRET_ACCESS_KEY'))
  failures.push('S3_APP_SECRET_ACCESS_KEY (compose.env) and DESIGN_ARTIFACT_SECRET_ACCESS_KEY (api.env) differ');
// Garage answers only in the region its configuration names (compose.yaml, s3_region).
if (api.get('DESIGN_ARTIFACT_REGION') !== 'us-east-1')
  failures.push('DESIGN_ARTIFACT_REGION must be us-east-1, the s3_region in compose.yaml');
if (api.get('DESIGN_ARTIFACT_BUCKET') !== 'crystal-data')
  failures.push('DESIGN_ARTIFACT_BUCKET must be crystal-data, the bucket garage-init.sh creates');
const allowed = api.get('AUTH_REGISTRATION_ALLOWED_EMAILS')?.split(',').map((value) => value.trim().toLowerCase()) ?? [];
if (allowed.length === 0 || allowed.some((value) => value === '') || new Set(allowed).size !== allowed.length)
  failures.push('At least one distinct registration email address is required; empty and duplicate entries are not allowed');
if (failures.length) {
  for (const message of failures) process.stderr.write(`${message}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write('Deployment configuration placeholders and shared secrets checked.\n');
}
