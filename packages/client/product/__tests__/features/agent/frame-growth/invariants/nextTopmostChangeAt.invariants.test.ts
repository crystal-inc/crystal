import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { boundsFromPoints } from '@repo/engine/geometry';
import { createFrameGrowthAnimation } from '@/features/agent/ui/frame-growth/FrameGrowthAnimation';
import { nextTopmostChangeAt } from '@/features/agent/ui/frame-growth/nextTopmostChangeAt';
import {
  interpolateCanvasQuad,
  type CanvasQuad,
} from '@/features/agent/ui/agentCanvasGeometry';

const quad = fc
  .record({
    x: fc.integer({ min: -200, max: 200 }),
    y: fc.integer({ min: -200, max: 200 }),
    w: fc.integer({ min: 10, max: 300 }),
    h: fc.integer({ min: 10, max: 300 }),
    turn: fc.oneof(
      fc.constant(0),
      fc.constant(Math.PI),
      fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
    ),
  })
  .map(({ x, y, w, h, turn }): CanvasQuad => {
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const at = (dx: number, dy: number) => ({
      x: x + dx * c - dy * s,
      y: y + dx * s + dy * c,
    });
    return [at(0, 0), at(w, 0), at(w, h), at(0, h)];
  });
const board = fc.record({
  quad,
  growth: fc.option(
    fc.record({
      from: fc.integer({ min: 0, max: 400 }),
      to: fc.integer({ min: 1, max: 400 }),
      start: fc.integer({ min: 0, max: 200 }),
    }),
    { nil: undefined },
  ),
});

// The presentation's ranking: clipped quads sorted by top, then left. Rounding-level
// differences between identical boards are ties, as the solver treats them.
const order = (a: number, b: number) => (Math.abs(a - b) <= 1e-9 ? 0 : a - b);
const topmost = (
  boards: readonly { id: string; quad: CanvasQuad }[],
  fraction: (id: string) => number,
) =>
  boards
    .map(({ id, quad: q }) => {
      const f = fraction(id);
      const grown =
        f < 1 ? interpolateCanvasQuad([q[0], q[1], q[1], q[0]], q, f) : q;
      return { id, ...boundsFromPoints(grown) };
    })
    .sort((a, b) => order(a.y, b.y) || order(a.x, b.x))[0]!.id;

it.prop(
  [
    fc.array(board, { minLength: 2, maxLength: 5 }),
    fc.integer({ min: 0, max: 250 }),
  ],
  { numRuns: 300 },
)(
  'finds the first change of the topmost board within half a millisecond of dense sampling',
  (specs, offset) => {
    // Growth is only ever accepted at the presentation's current time.
    const now =
      Math.max(0, ...specs.map((spec) => spec.growth?.start ?? 0)) + offset;
    const growth = createFrameGrowthAnimation();
    const boards = specs.map((spec, i) => ({ id: `b${i}`, quad: spec.quad }));
    const starts = specs.flatMap((spec, i) =>
      spec.growth ? [{ ...spec.growth, id: `b${i}` }] : [],
    );
    for (const g of [...starts].sort((a, b) => a.start - b.start))
      growth.accept(
        [{ nodeId: g.id, ancestorIds: [], fromHeight: g.from, toHeight: g.to }],
        [],
        g.start,
      );
    const at = (t: number) => topmost(boards, (id) => growth.fraction(id, t));
    const leader = at(now);
    const analytic = nextTopmostChangeAt(
      boards,
      leader,
      growth.fractionCurve,
      now,
    );
    let sampled = Infinity;
    for (let t = now; t <= now + 700; t += 0.05)
      if (at(t) !== leader) {
        sampled = t;
        break;
      }
    if (sampled === Infinity) expect(analytic).toBe(Infinity);
    else expect(Math.abs(analytic - sampled)).toBeLessThanOrEqual(0.5);
  },
);

it.prop([fc.integer({ min: 1, max: 300 }), fc.integer({ min: 0, max: 300 })])(
  'publishes the exact curve behind fraction, and none when a frame shrinks',
  (to, from) => {
    const growth = createFrameGrowthAnimation();
    growth.accept(
      [{ nodeId: 'a', ancestorIds: [], fromHeight: from, toHeight: to }],
      [],
      10,
    );
    const curve = growth.fractionCurve('a');
    if (from >= to) {
      expect(curve).toBeNull();
      return;
    }
    for (const t of [10, 50, 160, 309, 310, 400]) {
      const tau = Math.min(t, curve!.end) - curve!.start;
      const value =
        t >= curve!.end
          ? 1
          : curve!.coefficients.reduceRight((sum, c) => sum * tau + c, 0);
      expect(value).toBeCloseTo(growth.fraction('a', t), 10);
    }
  },
);
