import '@/styles/index.css';
import { createElement, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { PictureInPictureFrame } from '@/shared/picture-in-picture/PictureInPictureFrame';
import { browserOverlayRegions } from '@/features/editor/ui/editor/components/browserOverlayRegions';
import { useBrowserSurface } from '@/features/editor/ui/editor/components/useBrowserSurface';
import type { BrowserSession } from '@/platform/BrowserHost';

function preview(children: ReactNode, floating = true) {
  return createElement(
    PictureInPictureFrame,
    {
      'data-app-pip': '',
      'aria-label': 'App preview',
      application: { x: 0, y: 0, width: 1000, height: 800 },
      rect: { x: 200, y: 100, width: 300, height: 200 },
      floating,
      locked: false,
      hidden: false,
      tucked: null,
      sliding: false,
      onMove() {},
      onResize() {},
      onPark() {},
      onMoveHandle() {},
      onDropHandle() {},
      onReveal() {},
    },
    children,
  );
}

it.each([false, true])(
  'keeps the PiP shadow and projects its optional border above its own native browser (dark=%s)',
  (dark) => {
    const container = document.createElement('div');
    container.className = dark ? 'dark' : '';
    container.style.cssText = 'position:fixed;inset:0';
    document.body.append(container);
    const root = createRoot(container);
    const render = (floating: boolean) =>
      preview(createElement('div', { 'data-browser-surface': '' }), floating);
    try {
      flushSync(() => root.render(render(true)));
      const pip = container.querySelector<HTMLElement>('[data-app-pip]')!;
      const surface = pip.querySelector<HTMLElement>('[data-browser-surface]')!;
      const bounds = pip.getBoundingClientRect();
      expect(bounds.width).toBe(300);
      expect(bounds.height).toBe(200);
      expect(getComputedStyle(pip).boxShadow).not.toBe('none');
      const border = getComputedStyle(pip, '::after');
      expect(border.borderTopWidth).toBe(dark ? '1px' : '0px');
      const [region] = browserOverlayRegions(surface, bounds, () => {});
      expect(region).toMatchObject({
        kind: 'backdrop',
        color: [0, 0, 0, 0],
        width: 300,
        height: 200,
      });
      if (dark) {
        expect(region?.border?.width).toBe(1);
        expect(region?.border?.color.slice(0, 3)).toEqual([1, 1, 1]);
        expect(region?.border?.color[3]).toBeCloseTo(0.1, 2);
      } else expect(region?.border).toBeUndefined();

      flushSync(() => root.render(render(false)));
      expect(getComputedStyle(pip, '::after').borderTopWidth).toBe('0px');
      expect(
        browserOverlayRegions(surface, bounds, () => {})[0]?.border,
      ).toBeUndefined();
    } finally {
      flushSync(() => root.unmount());
      container.remove();
    }
  },
);

it('updates the native edge when the application root changes theme', async () => {
  const wasDark = document.documentElement.classList.contains('dark');
  document.documentElement.classList.remove('dark');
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
      style: { width: '100%', height: '100%' },
    });
  }
  const container = document.body.appendChild(document.createElement('div'));
  container.style.cssText = 'position:fixed;inset:0';
  const root = createRoot(container);
  try {
    flushSync(() => root.render(preview(createElement(Surface))));
    await vi.waitFor(() => expect(updateView).toHaveBeenCalled());
    const edge = () => updateView.mock.lastCall?.[2]?.[0]?.border;
    expect(edge()).toBeUndefined();
    document.documentElement.classList.add('dark');
    await vi.waitFor(() => expect(edge()?.width).toBe(1));
    document.documentElement.classList.remove('dark');
    await vi.waitFor(() => expect(edge()).toBeUndefined());
  } finally {
    flushSync(() => root.unmount());
    container.remove();
    document.documentElement.classList.toggle('dark', wasDark);
  }
});
