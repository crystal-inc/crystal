import { describe, it, expect } from 'vitest';
import {
  resolveRenderFonts,
  type CodepointCoveredCheck,
  type FallbackResolver,
} from '../../../../src/shapes/text/fonts/resolveRenderFonts';

// Codepoints used in the fixtures.
const H = 0x48; // Latin
const PI = 0x41f; // Cyrillic П
const XI = 0x39e; // Greek Ξ

// Coverage stub: Lobster covers Latin + Cyrillic but NOT Greek; Inter covers
// everything we throw at it (mirrors the bundled-Inter universal fallback).
const coverage: CodepointCoveredCheck = (family, _weight, _italic, cp) => {
  if (family === 'Lobster') return cp === H || cp === PI;
  if (family === 'Inter') return true;
  return false;
};

// Fallback stub: everything Lobster can't cover routes to Inter (same weight).
const fallback: FallbackResolver = (_cp, weight, italic) => ({
  family: 'Inter',
  weight,
  italic,
});

function tupleKey(family: string, weight = 400, italic = false): string {
  return `${family}|${weight}|${italic ? 'italic' : 'normal'}`;
}

describe('resolveRenderFonts', () => {
  it('moves codepoints the marked font cannot cover to their fallback font', () => {
    // Lobster node containing Latin + Cyrillic + Greek. Greek → Inter.
    const input = new Map([[tupleKey('Lobster'), new Set([H, PI, XI])]]);
    const out = resolveRenderFonts(input, coverage, fallback);

    expect([...(out.get(tupleKey('Lobster')) ?? [])].sort((a, b) => a - b)).toEqual([H, PI]);
    expect([...(out.get(tupleKey('Inter')) ?? [])]).toEqual([XI]);
  });

  it('leaves a fully-covered marked font untouched', () => {
    const input = new Map([[tupleKey('Lobster'), new Set([H, PI])]]);
    const out = resolveRenderFonts(input, coverage, fallback);
    expect([...(out.get(tupleKey('Lobster')) ?? [])].sort((a, b) => a - b)).toEqual([H, PI]);
    expect(out.has(tupleKey('Inter'))).toBe(false);
  });

  it('keeps codepoints on the marked tuple when the fallback resolves to the same tuple', () => {
    // Inter-marked Greek: coverage stub says Inter covers it, so it stays —
    // but even if it didn't, a fallback resolving to Inter itself must not
    // create a spurious self-entry.
    const selfFallback: FallbackResolver = () => ({
      family: 'Inter',
      weight: 400,
      italic: false,
    });
    const notCovered: CodepointCoveredCheck = () => false;
    const input = new Map([[tupleKey('Inter'), new Set([XI])]]);
    const out = resolveRenderFonts(input, notCovered, selfFallback);
    expect([...(out.get(tupleKey('Inter')) ?? [])]).toEqual([XI]);
    expect(out.size).toBe(1);
  });

  it('keeps codepoints on the marked tuple when no fallback resolves', () => {
    const noFallback: FallbackResolver = () => null;
    const input = new Map([[tupleKey('Lobster'), new Set([XI])]]);
    const out = resolveRenderFonts(input, coverage, noFallback);
    expect([...(out.get(tupleKey('Lobster')) ?? [])]).toEqual([XI]);
  });

  it('merges fallback codepoints from multiple marked fonts into one fallback tuple', () => {
    const input = new Map([
      [tupleKey('Lobster'), new Set([XI])],
      [tupleKey('Pacifico'), new Set([XI])],
    ]);
    const out = resolveRenderFonts(input, coverage, fallback);
    expect([...(out.get(tupleKey('Inter')) ?? [])]).toEqual([XI]);
  });

  it('does not mutate the input map', () => {
    const lobsterSet = new Set([H, PI, XI]);
    const input = new Map([[tupleKey('Lobster'), lobsterSet]]);
    resolveRenderFonts(input, coverage, fallback);
    // Numeric sort: H(0x48) < XI(0x39e) < PI(0x41f).
    expect([...lobsterSet].sort((a, b) => a - b)).toEqual([H, XI, PI]);
    expect(input.size).toBe(1);
  });
});
