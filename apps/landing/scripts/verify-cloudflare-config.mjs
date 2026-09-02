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
assert.equal(packageJson.engines.node, '>=22.0.0');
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
  'node scripts/verify-cloudflare-config.mjs --built',
);
assert.equal(packageJson.dependencies.vinext, '1.0.0-beta.9');
assert.equal(packageJson.dependencies['@vinext/cloudflare'], '1.0.0-beta.7');
assert.equal(packageJson.dependencies.react, 'catalog:landing-react-19');
assert.equal(packageJson.dependencies['react-dom'], 'catalog:landing-react-19');
assert.equal(
  packageJson.dependencies['react-server-dom-webpack'],
  'catalog:landing-react-19',
);
assert.equal(packageJson.devDependencies['@cloudflare/vite-plugin'], '1.54.3');
assert.equal(packageJson.devDependencies['@vitejs/plugin-rsc'], '0.5.34');
assert.equal(packageJson.devDependencies.wrangler, '4.128.0');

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
assert.deepEqual(wrangler.secrets, { required: ['DATABASE_URL'] });
assert.deepEqual(wrangler.observability, { enabled: true });
assert.equal(Object.hasOwn(wrangler, 'vars'), false);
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
  assert.deepEqual(built.secrets, { required: ['DATABASE_URL'] });
  assert.deepEqual(built.observability, { enabled: true });
}

console.log('Cloudflare landing configuration is consistent.');
