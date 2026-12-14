import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(appRoot, relativePath), 'utf8');

const packageJson = JSON.parse(read('package.json'));
const wranglerSource = read('wrangler.jsonc');
const wrangler = JSON.parse(wranglerSource);
const viteSource = read('vite.config.ts');

assert.equal(packageJson.type, 'module');
assert.equal(packageJson.scripts.dev, 'vinext dev --port 3001');
assert.equal(packageJson.scripts.build, 'vinext build');
assert.equal(packageJson.scripts['check-types'], 'next typegen && tsc --noEmit');
assert.equal(
  packageJson.scripts.start,
  'wrangler dev --config dist/server/wrangler.json',
);
assert.equal(packageJson.scripts['check:vinext'], 'vinext check');
assert.equal(packageJson.scripts['dev:vinext'], 'vinext dev --port 3001');
assert.equal(packageJson.scripts['build:vinext'], 'vinext build');
assert.equal(
  packageJson.scripts['start:vinext'],
  'wrangler dev --config dist/server/wrangler.json',
);
assert.equal(
  packageJson.scripts['deploy:vinext'],
  'vinext-cloudflare deploy --config dist/server/wrangler.json',
);
assert.equal(
  packageJson.scripts['verify:cloudflare:built'],
  'node scripts/verify-cloudflare-config.js --built',
);
assert.equal(packageJson.dependencies.vinext, '1.4.7');
assert.equal(packageJson.dependencies['@vinext/cloudflare'], '1.5.0');
assert.equal(packageJson.dependencies.react, 'catalog:landing-react-19');
assert.equal(packageJson.dependencies['react-dom'], 'catalog:landing-react-19');
assert.equal(
  packageJson.dependencies['react-server-dom-webpack'],
  'catalog:landing-react-19',
);
// The deploy toolchain is pinned to exact versions so a deploy never picks up an
// untested release. Which version is Dependabot's to bump (its cloudflare group).
const exactVersion = /^\d+\.\d+\.\d+$/;
for (const name of ['@cloudflare/vite-plugin', '@vitejs/plugin-rsc', 'wrangler']) {
  assert.match(
    packageJson.devDependencies[name] ?? '',
    exactVersion,
    `${name} must be pinned to an exact version`,
  );
}

// Every Worker the landing deploys as. Production is the top level of
// wrangler.jsonc; every other environment overrides only what makes it a
// separate deployment: its Worker, its hostname and its API.
const ENVIRONMENTS = {
  production: {
    name: 'crystal-landing',
    hostname: 'crystal.design',
    apiOrigin: 'https://api.crystal.design',
  },
  development: {
    name: 'crystal-landing-dev',
    hostname: 'dev.crystal.design',
    apiOrigin: 'https://dev-api.crystal.design',
  },
};

/** The configuration an environment deploys with, as Wrangler resolves it. */
function resolveEnvironment(environment) {
  if (environment === 'production') return wrangler;
  const overrides = wrangler.env?.[environment];
  assert.ok(overrides, `wrangler.jsonc must define env.${environment}`);
  return { ...wrangler, ...overrides };
}

function assertDeployment(config, expected) {
  assert.equal(config.name, expected.name);
  assert.deepEqual(config.compatibility_flags, ['nodejs_compat']);
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.routes, [
    { pattern: expected.hostname, custom_domain: true },
  ]);
  // The landing keeps no data of its own.
  assert.equal(config.d1_databases?.length ?? 0, 0);
  assert.equal(Object.hasOwn(config, 'secrets'), false);
  assert.deepEqual(config.observability, { enabled: true });
  assert.deepEqual(config.vars, { API_PUBLIC_ORIGIN: expected.apiOrigin });
}

assert.equal(wrangler.main, 'vinext/server/fetch-handler');
assert.equal(wrangler.compatibility_date, '2026-09-02');
assert.deepEqual(wrangler.assets, {
  directory: 'dist/client',
  not_found_handling: 'none',
  binding: 'ASSETS',
});
assert.equal(Object.hasOwn(wrangler, 'kv_namespaces'), false);
assert.equal(Object.hasOwn(wrangler, 'cache'), false);
assert.equal(Object.hasOwn(wrangler, 'images'), false);
assert.deepEqual(
  Object.keys(wrangler.env ?? {}).sort(),
  Object.keys(ENVIRONMENTS).filter((name) => name !== 'production').sort(),
);

for (const [environment, expected] of Object.entries(ENVIRONMENTS)) {
  assertDeployment(resolveEnvironment(environment), expected);
}

assert.match(viteSource, /from ['"]vinext['"]/);
assert.match(viteSource, /from ['"]@cloudflare\/vite-plugin['"]/);
assert.match(viteSource, /vinext\(\)/);
assert.match(viteSource, /name:\s*['"]rsc['"]/);
assert.match(viteSource, /childEnvironments:\s*\[['"]ssr['"]\]/);

if (process.argv.includes('--built')) {
  const built = JSON.parse(read('dist/server/wrangler.json'));
  // The Cloudflare Vite plugin flattens the environment it was built for
  // (CLOUDFLARE_ENV) into the output and records its name.
  const environment = built.targetEnvironment ?? 'production';
  const expected = ENVIRONMENTS[environment];
  assert.ok(expected, `the bundle was built for an unknown environment: ${environment}`);
  assert.equal(
    environment,
    process.env.CLOUDFLARE_ENV || 'production',
    'the bundle was built for a different environment than CLOUDFLARE_ENV names',
  );
  assertDeployment(built, expected);
}

console.log('Cloudflare landing configuration is consistent.');
