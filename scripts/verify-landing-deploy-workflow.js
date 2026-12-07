import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowPath = path.join(repositoryRoot, '.github/workflows/deploy-landing.yml');
const source = fs.readFileSync(workflowPath, 'utf8');
const packageJson = JSON.parse(
  fs.readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'),
);
const validateMarker = '\n  validate:\n';
const deployMarker = '\n  deploy:\n';
const validateIndex = source.indexOf(validateMarker);
const deployIndex = source.indexOf(deployMarker);

assert.notEqual(validateIndex, -1, 'workflow must define a validate job');
assert.notEqual(deployIndex, -1, 'workflow must define a deploy job');

const validateBlock = source.slice(validateIndex, deployIndex);
const deployBlock = source.slice(deployIndex);

for (const requiredPath of [
  'apps/landing/**',
  '.github/workflows/deploy-landing.yml',
  'scripts/verify-landing-deploy-workflow.js',
]) {
  assert.equal(
    source.split(`- "${requiredPath}"`).length - 1,
    2,
    `${requiredPath} must be present in pull_request and push filters`,
  );
}

for (const unrelatedPath of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'turbo.json']) {
  assert.ok(
    !source.includes(`- "${unrelatedPath}"`),
    `${unrelatedPath} must not trigger the landing workflow`,
  );
}

assert.match(source, /workflow_dispatch:/);
assert.match(source, /pull_request:/);
assert.match(source, /push:/);
assert.match(source, /branches:\s*\[main\]/);
assert.match(source, /permissions:\s*\n\s+contents:\s+read/);
assert.match(validateBlock, /submodules:\s+false/);
assert.match(validateBlock, /pnpm install --frozen-lockfile --ignore-scripts/);
assert.match(validateBlock, /pnpm verify:landing-deploy/);
assert.match(validateBlock, /pnpm --filter=landing test/);
assert.match(validateBlock, /pnpm --filter=landing lint/);
assert.match(validateBlock, /pnpm --filter=landing check-types/);
assert.doesNotMatch(validateBlock, /pnpm --filter=landing build$/m);
assert.match(validateBlock, /pnpm --filter=landing check:vinext/);
assert.match(validateBlock, /pnpm --filter=landing build:vinext/);
assert.match(validateBlock, /pnpm --filter=landing verify:cloudflare:built/);
assert.match(validateBlock, /wrangler deploy --dry-run --config dist\/server\/wrangler\.json/);
assert.doesNotMatch(validateBlock, /secrets\./);
assert.doesNotMatch(validateBlock, /wrangler-action/);

assert.match(deployBlock, /needs:\s+validate/);
const manualMain = /if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/;
assert.match(validateBlock, manualMain);
assert.match(deployBlock, manualMain);
assert.match(deployBlock, /environment:\s*\n\s+name:\s+production/);
assert.match(deployBlock, /group:\s+landing-production/);
assert.match(deployBlock, /cancel-in-progress:\s+true/);
assert.match(
  deployBlock,
  /wrangler d1 migrations apply crystal-waitlist --remote --config wrangler\.jsonc/,
);
assert.match(deployBlock, /cloudflare\/wrangler-action@[0-9a-f]{40} # v4/);
assert.match(deployBlock, /secrets\.CLOUDFLARE_ACCOUNT_ID/);
assert.match(deployBlock, /secrets\.CLOUDFLARE_API_TOKEN/);
assert.match(deployBlock, /workingDirectory:\s+apps\/landing/);
assert.match(deployBlock, /command:\s+deploy --config dist\/server\/wrangler\.json/);
assert.doesNotMatch(source, /DATABASE_URL/);
assert.equal(
  packageJson.scripts['web:landing'],
  'pnpm --filter=landing exec vinext dev --port 3002',
);

console.log('Landing deployment workflow is isolated and production-gated.');
