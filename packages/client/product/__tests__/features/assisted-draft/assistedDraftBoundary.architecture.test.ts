import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const productSrc = fileURLToPath(new URL('../../../src/', import.meta.url));
const FEATURE_DIRECTORY = join(productSrc, 'features/assisted-draft');

function sourceFilesUnder(directory: string): readonly string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      found.push(...sourceFilesUnder(path));
    } else if (/\.tsx?$/.test(entry)) {
      found.push(path);
    }
  }
  return found;
}

/**
 * BA-1: "Building this surface is not shipping it. §27 gates the ship on A1 producing a finalist,
 * and A1 has not run. Nothing in this document authorizes exposure."
 *
 * This suite is that sentence, enforced. The surface is complete and tested, and nothing in the
 * product reaches it — no route, no import from a shipping module. Wiring an entry point is a
 * deliberate change that turns these assertions red, which is exactly when someone should be
 * checking whether A1 has published.
 *
 * §7 leaves WHERE the entry point lives undecided, so this is not a claim that the surface belongs
 * nowhere — only that it is not reachable today.
 */
describe('assisted draft exposure boundary', () => {
  it('is not reachable from any shipping product module', () => {
    const importers = sourceFilesUnder(productSrc)
      .filter((path) => !path.startsWith(FEATURE_DIRECTORY))
      .filter((path) =>
        /from\s+['"](?:@\/features\/assisted-draft|.*\/assisted-draft)/.test(
          readFileSync(path, 'utf8'),
        ),
      )
      .map((path) => path.slice(productSrc.length));

    expect(importers).toEqual([]);
  });

  it('registers no route of its own', () => {
    const productApp = readFileSync(join(productSrc, 'ProductApp.tsx'), 'utf8');
    expect(productApp).not.toMatch(/assisted-draft/);
  });

  it('carries a marker the production-bundle check can find if it is ever wired in', () => {
    // The marker never appears in a bundle while nothing imports the feature, so this guard is inert
    // today and fails the moment the surface reaches a shipping path — see
    // `scripts/assert-production-dev-boundaries.ts`.
    const boundaryScript = readFileSync(
      fileURLToPath(
        new URL(
          '../../../scripts/assert-production-dev-boundaries.ts',
          import.meta.url,
        ),
      ),
      'utf8',
    );
    expect(boundaryScript).toContain(
      '__ASSISTED_DRAFT_ATTENDED_SURFACE_DEV_V1__',
    );
  });

  it('speaks no server-private vocabulary', () => {
    // The `frontier-attended` contract is server-private because its enumerations describe the
    // generation programme, and this package is public. The surface therefore renders a user-facing
    // vocabulary of its own and never mirrors the server's refusal reasons or representation cells.
    const featureSource = sourceFilesUnder(FEATURE_DIRECTORY)
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');

    for (const leaked of [
      'design-program-v1',
      'native-dsl-v1-control',
      'html-css-v1',
      'no-published-finalist',
      'study-declared-no-winner',
      'representationCell',
      'manifestHash',
    ]) {
      expect(featureSource).not.toContain(leaked);
    }
  });
});
