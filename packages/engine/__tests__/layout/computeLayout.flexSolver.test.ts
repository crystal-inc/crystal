/**
 * First-principles audit of the auto-layout freeze-redistribute solver
 * (`computeLayout`, the fill-child min/max resolution).
 *
 * The solver's own doc-comment claims "standard flex min/max resolution".
 * The CSS §9.7 "Resolving Flexible Lengths" algorithm freezes only the
 * sign-matching violators each pass (min-violators when total violation is
 * positive, max-violators when negative). These tests preserve that behavior,
 * including mixed min/max constraints where conservation is easy to regress.
 *
 * The existing invariant test (`compute-layout-minmax.invariants.test.ts`)
 * only checks each child lands within its OWN [min,max] — it cannot catch this
 * because a regression can appear in the sum while every individual child
 * remains within its own range. This file adds the conservation view.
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
  // Sanity: a sign-uniform redistribution conserves available space.
  it('a single max-cap frees exactly its unused space to a free sibling (conserves)', () => {
    const children: LayoutChildInput[] = [
      { id: 'a', transform: t(10, 10), layoutChild: fill({ maxWidth: 100 }) },
      { id: 'b', transform: t(10, 10), layoutChild: fill({}) },
    ];
    const r = computeLayout(t(300, 50), hLayout, children);
    expect(r.get('a')!.width + r.get('b')!.width).toBe(300);
  });

  /**
   * Container inner = 100. Child A is a fill capped at maxWidth 30;
   * child B is a fill floored at minWidth 80. A feasible, non-overflowing
   * assignment exists: B claims its floor (80), leaving 20 for A (20 < 30, so
   * A is happy) → sum = 100, exactly filling the container.
   *
   * The correct answer is A=20, B=80. Freezing only the sign-matching
   * min-violator first leaves the remaining 20px for A.
   */
  it('does not over-allocate a max-capped fill when a min-floored sibling is present', () => {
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

  /**
   * Edge (a) — min floor forces overflow, mixed-sign co-violators, conserved.
   * Container inner = 60. A is a fill capped at 20 (max violator), B is a fill
   * floored at 80 (min violator) — both violate in the SAME pass, opposite
   * directions. B's floor alone (80) already exceeds the container, so the ONLY
   * honest assignment is B=80, A collapsed to 0 (a fill with no floor shrinks to
   * zero when no space remains). The §9.7 fix freezes only B this pass (net
   * violation +40 > 0), then A resolves to 0 with an empty pool → Σ = 80 (the
   * minimal overflow B's floor forces, nothing more).
   *
   * The old both-signs-at-once freeze pinned A at its cap 20 too → A=20, B=80,
   * Σ=100 — a spurious extra 20px of overflow on top of B's unavoidable floor.
   */
  it('honors a min floor that forces overflow without also over-allocating the max-capped sibling', () => {
    const children: LayoutChildInput[] = [
      { id: 'a', transform: t(10, 10), layoutChild: fill({ maxWidth: 20 }) },
      { id: 'b', transform: t(10, 10), layoutChild: fill({ minWidth: 80 }) },
    ];
    const r = computeLayout(t(60, 50), hLayout, children);
    expect(r.get('a')!.width).toBe(0);
    expect(r.get('b')!.width).toBe(80);
    // Only B's floor forces the overflow; A adds nothing to it.
    expect(r.get('a')!.width + r.get('b')!.width).toBe(80);
  });

  /**
   * Edge (b) — two max-capped fills whose caps leave slack (all-same-sign).
   * Container inner = 300, both fills capped at 50. The proportional split wants
   * 150 each; both are max violators (net violation −200 < 0), so both freeze at
   * 50 the first pass. The freed 200px has no flexible item left to absorb it, so
   * the fills stay at their caps and the slack is empty space the primary-axis
   * alignment handles — sizes must NOT balloon to fill the container.
   */
  it('leaves both max-capped fills at their caps when the freed space has no taker', () => {
    const children: LayoutChildInput[] = [
      { id: 'a', transform: t(10, 10), layoutChild: fill({ maxWidth: 50 }) },
      { id: 'b', transform: t(10, 10), layoutChild: fill({ maxWidth: 50 }) },
    ];
    const r = computeLayout(t(300, 50), hLayout, children);
    expect(r.get('a')!.width).toBe(50);
    expect(r.get('b')!.width).toBe(50);
    expect(r.get('a')!.width + r.get('b')!.width).toBe(100);
  });

  /**
   * Edge (c) — exact-cancel: one item's +violation equals another's −violation.
   * Container inner = 100. A capped at 30 (proposed 50 → −20), B floored at 70
   * (proposed 50 → +20). Net violation = 0 → the §9.7 "freeze ALL at clamped"
   * branch runs, pinning A=30 and B=70 in one pass → Σ = 100, conserved exactly.
   */
  it('conserves when the min and max violations exactly cancel (total violation zero)', () => {
    const children: LayoutChildInput[] = [
      { id: 'a', transform: t(10, 10), layoutChild: fill({ maxWidth: 30 }) },
      { id: 'b', transform: t(10, 10), layoutChild: fill({ minWidth: 70 }) },
    ];
    const r = computeLayout(t(100, 50), hLayout, children);
    expect(r.get('a')!.width).toBe(30);
    expect(r.get('b')!.width).toBe(70);
    expect(r.get('a')!.width + r.get('b')!.width).toBe(100);
  });
});
