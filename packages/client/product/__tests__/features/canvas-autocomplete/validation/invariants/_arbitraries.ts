import fc from 'fast-check';

/** Text that is not a `.crystal` document, or only barely: the parser must never throw on it. */
export const junkTextArb: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 200 }),
  fc.stringMatching(
    /^(<[A-Za-z]{1,8}( [a-z]{1,5}=\{[0-9]{1,3}\})* ?\/?>\n?){0,6}$/,
  ),
  fc.constantFrom(
    '</Page>',
    '<Frame id="x">',
    '<Rect id="a" x={1',
    '```\n<Rect />',
    '<|cursor|>',
  ),
);
