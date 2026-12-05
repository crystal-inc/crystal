import { afterEach, describe, expect, it, vi } from 'vitest';
import { LANDING_WRITE_SLICES } from '@/features/editor/core/operations/landing/landingWriteSlices';

/** A page whose frames never come, as in a hidden tab or a hidden WebView. */
function stubPage(visibilityState: 'visible' | 'hidden') {
  const target = new EventTarget();
  const page = Object.assign(target, { visibilityState });
  vi.stubGlobal('document', page);
  vi.stubGlobal('requestAnimationFrame', () => 0);
  return {
    hide() {
      page.visibilityState = 'hidden';
      target.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

const settles = (promise: Promise<unknown>) =>
  Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 50)),
  ]);

describe('LANDING_WRITE_SLICES', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('yields to a task while the page is hidden', async () => {
    stubPage('hidden');
    expect(await settles(LANDING_WRITE_SLICES.yield())).toBe(true);
  });

  it('stops waiting for a frame once the page is hidden', async () => {
    const page = stubPage('visible');
    const yielded = LANDING_WRITE_SLICES.yield();
    page.hide();
    expect(await settles(yielded)).toBe(true);
  });

  it('waits for the next frame while the page is visible', async () => {
    stubPage('visible');
    expect(await settles(LANDING_WRITE_SLICES.yield())).toBe(false);
  });
});
