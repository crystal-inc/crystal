import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const workflowPath = path.join(
  repositoryRoot,
  '.github/workflows/deploy-landing.yml',
);
const source = fs.readFileSync(workflowPath, 'utf8');
const packageJson = JSON.parse(
  fs.readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'),
);
/** A job's block: from its key to the next job's key (two-space indent). */
function jobBlock(name) {
  const start = source.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `workflow must define a ${name} job`);
  const next = source.slice(start + 1).search(/\n {2}[\w-]+:\n/);
  return next === -1
    ? source.slice(start)
    : source.slice(start, start + 1 + next);
}

const validateBlock = jobBlock('validate');
const developmentBlock = jobBlock('deploy-development');
const deployBlock = jobBlock('deploy');
// The Cloudflare Vite plugin writes Build Output, which only cf deploys, with
// the credentials of the job's environment. The output records the mode it
// was built in, so the deploy names none.
const cfDeploy =
  /working-directory:\s+apps\/landing\s*\n(?:\s+.*\n)*?\s+run: pnpm exec cf deploy --prebuilt\n/;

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

for (const unrelatedPath of [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
]) {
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
assert.match(validateBlock, /cf deploy --prebuilt --dry-run/);
assert.doesNotMatch(validateBlock, /secrets\./);
assert.doesNotMatch(source, /wrangler/);

// Validation runs on every landing pull request, on a push to main (for
// development) and on a manual run from main (for production).
assert.match(
  validateBlock,
  /if: github\.event_name == 'pull_request' \|\| github\.ref == 'refs\/heads\/main'/,
);

// Development: every push to main, or a manual run that chooses it, after
// validation, into its own Worker, with nothing that can reach production.
assert.match(developmentBlock, /needs:\s+validate/);
assert.match(
  developmentBlock,
  /if: \(github\.event_name == 'push' \|\| inputs\.target == 'development'\) && github\.ref == 'refs\/heads\/main'/,
);
assert.match(developmentBlock, /environment:\s*\n\s+name:\s+development/);
assert.match(developmentBlock, /group:\s+landing-development/);
assert.match(developmentBlock, /cancel-in-progress:\s+true/);
assert.match(
  developmentBlock,
  /pnpm --filter=landing build:vinext --mode dev\n/,
);
assert.match(
  developmentBlock,
  /pnpm --filter=landing verify:cloudflare:built --mode dev\n/,
);
assert.match(developmentBlock, cfDeploy);
assert.match(developmentBlock, /secrets\.CLOUDFLARE_ACCOUNT_ID/);
assert.match(developmentBlock, /secrets\.CLOUDFLARE_API_TOKEN/);

// Production: only a manual run from main that chooses it, after validation.
assert.match(deployBlock, /needs:\s+validate/);
assert.match(
  deployBlock,
  /if: github\.event_name == 'workflow_dispatch' && inputs\.target == 'production' && github\.ref == 'refs\/heads\/main'/,
);
assert.match(deployBlock, /environment:\s*\n\s+name:\s+production/);
assert.match(deployBlock, /group:\s+landing-production/);
assert.match(deployBlock, /cancel-in-progress:\s+true/);
assert.match(deployBlock, /pnpm --filter=landing build:vinext\n/);
assert.doesNotMatch(deployBlock, /--mode/);
assert.match(deployBlock, cfDeploy);
assert.match(deployBlock, /secrets\.CLOUDFLARE_ACCOUNT_ID/);
assert.match(deployBlock, /secrets\.CLOUDFLARE_API_TOKEN/);
assert.doesNotMatch(source, /DATABASE_URL/);
// Each deployment migrates its own waitlist database, and before its Worker
// ships. apps/landing/scripts/verify-cloudflare-config.js holds the same ids.
for (const [block, databaseId] of [
  [developmentBlock, 'ee2f253e-3e0f-4643-9181-a63899e34d80'],
  [deployBlock, '7f2105cc-0f34-4748-a38e-1e192d7cfa55'],
]) {
  const migration = `run: pnpm exec cf d1 migrations apply ${databaseId} --dir db/migrations\n`;
  assert.equal(block.split('cf d1 ').length - 1, 1);
  assert.ok(block.includes(migration), `the deploy must migrate ${databaseId}`);
  assert.ok(block.indexOf(migration) < block.indexOf('cf deploy --prebuilt'));
}
assert.doesNotMatch(validateBlock, /cf d1 /);
assert.equal(
  packageJson.scripts['web:landing'],
  'pnpm --filter=landing exec vinext dev --port 3002',
);

console.log(
  'Landing deployment workflow deploys development from main and gates production.',
);
