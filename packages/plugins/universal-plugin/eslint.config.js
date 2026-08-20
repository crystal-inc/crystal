import { config } from '@repo/eslint-config/base';
import { canonicalPrototypeChainGuard } from '@repo/eslint-config/prototype-chain-guard';

/**
 * All of the SDK's own source.
 *
 * Not a selection, for the same reason canvas-sync's list is not: almost every
 * table here is read by a key somebody else chose. A façade is handed an event
 * name by a third-party plugin, the analyzer takes a method name out of that
 * plugin's SOURCE TEXT, an adapter dispatches on `op.prop` which `validateOps`
 * type-checks and never checks for membership, a converter reads a vocabulary
 * word off a live host document, and the manifest projection reads a permission
 * out of a manifest nobody parsed.
 *
 * `__tests__/` and `fixtures/` are absent deliberately: a fixture's keys are its
 * own, and `fixtures/golden/generated/` is esbuild output the top-level
 * `ignores` already drops. Two of `src/testing/`'s tables ARE in scope, and that
 * is right rather than incidental — the fake host ships from `src/` under a
 * public subpath, and a fake that diverges from the host it models is a test
 * that proves the wrong thing.
 *
 * This list may GROW; it must never shrink.
 */
const PROTOTYPE_GUARDED_FILES = ['src/**/*.ts'];

export default [
  { ignores: ['fixtures/golden/generated/**'] },
  ...config,
  canonicalPrototypeChainGuard(PROTOTYPE_GUARDED_FILES),
];
