/**
 * First-principles audit of the auto-layout freeze-redistribute solver
 * (`computeLayout`, the fill-child min/max resolution).
 *
 * The solver's own doc-comment claims "standard flex min/max resolution".
 * The CSS §9.7 "Resolving Flexible Lengths" algorithm freezes only the
 * SIGN-matching violators each pass (min-violators when total violation is
 * positive, max-violators when negative). The current implementation freezes
 * ALL violators in a single pass, which OVER-ALLOCATES a max-capped fill child
 * when a min-floored sibling is present in the same pass — the total content
 * then overflows the container even though a feasible non-overflowing
 * assignment exists.
 *
 * The existing invariant test (`compute-layout-minmax.invariants.test.ts`)
 * only checks each child lands within its OWN [min,max] — it cannot catch this
 * because the bug is in the SUM, not any single child. This file adds the
 * conservation view.
 */
import { describe, it, expect } from 'vitest';
import { computeLayout, type LayoutChildInput } from '../../src/layout/computeLayout';
import type { LayoutConfig, LayoutChildConfig } from '../../src/layout/types';
import type { TransformComponent } from '../../src/nodes/types';

const t = (w: number, h: number): TransformComponent => ({ x: 0, y: 0, width: w, height: h, rotation: 0 });
const hLayout: LayoutConfig = {
  mode: 'horizontal', primaryAxisAlign: 'min', crossAxisAlign: 'min',
  paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0, gap: 0,
  itemReverseZIndex: false, widthSizing: 'fixed', heightSizing: 'fixed',
};
const fill = (o: Partial<LayoutChildConfig>): LayoutChildConfig => ({
  sizingAlongPrimary: 'fill', sizingAlongCross: 'fixed', isAbsolute: false, ...o,
});

describe('computeLayout freeze-redistribute — conservation', () => {
  // Sanity: the sign-uniform cases the existing example tests already cover
  // DO conserve — this test only fails on the mixed-sign pass below.
  it('a single max-cap frees exactly its unused space to a free sibling (conserves)', () => {
    const children: LayoutChildInput[] = [
      { id: 'a', transform: t(10, 10), layoutChild: fill({ maxWidth: 100 }) },
      { id: 'b', transform: t(10, 10), layoutChild: fill({}) },
    ];
    const r = computeLayout(t(300, 50), hLayout, children);
    expect(r.get('a')!.width + r.get('b')!.width).toBe(300);
  });

  /**
   * FIXME(masked-bug): reveals a REAL code bug in the freeze-redistribute
   * solver. Container inner = 100. Child A is a fill capped at maxWidth 30;
   * child B is a fill floored at minWidth 80. A feasible, non-overflowing
   * assignment exists: B claims its floor (80), leaving 20 for A (20 < 30, so
   * A is happy) → sum = 100, exactly filling the container.
   *
   * The CSS-correct answer is A=20, B=80. The current solver freezes BOTH the
   * max-violator (A→30) and the min-violator (B→80) in the same pass, yielding
   * A=30, B=80 → sum = 110, a 10px overflow of the container for no reason.
   *
   * Marked `it.fails` so the suite stays green while flagging the bug: when the
   * solver is fixed to freeze only sign-matching violators per pass, this test
   * will start PASSING and `it.fails` will go red — the signal to flip it back
   * to `it(...)`.
   */
  it.fails('does not over-allocate a max-capped fill when a min-floored sibling is present', () => {
    const children: LayoutChildInput[] = [
      { id: 'a', transform: t(10, 10), layoutChild: fill({ maxWidth: 30 }) },
      { id: 'b', transform: t(10, 10), layoutChild: fill({ minWidth: 80 }) },
    ];
    const r = computeLayout(t(100, 50), hLayout, children);
    expect(r.get('a')!.width).toBe(20);
    expect(r.get('b')!.width).toBe(80);
    // Conservation: nothing forces overflow (Σmin = 80 ≤ 100), so the content
    // must not exceed the container.
    expect(r.get('a')!.width + r.get('b')!.width).toBe(100);
  });
});
