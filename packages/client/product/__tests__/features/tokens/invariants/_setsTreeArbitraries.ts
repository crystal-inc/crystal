import { fc } from '@fast-check/vitest';

/** Token Set names, some of them slash-nested, in an arbitrary cascade order. */
export const setNamesArb = (): fc.Arbitrary<readonly string[]> =>
  fc
    .array(
      fc
        .array(fc.stringMatching(/^[a-z][a-z0-9]{0,5}$/), {
          minLength: 1,
          maxLength: 3,
        })
        .map((segments) => segments.join('/')),
      { maxLength: 12 },
    )
    .map((names) => [...new Set(names)]);
