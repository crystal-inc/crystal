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
/** A job's block: from its key to the next job's key (two-space indent). */
function jobBlock(name) {
  const start = source.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `workflow must define a ${name} job`);
  const next = source.slice(start + 1).search(/\n  [\w-]+:\n/);
  return next === -1 ? source.slice(start) : source.slice(start, start + 1 + next);
}

const validateBlock = jobBlock('validate');
const developmentBlock = jobBlock('deploy-development');
const deployBlock = jobBlock('deploy');
// An action pinned to a full commit, its release named in a comment.
const wranglerAction = /cloudflare\/wrangler-action@[0-9a-f]{40} # v4/;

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
// A manual run deploys production unless development is chosen, so the
// button keeps doing what it always did.
assert.match(
  source,
  /target:\s*\n(?:\s+[\w-]+:.*\n)*?\s+default: production\s*\n\s+type: choice\s*\n\s+options:\s*\n\s+- production\s*\n\s+- development\n/,
);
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

// Validation runs on a push to main (for development) and on a manual run
// from main (for production); never on pull requests, which stay paused.
assert.match(
  validateBlock,
  /if: \(github\.event_name == 'workflow_dispatch' \|\| github\.event_name == 'push'\) && github\.ref == 'refs\/heads\/main'/,
);

// Development: every push to main, or a manual run that chooses it, after
// validation, into its own Worker and database, with nothing that can reach
// production.
assert.match(developmentBlock, /needs:\s+validate/);
assert.match(
  developmentBlock,
  /if: \(github\.event_name == 'push' \|\| inputs\.target == 'development'\) && github\.ref == 'refs\/heads\/main'/,
);
assert.match(developmentBlock, /environment:\s*\n\s+name:\s+development/);
assert.match(developmentBlock, /group:\s+landing-development/);
assert.match(developmentBlock, /cancel-in-progress:\s+true/);
assert.match(developmentBlock, /CLOUDFLARE_ENV:\s+development/);
assert.match(
  developmentBlock,
  /wrangler d1 migrations apply crystal-waitlist-dev --remote --config wrangler\.jsonc --env development/,
);
assert.doesNotMatch(developmentBlock, /crystal-waitlist /);
assert.match(developmentBlock, /pnpm --filter=landing build:vinext/);
assert.match(developmentBlock, /pnpm --filter=landing verify:cloudflare:built/);
assert.match(developmentBlock, wranglerAction);
assert.match(developmentBlock, /command:\s+deploy --config dist\/server\/wrangler\.json/);

// Production: only a manual run from main that chooses it, after validation.
assert.match(deployBlock, /needs:\s+validate/);
assert.match(
  deployBlock,
  /if: github\.event_name == 'workflow_dispatch' && inputs\.target == 'production' && github\.ref == 'refs\/heads\/main'/,
);
assert.match(deployBlock, /environment:\s*\n\s+name:\s+production/);
assert.match(deployBlock, /group:\s+landing-production/);
assert.match(deployBlock, /cancel-in-progress:\s+true/);
assert.doesNotMatch(deployBlock, /CLOUDFLARE_ENV/);
assert.match(
  deployBlock,
  /wrangler d1 migrations apply crystal-waitlist --remote --config wrangler\.jsonc/,
);
assert.match(deployBlock, wranglerAction);
assert.match(deployBlock, /secrets\.CLOUDFLARE_ACCOUNT_ID/);
assert.match(deployBlock, /secrets\.CLOUDFLARE_API_TOKEN/);
assert.match(deployBlock, /workingDirectory:\s+apps\/landing/);
assert.match(deployBlock, /command:\s+deploy --config dist\/server\/wrangler\.json/);
assert.doesNotMatch(source, /DATABASE_URL/);
assert.equal(
  packageJson.scripts['web:landing'],
  'pnpm --filter=landing exec vinext dev --port 3002',
);

console.log('Landing deployment workflow deploys development from main and gates production.');
