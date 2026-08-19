/**
 * The RUNTIME half of the guard that keeps `CARRIED_PROPERTY_ALIASES` from
 * being a hand-kept second list.
 *
 * `_figmaChangeWords.ts` holds the derivation — every member of Figma's
 * `NodeChangeProperty` union, answered — and its own `satisfies` is what stops
 * compiling when the typings gain a word (run under `vitest` by
 * `carriedPropertyAliases.types.test.ts`, this file's types-only sibling).
 *
 * What is left is comparing that answer against the shipped table in BOTH
 * directions: a word that means something and is missing fails here, and a word
 * that means nothing and is present fails here too.
 *
 * The five gaps this was written after — `strokeCap` and the four per-side
 * stroke weights, one of them carrying figma's own typo — would each have
 * failed the first case below.
 */

import { describe, expect, it } from 'vitest';
import { CARRIED_PROPERTY_ALIASES, STRUCTURAL_ALIASES } from '../../src/observe/carriedPropertyAliases';
import { SYNC_PROPERTIES } from '../../src/properties';
import { FIGMA_CHANGE_WORDS, NOT_FIGMA_STRUCTURAL, NOT_FIGMA_WORDS } from './_figmaChangeWords';

/** Every word figma announces that names a property this side can report. */
const carriedWords = Object.entries(FIGMA_CHANGE_WORDS).flatMap(([word, property]) =>
  property === null || property === 'structural' ? [] : [[word, property] as const],
);

describe("the alias table against figma's own vocabulary", () => {
  it('carries every announced word that names a property the neutral model holds', () => {
    expect(carriedWords.filter(([word]) => CARRIED_PROPERTY_ALIASES[word] === undefined)).toEqual([]);
  });

  it('names each of them as the SAME property this side reports it under', () => {
    // A word mapped to the wrong property reads the node and compares the wrong
    // value, which is a silence that looks exactly like agreement.
    const wrong = carriedWords.filter(([word, property]) => CARRIED_PROPERTY_ALIASES[word] !== property);

    expect(wrong).toEqual([]);
  });

  it('answers a structural word structurally rather than as a value', () => {
    for (const [word, property] of Object.entries(FIGMA_CHANGE_WORDS)) {
      if (property !== 'structural') continue;
      expect(STRUCTURAL_ALIASES.has(word)).toBe(true);
      expect(CARRIED_PROPERTY_ALIASES[word]).toBeUndefined();
    }
  });

  it('does not claim a word figma announces about something sync does not carry', () => {
    const spurious = Object.entries(FIGMA_CHANGE_WORDS)
      .filter(([word, property]) => property === null && CARRIED_PROPERTY_ALIASES[word] !== undefined)
      .map(([word]) => word);

    expect(spurious).toEqual([]);
  });

  it('declares every table entry that is not a figma word at all', () => {
    const figma = new Set(Object.keys(FIGMA_CHANGE_WORDS));
    const undeclared = Object.keys(CARRIED_PROPERTY_ALIASES).filter(
      (word) => !figma.has(word) && !NOT_FIGMA_WORDS.includes(word),
    );
    const undeclaredStructural = [...STRUCTURAL_ALIASES].filter(
      (word) => !figma.has(word) && !NOT_FIGMA_STRUCTURAL.includes(word),
    );

    expect(undeclared).toEqual([]);
    expect(undeclaredStructural).toEqual([]);
  });

  it('maps every alias to a property the neutral model actually has', () => {
    for (const property of Object.values(CARRIED_PROPERTY_ALIASES)) {
      expect(SYNC_PROPERTIES).toContain(property);
    }
  });
});
