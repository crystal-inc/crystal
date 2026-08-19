/**
 * The COMPILE-TIME half of the alias-table guard.
 *
 * `_figmaChangeWords.ts` answers every member of Figma's `NodeChangeProperty`
 * union through `satisfies Record<NodeChangeProperty, …>`, so bumping
 * `@figma/plugin-typings` to a version with a new word stops it compiling until
 * somebody says what that word means. That is the half a runtime assertion
 * cannot cover: nothing at run time knows the union exists.
 *
 * It lives in its own `*.types.test.ts` because that is the suffix
 * `vitest.config.ts` typechecks — see `.oneagent/rules/testing-conventions.md`.
 * Importing the map is the whole test; the compiler does the work.
 */

import { describe, expectTypeOf, it } from 'vitest';
import { FIGMA_CHANGE_WORDS } from './_figmaChangeWords';
import type { SyncProperty } from '../../src/properties';

describe('figma\'s change vocabulary is answered in full', () => {
  it('answers every word with a carried property, a structural move, or nothing', () => {
    // The `satisfies` in the fixture is the guard. This pins what the answers
    // may BE, so a future edit cannot widen them to an arbitrary string.
    expectTypeOf(FIGMA_CHANGE_WORDS).toExtend<Record<string, SyncProperty | 'structural' | null>>();
  });

  it('answers the five words that were missing, and the one figma misspells', () => {
    expectTypeOf(FIGMA_CHANGE_WORDS.strokeCap).toEqualTypeOf<'strokes'>();
    expectTypeOf(FIGMA_CHANGE_WORDS.stokeTopWeight).toEqualTypeOf<'strokes'>();
    expectTypeOf(FIGMA_CHANGE_WORDS.strokeBottomWeight).toEqualTypeOf<'strokes'>();
    expectTypeOf(FIGMA_CHANGE_WORDS.strokeLeftWeight).toEqualTypeOf<'strokes'>();
    expectTypeOf(FIGMA_CHANGE_WORDS.strokeRightWeight).toEqualTypeOf<'strokes'>();
  });
});
