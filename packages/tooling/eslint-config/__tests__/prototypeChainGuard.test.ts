/**
 * The prototype-chain guard, held to the boundary its corpus states.
 *
 * The rule was load-bearing for a defect class that had recurred seven times
 * before it had a single test, which is how its docblock came to describe a
 * selector nobody had written. These are that test.
 */

import { describe, expect, it } from 'vitest';
import {
  canonicalPrototypeChainGuard,
  PROTOTYPE_CHAIN_GUARD_NAMESPACE,
} from '../prototype-chain-guard.js';
import { restrictedSyntaxRuleId } from '../restricted-syntax.js';
import { CAUGHT, MISSED } from './_prototypeChainCorpus.js';
import { lintFixture, rulesThatReported } from './_lintFixture.js';

const RULE = restrictedSyntaxRuleId(PROTOTYPE_CHAIN_GUARD_NAMESPACE);
const GUARD = [canonicalPrototypeChainGuard(['src/**/*.ts'])];

const reportsFrom = async (code: string): Promise<string[]> =>
  (await lintFixture(code, GUARD)).filter((message) => message.ruleId === RULE).map((message) => message.message);

describe('the shapes the rule catches', () => {
  it.each(CAUGHT.map((entry) => [entry.name, entry.code] as const))('reports %s', async (_name, code) => {
    expect(await reportsFrom(code)).not.toEqual([]);
  });

  it('says the same thing every time it reports: prefer a `Map`', async () => {
    // The remedy's ORDER is the rule's one piece of advice, and it is the piece
    // the evidence supports — every table in these trees that has never had this
    // bug is already a `Map` or a `Set`, and `Object.hasOwn` fixes one line while
    // all seven recurrences happened at the next one. A message that stopped
    // saying it would still fail the build and would stop teaching anything.
    for (const entry of CAUGHT) {
      const messages = await reportsFrom(entry.code);
      expect(messages.every((message) => message.includes('`Map`')), entry.name).toBe(true);
    }
  });
});

describe('the shapes the rule does not catch, and the reason each is allowed to escape', () => {
  it.each(MISSED.map((entry) => [entry.name, entry.code] as const))('is silent about %s', async (_name, code) => {
    expect(await reportsFrom(code)).toEqual([]);
  });

  it('states a reason for every one of them', () => {
    // The corpus is the rule's documentation, so an entry without a reason is a
    // gap wearing the clothes of a decision. This is what makes moving a shape
    // from `CAUGHT` to `MISSED` cost somebody a sentence.
    for (const entry of MISSED) {
      expect(entry.reason, entry.name).toBeTruthy();
    }
    for (const entry of CAUGHT) {
      expect(entry.reason, entry.name).toBeUndefined();
    }
  });
});

describe('the guard is scoped to the files it is given', () => {
  it('is silent in a file outside its list', async () => {
    const defect = CAUGHT[0]!.code;
    const messages = await lintFixture(defect, GUARD, 'other/fixture.ts');
    expect(rulesThatReported(messages)).toEqual([]);
  });
});
