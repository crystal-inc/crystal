import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const read = (relativePath) =>
  fs.readFileSync(path.join(appRoot, relativePath), 'utf8');

const packageJson = JSON.parse(read('package.json'));
const wranglerSource = read('wrangler.jsonc');
const wrangler = JSON.parse(wranglerSource);
const viteSource = read('vite.config.ts');

assert.equal(packageJson.type, 'module');
assert.equal(packageJson.engines.node, '>=22.0.0');
assert.equal(packageJson.scripts.dev, 'vinext dev --port 3001');
assert.equal(packageJson.scripts.build, 'vinext build');
assert.equal(
  packageJson.scripts['check-types'],
  'next typegen && tsc --noEmit',
);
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
for (const name of [
  '@cloudflare/vite-plugin',
  '@vitejs/plugin-rsc',
  'wrangler',
]) {
  assert.match(
    packageJson.devDependencies[name] ?? '',
    exactVersion,
    `${name} must be pinned to an exact version`,
  );
}

assert.equal(wrangler.name, 'crystal-landing');
assert.equal(wrangler.main, 'vinext/server/fetch-handler');
assert.equal(wrangler.compatibility_date, '2026-09-02');
assert.deepEqual(wrangler.compatibility_flags, ['nodejs_compat']);
assert.equal(wrangler.workers_dev, false);
assert.equal(wrangler.preview_urls, false);
assert.deepEqual(wrangler.routes, [
  { pattern: 'crystal.design', custom_domain: true },
]);
assert.deepEqual(wrangler.assets, {
  directory: 'dist/client',
  not_found_handling: 'none',
  binding: 'ASSETS',
});
assert.equal(wrangler.d1_databases.length, 1);
assert.deepEqual(
  {
    binding: wrangler.d1_databases[0].binding,
    database_name: wrangler.d1_databases[0].database_name,
    migrations_dir: wrangler.d1_databases[0].migrations_dir,
  },
  {
    binding: 'WAITLIST_DB',
    database_name: 'crystal-waitlist',
    migrations_dir: 'db/migrations',
  },
);
assert.match(
  wrangler.d1_databases[0].database_id,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
);
assert.equal(Object.hasOwn(wrangler, 'secrets'), false);
assert.deepEqual(wrangler.observability, { enabled: true });
assert.deepEqual(wrangler.vars, {
  API_PUBLIC_ORIGIN: 'https://api.crystal.design',
});
assert.equal(Object.hasOwn(wrangler, 'kv_namespaces'), false);
assert.equal(Object.hasOwn(wrangler, 'cache'), false);
assert.equal(Object.hasOwn(wrangler, 'images'), false);

assert.match(viteSource, /from ['"]vinext['"]/);
assert.match(viteSource, /from ['"]@cloudflare\/vite-plugin['"]/);
assert.match(viteSource, /vinext\(\)/);
assert.match(viteSource, /name:\s*['"]rsc['"]/);
assert.match(viteSource, /childEnvironments:\s*\[['"]ssr['"]\]/);

if (process.argv.includes('--built')) {
  const built = JSON.parse(read('dist/server/wrangler.json'));

  assert.equal(built.name, 'crystal-landing');
  assert.deepEqual(built.compatibility_flags, ['nodejs_compat']);
  assert.equal(built.workers_dev, false);
  assert.equal(built.preview_urls, false);
  assert.deepEqual(built.routes, [
    { pattern: 'crystal.design', custom_domain: true },
  ]);
  assert.equal(built.d1_databases.length, 1);
  assert.deepEqual(
    {
      binding: built.d1_databases[0].binding,
      database_name: built.d1_databases[0].database_name,
      database_id: built.d1_databases[0].database_id,
      migrations_dir: built.d1_databases[0].migrations_dir,
    },
    {
      binding: 'WAITLIST_DB',
      database_name: 'crystal-waitlist',
      database_id: wrangler.d1_databases[0].database_id,
      migrations_dir: '../../db/migrations',
    },
  );
  assert.equal(Object.hasOwn(built, 'secrets'), false);
  assert.deepEqual(built.vars, wrangler.vars);
  assert.deepEqual(built.observability, { enabled: true });
}

console.log('Cloudflare landing configuration is consistent.');
