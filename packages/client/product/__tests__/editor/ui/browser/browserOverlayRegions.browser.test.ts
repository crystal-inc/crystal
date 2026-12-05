import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { browserOverlayRegions } from '@/features/editor/ui/editor/components/browserOverlayRegions';
import { useBrowserSurface } from '@/features/editor/ui/editor/components/useBrowserSurface';
import type { BrowserSession } from '@/platform/BrowserHost';

afterEach(() => document.body.replaceChildren());

it('transmits both canvas shadows to the native browser using the current theme colors', () => {
  const surface = document.createElement('div');
  const pip = document.createElement('div');
  pip.dataset.canvasPip = '';
  pip.style.cssText =
    'position:fixed;left:200px;top:100px;width:300px;height:200px;border-radius:12px;pointer-events:auto;--app-work-surface-shadow-tight:rgba(0,0,0,0.05);--app-work-surface-shadow-ambient:rgba(0,0,0,0.045)';
  document.body.append(surface, pip);
  const [region] = browserOverlayRegions(
    surface,
    new DOMRect(0, 0, 1000, 800),
    () => {},
  );
  expect(region).toMatchObject({
    kind: 'cutout',
    interactive: true,
    x: 200,
    y: 100,
    width: 300,
    height: 200,
    radius: 12,
  });
  expect(region?.shadows?.map((shadow) => shadow.blur)).toEqual([2, 16]);
  expect(region?.shadows?.[0]?.color[3]).toBeCloseTo(0.05, 2);
  expect(region?.shadows?.[1]?.color[3]).toBeCloseTo(0.045, 2);
});

it('cuts out the restore handle when its CSS animation makes it visible', async () => {
  const updateView = vi.fn<BrowserSession['updateView']>(async () => {});
  const session: BrowserSession = {
    readiness: Promise.resolve(),
    getSnapshot: () => ({
      url: 'https://example.com/',
      title: 'Example',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: null,
      errorUrl: null,
      notice: null,
      focused: false,
      profilePersistent: false,
      documentId: 1,
      picking: false,
      selection: null,
    }),
    subscribe: () => () => {},
    navigate: async () => {},
    back: async () => {},
    forward: async () => {},
    reload: async () => {},
    stop: async () => {},
    focus: async () => {},
    updateView,
    close: async () => {},
  };
  function Surface() {
    const { surfaceRef } = useBrowserSurface(session);
    return createElement('div', {
      ref: surfaceRef,
      style: { position: 'fixed', inset: 0 },
    });
  }
  const root = document.body.appendChild(document.createElement('div'));
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent =
    '@keyframes restore-handle-test { from { visibility: hidden; opacity: 0 } to { visibility: visible; opacity: 1 } }';
  const handle = document.body.appendChild(document.createElement('button'));
  handle.dataset.pipRestoreHandle = '';
  handle.style.cssText =
    'position:fixed;left:0;top:100px;width:24px;height:60px;animation:restore-handle-test 100ms 100ms both paused';
  const mounted = createRoot(root);
  try {
    mounted.render(createElement(Surface));
    await vi.waitFor(() => expect(updateView.mock.lastCall?.[2]).toEqual([]));
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    expect(getComputedStyle(handle).visibility).toBe('hidden');

    // Let the CSS animation run without mutating the DOM.
    const finished = new Promise((resolve) =>
      handle.addEventListener('animationend', resolve, { once: true }),
    );
    handle.getAnimations()[0]!.play();
    await finished;
    expect(getComputedStyle(handle).visibility).toBe('visible');
    await vi.waitFor(() =>
      expect(updateView.mock.lastCall?.[2]).toMatchObject([
        {
          kind: 'cutout',
          interactive: true,
          x: 0,
          y: 100,
          width: 24,
          height: 60,
        },
      ]),
    );
  } finally {
    mounted.unmount();
    style.remove();
  }
});
