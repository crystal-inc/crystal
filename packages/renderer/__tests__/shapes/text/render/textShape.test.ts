import { describe, it } from 'vitest';

/**
 * TextShape recompute + cleanup unit-test placeholders.
 *
 * The orchestration we want to pin (concurrent-recompute preemption and
 * onDestroy-after-recompute cleanup) crosses TextShape → engine context →
 * TextAtlasService → CanvasKit → BaseShape, plus real Y.XmlFragment input
 * for `layoutTextDoc`. Mocking the full chain runs well past the ~200-line
 * threshold past which the unit-test boundary is the wrong tool — at that
 * size the test becomes a fixture-maintenance liability without catching
 * regressions a real engine integration would also catch.
 *
 * Coverage source of truth for these flows is the Playwright suite
 * (`apps/web/e2e/text-*`), which exercises the same code paths with a real
 * CanvasEngine + real CanvasKit + real Yjs doc.
 *
 * Tracked as a deferred follow-up in `textShape.ts` alongside the other
 * "could land in a follow-on PR" items.
 */
describe('TextShape', () => {
  it.skip('recompute preemption: stale build does not commit sprites — needs full engine mock', () => {
    // Intended assertion: two concurrent recompute() calls — only the second
    // call's sprites end up on `textContainer`. The first call's sprites are
    // destroyed mid-build when its `myToken !== this.recomputeToken` check
    // fires.
  });

  it.skip('onDestroy cleanup: in-flight recompute leaves nothing behind — needs full engine mock', () => {
    // Intended assertion: trigger recompute(), call destroy() while the
    // recompute is still awaiting Skia, then verify `currentSprites` is
    // empty and `textContainer.children.length` is 0.
  });
});
