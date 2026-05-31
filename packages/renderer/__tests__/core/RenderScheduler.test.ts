// packages/renderer/__tests__/core/RenderScheduler.test.ts
import { describe, it, expect } from 'vitest';
import { RenderScheduler } from '../../src/core/RenderScheduler';

describe('RenderScheduler', () => {
  it('starts idle — does not run, does not keep looping', () => {
    const s = new RenderScheduler();
    expect(s.shouldRun(true, false)).toBe(false);
    expect(s.shouldKeepLooping(false)).toBe(false);
  });

  it('invalidate → shouldRun true → consume → sleeps', () => {
    const s = new RenderScheduler();
    s.invalidate();
    expect(s.needsRender).toBe(true);
    expect(s.shouldRun(true, false)).toBe(true);

    s.consumeRender();
    expect(s.needsRender).toBe(false);
    // Nothing else queued → goes back to sleep.
    expect(s.shouldKeepLooping(false)).toBe(false);
  });

  it('runs when the dirty flags are non-empty even without an explicit invalidate', () => {
    const s = new RenderScheduler();
    expect(s.shouldRun(false, false)).toBe(true);
  });

  it('runs when the tracker has pending work even with empty flushed flags', () => {
    const s = new RenderScheduler();
    expect(s.shouldRun(true, true)).toBe(true);
  });

  describe('animations', () => {
    it('keeps looping while an animation is active', () => {
      const s = new RenderScheduler();
      const token = Symbol('blink');
      s.addAnimation(token);
      // No invalidate, no dirty, no pending — animation alone keeps it alive.
      expect(s.shouldRun(true, false)).toBe(true);
      expect(s.shouldKeepLooping(false)).toBe(true);

      s.removeAnimation(token);
      expect(s.shouldRun(true, false)).toBe(false);
      expect(s.shouldKeepLooping(false)).toBe(false);
    });

    it('dedupes the same token and tracks distinct tokens independently', () => {
      const s = new RenderScheduler();
      const a = Symbol('a');
      const b = 'b';
      s.addAnimation(a);
      s.addAnimation(a); // idempotent
      s.addAnimation(b);
      expect(s.shouldKeepLooping(false)).toBe(true);

      s.removeAnimation(a);
      // b still active.
      expect(s.shouldKeepLooping(false)).toBe(true);

      s.removeAnimation(b);
      expect(s.shouldKeepLooping(false)).toBe(false);
    });
  });

  it('mid-render invalidation re-arms: invalidate AFTER consume keeps it looping', () => {
    const s = new RenderScheduler();
    s.invalidate();
    expect(s.shouldRun(true, false)).toBe(true);

    // Mirror the frame ordering: consume BEFORE running the render work.
    s.consumeRender();
    // A change arrives while the render is executing.
    s.invalidate();

    // The loop must re-arm to paint the new state next frame.
    expect(s.shouldKeepLooping(false)).toBe(true);
  });

  it('trackerHasPending keeps the loop alive for a markAll fired during a frame', () => {
    const s = new RenderScheduler();
    s.invalidate();
    s.consumeRender();
    // No new invalidate, but the tracker has queued work (e.g. LOD markAll
    // during systems.update, after flush).
    expect(s.shouldKeepLooping(true)).toBe(true);
    // Once that work is drained, it sleeps.
    expect(s.shouldKeepLooping(false)).toBe(false);
  });
});
