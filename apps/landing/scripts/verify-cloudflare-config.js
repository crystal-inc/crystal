import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const appRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const read = (relativePath) =>
  fs.readFileSync(path.join(appRoot, relativePath), 'utf8');

const packageJson = JSON.parse(read('package.json'));
const viteSource = read('vite.config.ts');
const { default: cloudflareConfig } = await import(
  pathToFileURL(path.join(appRoot, 'cloudflare.config.ts')).href
);

assert.equal(packageJson.type, 'module');
assert.equal(packageJson.scripts.dev, 'vinext dev --port 3001');
assert.equal(packageJson.scripts.build, 'vinext build');
assert.equal(
  packageJson.scripts['check-types'],
  'next typegen && tsc --noEmit',
);
assert.equal(packageJson.scripts.start, 'vite preview');
assert.equal(packageJson.scripts['check:vinext'], 'vinext check');
assert.equal(packageJson.scripts['dev:vinext'], 'vinext dev --port 3001');
assert.equal(packageJson.scripts['build:vinext'], 'vinext build');
assert.equal(packageJson.scripts['start:vinext'], 'vite preview');
assert.equal(packageJson.scripts['deploy:vinext'], 'vinext-cloudflare deploy');
assert.equal(
  packageJson.scripts['verify:cloudflare:built'],
  'node scripts/verify-cloudflare-config.js --built',
);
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
  'vinext',
  '@vinext/cloudflare',
  '@cloudflare/vite-plugin',
  '@vitejs/plugin-rsc',
  'cf',
]) {
  assert.match(
    packageJson.dependencies[name] ?? packageJson.devDependencies[name] ?? '',
    exactVersion,
    `${name} must be pinned to an exact version`,
  );
}
// cloudflare.config.ts replaced wrangler.jsonc: the Cloudflare Vite plugin 2
// refuses a Wrangler config file, and its Build Output deploys with cf.
assert.equal(fs.existsSync(path.join(appRoot, 'wrangler.jsonc')), false);
assert.equal(packageJson.devDependencies.wrangler, undefined);

// Every Worker the landing deploys as, by the Vite mode cloudflare.config.ts
// is evaluated in. Production is the default build; every other deployment
// differs only in what makes it a separate deployment: its Worker, its
// hostname, its API and its waitlist.
const DEPLOYMENTS = {
  production: {
    name: 'crystal-landing',
    hostname: 'crystal.design',
    apiOrigin: 'https://api.crystal.design',
    waitlist: {
      name: 'crystal-waitlist',
      id: '7f2105cc-0f34-4748-a38e-1e192d7cfa55',
      limiter: '7301',
    },
  },
  dev: {
    name: 'crystal-landing-dev',
    hostname: 'dev.crystal.design',
    apiOrigin: 'https://dev-api.crystal.design',
    waitlist: {
      name: 'crystal-waitlist-dev',
      id: 'ee2f253e-3e0f-4643-9181-a63899e34d80',
      limiter: '7302',
    },
  },
};

/** The Worker configuration cloudflare.config.ts gives for a mode. */
async function resolveWorker(mode) {
  const config =
    typeof cloudflareConfig === 'function'
      ? await cloudflareConfig({ mode, isPreview: false })
      : cloudflareConfig;
  assert.deepEqual(Object.keys(config), ['worker']);
  return config.worker;
}

function assertDeployment(worker, expected) {
  assert.deepEqual(Object.keys(worker).sort(), [
    'assets',
    'compatibilityDate',
    'compatibilityFlags',
    'domains',
    'entrypoint',
    'env',
    'name',
    'observability',
    'previewUrls',
    'workersDev',
  ]);
  assert.equal(worker.name, expected.name);
  assert.equal(worker.compatibilityDate, '2026-09-02');
  assert.deepEqual(worker.compatibilityFlags, ['nodejs_compat']);
  assert.equal(worker.entrypoint, 'vinext/server/fetch-handler');
  assert.deepEqual(worker.assets, { notFoundHandling: 'none' });
  assert.deepEqual(worker.domains, [expected.hostname]);
  assert.equal(worker.workersDev, false);
  assert.equal(worker.previewUrls, false);
  assert.deepEqual(worker.observability, { enabled: true });
  // The landing's own data is its waitlist alone, in this deployment's
  // database. Secrets (LANDING_API_KEY) are set in Cloudflare, never here.
  assert.deepEqual(worker.env, {
    ASSETS: { type: 'assets' },
    API_PUBLIC_ORIGIN: { type: 'text', value: expected.apiOrigin },
    WAITLIST_DB: {
      type: 'd1',
      id: expected.waitlist.id,
      name: expected.waitlist.name,
    },
    WAITLIST_LIMITER: {
      type: 'rate-limit',
      namespace: expected.waitlist.limiter,
      simple: { limit: 10, period: 60 },
    },
  });
}

for (const [mode, expected] of Object.entries(DEPLOYMENTS)) {
  assertDeployment(await resolveWorker(mode), expected);
}
// Local `vinext dev` runs in Vite's development mode and keeps production's
// settings, as it did with wrangler.jsonc's top level.
assertDeployment(await resolveWorker('development'), DEPLOYMENTS.production);

assert.match(viteSource, /from ['"]vinext['"]/);
assert.match(viteSource, /from ['"]@cloudflare\/vite-plugin['"]/);
assert.match(viteSource, /vinext\(\)/);
assert.match(viteSource, /name:\s*['"]rsc['"]/);
assert.match(viteSource, /childEnvironments:\s*\[['"]ssr['"]\]/);

if (process.argv.includes('--built')) {
  // The Cloudflare Vite plugin writes the Build Output the cf CLI deploys,
  // recording the mode it was built in.
  const output = '.cloudflare/output/v1';
  const root = JSON.parse(read(`${output}/config.json`));
  assert.equal(root.producer?.name, '@cloudflare/vite-plugin');
  assert.equal(root.buildContext?.isPreview, false);
  const mode = root.buildContext?.mode;
  const expected = DEPLOYMENTS[mode];
  assert.ok(expected, `the bundle was built for an unknown mode: ${mode}`);
  const modeFlag = process.argv.indexOf('--mode');
  assert.equal(
    mode,
    modeFlag === -1 ? 'production' : process.argv[modeFlag + 1],
    'the bundle was built in a different mode than --mode names',
  );
  const built = JSON.parse(
    read(`${output}/workers/default/worker.config.json`),
  );
  const { manifest, ...worker } = built;
  assert.equal(manifest?.type, 'partial');
  // The bundled entry replaces the entrypoint in the Build Output.
  assertDeployment(
    { ...worker, entrypoint: 'vinext/server/fetch-handler' },
    expected,
  );
}

console.log('Cloudflare landing configuration is consistent.');
