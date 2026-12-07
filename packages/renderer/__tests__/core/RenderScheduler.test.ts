import { describe, expect, it } from 'vitest';
import { RenderScheduler } from '../../src/core/RenderScheduler';

describe('RenderScheduler', () => {
  it('sleeps until dirty work is present and only re-arms for pending work', () => {
    const scheduler = new RenderScheduler();
    expect(scheduler.shouldRun(true, false)).toBe(false);
    expect(scheduler.shouldKeepLooping(false)).toBe(false);
    expect(scheduler.shouldRun(false, false)).toBe(true);
    expect(scheduler.shouldRun(true, true)).toBe(true);
    expect(scheduler.shouldKeepLooping(true)).toBe(true);
    expect(scheduler.shouldKeepLooping(false)).toBe(false);
  });

  it('consumes a one-shot render and retains a new request arriving during it', () => {
    const scheduler = new RenderScheduler();
    scheduler.invalidate();
    expect(scheduler.needsRender).toBe(true);
    expect(scheduler.shouldRun(true, false)).toBe(true);
    scheduler.consumeRender();
    expect(scheduler.needsRender).toBe(false);
    expect(scheduler.shouldKeepLooping(true)).toBe(true);
    expect(scheduler.shouldKeepLooping(false)).toBe(false);

    scheduler.invalidate();
    expect(scheduler.shouldKeepLooping(false)).toBe(true);
    expect(scheduler.shouldRun(true, false)).toBe(true);
    scheduler.consumeRender();
    expect(scheduler.shouldKeepLooping(false)).toBe(false);
  });

  it('keeps painting until the last distinct animation finishes', () => {
    const scheduler = new RenderScheduler();
    const first = Symbol('blink');
    const second = 'second';
    scheduler.addAnimation(first);
    expect(scheduler.shouldRun(true, false)).toBe(true);
    expect(scheduler.shouldKeepLooping(false)).toBe(true);

    scheduler.addAnimation(first);
    scheduler.addAnimation(second);
    scheduler.removeAnimation(first);
    expect(scheduler.shouldKeepLooping(false)).toBe(true);
    expect(scheduler.shouldRun(true, false)).toBe(true);
    scheduler.removeAnimation(second);
    expect(scheduler.shouldRun(true, false)).toBe(false);
    expect(scheduler.shouldKeepLooping(false)).toBe(false);
  });
});
