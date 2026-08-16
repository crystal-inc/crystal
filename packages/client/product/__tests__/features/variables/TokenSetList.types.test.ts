/**
 * §10.2 wants the same Set actions on the basic panel and the advanced
 * manager. `TokenSetList` used to take a `renderRowMenu` render-prop so each
 * surface could supply its own — and they promptly drifted, in opposite
 * directions, which is what `TokenSetRowMenu` was extracted to end.
 *
 * Leaving the render-prop behind would leave the drift POSSIBLE again: a seam
 * whose two callers now pass the same body reads as a supported configuration,
 * the same way the workbench's callerless `variant: 'dialog'` did. The list
 * renders the shared menu itself now, and this pins that at compile time —
 * where "no caller may substitute a different menu" is the only place it is
 * expressible.
 */
import { describe, expectTypeOf, it } from 'vitest';
import { TokenSetList } from '@/features/variables/shared/components/TokenSetList';

type TokenSetListProps = Parameters<typeof TokenSetList>[0];

describe('TokenSetList', () => {
  it('owns its row menu rather than taking one', () => {
    expectTypeOf<TokenSetListProps>().not.toHaveProperty('renderRowMenu');
  });

  it('reports the Set a duplicate created, so a surface can select it', () => {
    expectTypeOf<TokenSetListProps>().toHaveProperty('onDuplicated');
  });
});
