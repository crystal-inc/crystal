import { config } from '@repo/eslint-config/base';
import { canonicalPrototypeChainGuard } from '@repo/eslint-config/prototype-chain-guard';

/**
 * All of the package's own source. Not a selection, and that is the honest
 * scope here: this package's whole contract is plain objects in and plain
 * objects out, arriving on a loopback socket that anything on the machine can
 * answer and read back out of a collaborative document a teammate can write.
 * There is no file in `src/` that is upstream of a key somebody else chose.
 *
 * Two things are absent, each for a reason worth stating.
 *
 *   - `__tests__/` — a test's keys come from its own fixtures or from
 *     `Object.keys` of the very table it is checking, so the rule would flag
 *     fifteen lines that cannot be wrong and teach everyone to reach for a
 *     disable comment. The hostile-input cases belong in the fixtures, where
 *     they are, rather than in the lint scope.
 *   - `generated/` — the Figma artifact `build:client` emits, already dropped by
 *     the top-level `ignores`. It is build output, not source.
 *
 * This list may GROW; it must never shrink, because a file leaving it means the
 * migration regressed.
 */
const PROTOTYPE_GUARDED_FILES = ['src/**/*.ts', 'figma-client/source/**/*.ts'];

export default [
  { ignores: ['generated/**'] },
  ...config,
  canonicalPrototypeChainGuard(PROTOTYPE_GUARDED_FILES),
];
