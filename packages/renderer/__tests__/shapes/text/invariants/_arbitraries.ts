/**
 * Shared fast-check arbitraries for the engine-driven text selection helpers.
 *
 * Goal: generate text + layout combinations that exercise the selection /
 * caret / hit-test code paths without sneaking in inputs the helpers don't
 * have to handle (e.g. control characters, embedded NULs that the PM schema
 * itself rejects). The intent is to keep arbitraries close to what a real
 * editor would store while still hitting interesting edge cases.
 */
import { fc } from '@fast-check/vitest';

/**
 * Plain-text shape — ASCII letters + digits + space, length 1..50.
 * Long enough to expose multi-glyph indexing; short enough to keep the
 * shrunk counter-examples readable when an invariant fails.
 *
 * We avoid leading/trailing whitespace because `expandSelectionToWord`'s
 * UX-spec is more interesting around non-degenerate content, and pure
 * whitespace strings hit the all-whitespace branch repeatedly (covered by
 * named tests, not worth re-running 100 random cases for).
 */
export const arbAsciiText = fc
  .string({ minLength: 1, maxLength: 50 })
  .filter((s) => !/^\s*$/.test(s));

/** Short ASCII text — for tests where 50-char inputs are excessive. */
export const arbShortAsciiText = fc
  .string({ minLength: 1, maxLength: 20 })
  .filter((s) => !/^\s*$/.test(s));

/**
 * Bias toward strings containing word + non-word transitions so
 * `expandSelectionToWord`'s boundary scan gets non-trivial exercises.
 */
export const arbMixedText = fc.oneof(
  arbAsciiText,
  fc
    .tuple(
      fc.string({ minLength: 1, maxLength: 10 }).filter((s) => /\w/.test(s)),
      fc.constantFrom(' ', '  ', '. ', ', ', ' - ', '! '),
      fc.string({ minLength: 1, maxLength: 10 }).filter((s) => /\w/.test(s)),
    )
    .map(([a, sep, b]) => `${a}${sep}${b}`),
);

/**
 * Finite, non-NaN floating-point coords. Bounded to keep arithmetic on
 * doubles deterministic — we don't care whether the helpers can take 1e300.
 * `fast-check` 4 expects 32-bit float bounds, so we round them through
 * `Math.fround` to avoid the "constraints.min must be a 32-bit float" error.
 */
export const arbFiniteCoord = fc.float({
  min: Math.fround(-1000),
  max: Math.fround(1000),
  noNaN: true,
  noDefaultInfinity: true,
});

/** Non-negative finite size. */
export const arbFiniteSize = fc.float({
  min: Math.fround(0),
  max: Math.fround(1000),
  noNaN: true,
  noDefaultInfinity: true,
});
