import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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

const compose = readEnv(process.argv[2] ?? resolve(import.meta.dirname, '.env'));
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
if (compose.get('MINIO_APP_ACCESS_KEY') !== api.get('DESIGN_ARTIFACT_ACCESS_KEY_ID'))
  failures.push('MinIO application access keys differ');
if (compose.get('MINIO_APP_SECRET_KEY') !== api.get('DESIGN_ARTIFACT_SECRET_ACCESS_KEY'))
  failures.push('MinIO application secret keys differ');
const allowed = api.get('AUTH_REGISTRATION_ALLOWED_EMAILS')?.split(',').map((value) => value.trim().toLowerCase()) ?? [];
if (allowed.length === 0 || allowed.some((value) => value === '') || new Set(allowed).size !== allowed.length)
  failures.push('At least one distinct registration email address is required; empty and duplicate entries are not allowed');
if (failures.length) {
  for (const message of failures) process.stderr.write(`${message}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write('Deployment configuration placeholders and shared secrets checked.\n');
}
