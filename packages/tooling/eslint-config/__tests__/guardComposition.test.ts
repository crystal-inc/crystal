/**
 * Two guards in one config, over one file, and neither switches the other off.
 *
 * Flat config REPLACES a rule's options rather than merging them, and both
 * guards used to write core's `no-restricted-syntax`. Composing them into one
 * package — which `packages/client/product` now does — would have left whichever
 * block ESLint read last in sole possession of the rule, with the other guard
 * silently inert. No error, no warning, and nothing in either config saying so.
 *
 * That is the same failure the guards themselves exist to catch, one level up:
 * a check that runs, reports nothing, and is believed.
 *
 * The worst case is the one tested — the SAME file list for both guards, so
 * every block matches every file. A test using two disjoint lists would pass
 * whether the collision was fixed or not.
 */

import { describe, expect, it } from 'vitest';
import {
  canonicalPrototypeChainGuard,
  PROTOTYPE_CHAIN_GUARD_NAMESPACE,
} from '../prototype-chain-guard.js';
import { canonicalTransformGuard, TRANSFORM_GUARD_NAMESPACE } from '../transform-guard.js';
import { restrictedSyntaxRuleId } from '../restricted-syntax.js';
import { lintFixture, rulesThatReported } from './_lintFixture.js';

const FILES = ['src/**/*.ts'];
const PROTOTYPE_RULE = restrictedSyntaxRuleId(PROTOTYPE_CHAIN_GUARD_NAMESPACE);
const TRANSFORM_RULE = restrictedSyntaxRuleId(TRANSFORM_GUARD_NAMESPACE);

/** A hand-rolled matrix from an angle — the transform guard's `Math.*` half. */
const HAND_ROLLED_MATRIX = `
  export const rotate = (degrees: number): [number, number] => {
    const radians = (degrees * Math.PI) / 180;
    return [Math.cos(radians), Math.sin(radians)];
  };
`;

/** A named shear in a template literal — the transform guard's syntax half. */
const NAMED_SHEAR = `
  declare const angle: number;
  export const css = \`skewX(\${angle}deg)\`;
`;

/** A table read by a key somebody else chose — the prototype guard's half. */
const PROTOTYPE_LOOKUP = `
  const TABLE: Record<string, number> = { a: 1 };
  export { TABLE };
`;

const bothGuards = () => [
  canonicalTransformGuard(FILES),
  canonicalPrototypeChainGuard(FILES),
];

describe('both guards, composed over one file list', () => {
  it.each([
    ['a hand-rolled matrix', HAND_ROLLED_MATRIX, 'no-restricted-properties'],
    ['a named shear', NAMED_SHEAR, TRANSFORM_RULE],
    ['a string-keyed lookup table', PROTOTYPE_LOOKUP, PROTOTYPE_RULE],
  ])('still reports %s', async (_name, code, expectedRule) => {
    const messages = await lintFixture(code, bothGuards());
    expect(rulesThatReported(messages)).toContain(expectedRule);
  });

  it('reports both guards from ONE file that breaks both rules', async () => {
    const messages = await lintFixture(`${NAMED_SHEAR}\n${PROTOTYPE_LOOKUP}`, bothGuards());
    expect(rulesThatReported(messages).sort()).toEqual([PROTOTYPE_RULE, TRANSFORM_RULE].sort());
  });

  it('gives the two guards different rule ids, which is what makes the merge harmless', () => {
    // Stated as its own assertion because it is the mechanism rather than a
    // consequence of it. If some future guard reaches for a shared rule id
    // again, this is the line that says why it must not.
    expect(PROTOTYPE_RULE).not.toEqual(TRANSFORM_RULE);
    for (const rule of [PROTOTYPE_RULE, TRANSFORM_RULE]) {
      expect(rule).not.toEqual('no-restricted-syntax');
    }
  });

  it('does not care which order the two are composed in', async () => {
    const reversed = [canonicalPrototypeChainGuard(FILES), canonicalTransformGuard(FILES)];
    const messages = await lintFixture(`${NAMED_SHEAR}\n${PROTOTYPE_LOOKUP}`, reversed);
    expect(rulesThatReported(messages).sort()).toEqual([PROTOTYPE_RULE, TRANSFORM_RULE].sort());
  });

  it('survives the same guard being composed twice, rather than throwing on a redefined plugin', async () => {
    // ESLint refuses to redefine a plugin key with a different object, so a
    // guard that minted a fresh plugin per call would throw here. A package
    // splitting its file list in two — a plausible thing to want — should get
    // config, not a crash.
    const twice = [canonicalPrototypeChainGuard(['src/a/**/*.ts']), canonicalPrototypeChainGuard(FILES)];
    const messages = await lintFixture(PROTOTYPE_LOOKUP, twice);
    expect(rulesThatReported(messages)).toEqual([PROTOTYPE_RULE]);
  });
});
