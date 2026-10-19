import { readFileSync } from 'node:fs';
import { readEnv } from './env-file.mjs';
// No diagnostics or response content are printed: even an unexpected server body may be private.
try {
  const argument = process.argv[2];
  const expected = ['true', 'false'].includes(argument)
    ? argument
    : readEnv(argument).get('TEAMS_CATALOG_V2');
  const body = JSON.parse(readFileSync(0, 'utf8'));
  if (
    !['true', 'false'].includes(expected) ||
    !body ||
    Object.keys(body).sort().join(',') !== 'teamsCatalogV2,writeReady' ||
    body.writeReady !== true ||
    typeof body.teamsCatalogV2 !== 'boolean' ||
    body.teamsCatalogV2 !== (expected === 'true')
  )
    throw new Error();
} catch {
  process.stderr.write(
    'Deployment readiness or configured Teams mode was not confirmed.\n',
  );
  process.exitCode = 1;
}
