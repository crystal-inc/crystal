/**
 * There is ONE advanced surface, and it is hosted ONE way — inside the floating
 * `TokensManager` dialog (spec §10.5).
 *
 * `variant` was the seam that let the workbench be two surfaces wearing one
 * name, and a second configuration reads as supported whether or not anyone
 * calls it. Its ABSENCE is the guarantee, and a type is the only place that
 * claim is expressible: no runtime test can observe a prop nobody passes.
 *
 * `toolbarEnd` is deliberately not that. A host filling a chrome slot does not
 * make the surface branch — the workbench renders whatever it is handed and
 * never learns that hosts differ. Pinning the parameter's EXACT shape keeps
 * both halves honest at once: the slot is allowed, and anything else — a
 * `variant` above all — is not.
 */
import type { ReactNode } from 'react';
import { describe, expectTypeOf, it } from 'vitest';
import { TokensWorkbench } from '@/features/tokens/manager/components/TokensWorkbench';

describe('TokensWorkbench', () => {
  it('takes a host chrome slot and nothing else, so it still has one host', () => {
    expectTypeOf(TokensWorkbench).parameters.toEqualTypeOf<
      [{ toolbarEnd?: ReactNode }]
    >();
  });
});
