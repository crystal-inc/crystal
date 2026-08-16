import { describe, expect, it } from 'vitest';
import { subsumesTokenType } from '../../src/tokens/typeCompatibility';
import { DIMENSION_SUBTYPES } from '../../src/variables/helpers';

/**
 * The whole reason this relation exists is the `number` umbrella: a slot that
 * expects `number` accepts a reference to any Token that resolves to a bare
 * number. The removed create-funnel used the same table for a second purpose;
 * this is the half that decides whether a reference is valid.
 */
describe('subsumesTokenType', () => {
  it.each([...DIMENSION_SUBTYPES, 'opacity'])(
    'number subsumes %s',
    (specific) => {
      expect(subsumesTokenType('number', specific)).toBe(true);
    },
  );

  it.each(['color', 'boolean', 'string', 'typography', 'boxShadow', 'border'])(
    'number does not subsume %s',
    (specific) => {
      expect(subsumesTokenType('number', specific)).toBe(false);
    },
  );

  it('is not reflexive — callers check exact equality first', () => {
    expect(subsumesTokenType('number', 'number')).toBe(false);
    expect(subsumesTokenType('sizing', 'sizing')).toBe(false);
  });

  it('does not run the other way, and has no second umbrella', () => {
    expect(subsumesTokenType('sizing', 'number')).toBe(false);
    expect(subsumesTokenType('sizing', 'spacing')).toBe(false);
    // `dimension` is a concrete type here, not an umbrella over its siblings.
    expect(subsumesTokenType('dimension', 'fontSize')).toBe(false);
  });

  it('answers false for a type it has never heard of', () => {
    expect(subsumesTokenType('not-a-type', 'sizing')).toBe(false);
    expect(subsumesTokenType('number', 'not-a-type')).toBe(false);
  });
});
