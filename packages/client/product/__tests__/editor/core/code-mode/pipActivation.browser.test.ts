import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { page, userEvent } from '@vitest/browser/context';
import { PictureInPictureFrame } from '@/shared/picture-in-picture/PictureInPictureFrame';
import { connectPipNavigation } from '@/features/editor/core/code-mode/pipNavigation';

it('switches the PiP after a captured pointer is released by the browser', async () => {
  const container = document.createElement('div');
  container.style.cssText = 'position:relative;width:800px;height:600px';
  const outside = document.createElement('button');
  outside.textContent = 'Outside PiP';
  document.body.append(outside, container);
  const root = createRoot(container);
  const activate = vi.fn();
  const lostCapture = vi.fn();
  const rect = { x: 40, y: 40, width: 300, height: 200 };
  let navigation: ReturnType<typeof connectPipNavigation> | undefined;
  const noop = () => {};
  const viewport = {
    subscribe: () => noop,
    getState: () => ({ x: 0, y: 0, scale: 1, setViewport: noop }),
  };
  try {
    flushSync(() =>
      root.render(
        createElement(
          PictureInPictureFrame,
          {
            rect,
            application: { x: 0, y: 0, width: 800, height: 600 },
            floating: true,
            locked: false,
            hidden: false,
            tucked: null,
            sliding: false,
            onDragStart: () => navigation?.startWindowDrag(rect),
            onMove: noop,
            onResize: noop,
            onPark: noop,
            onMoveHandle: noop,
            onDropHandle: noop,
            onReveal: noop,
            onClose: noop,
          },
          createElement(
            'button',
            {
              type: 'button',
              style: { position: 'absolute', inset: 0 },
              ref: (element: HTMLButtonElement | null) => {
                if (!element) return;
                navigation = connectPipNavigation(element, viewport);
                element.addEventListener('lostpointercapture', lostCapture);
                return () => {
                  navigation?.dispose();
                  element.removeEventListener(
                    'lostpointercapture',
                    lostCapture,
                  );
                };
              },
              onClick: (event: { detail: number }) => {
                if (navigation?.canActivateClick(event)) activate();
              },
            },
            'Show canvas',
          ),
        ),
      ),
    );
    const close = container.querySelector<HTMLElement>(
      '.picture-in-picture-close',
    )!;
    const visibility = () => getComputedStyle(close).visibility;
    expect(visibility()).toBe('hidden');
    await page.getByRole('button', { name: 'Outside PiP' }).click();
    await userEvent.tab();
    expect(document.activeElement?.textContent).toBe('Show canvas');
    await expect.poll(visibility).toBe('hidden');
    await page.getByRole('button', { name: 'Show canvas' }).click();
    expect(visibility()).toBe('visible');
    expect(lostCapture).toHaveBeenCalledOnce();
    expect(activate).toHaveBeenCalledOnce();
    await page.getByRole('button', { name: 'Outside PiP' }).hover();
    await expect.poll(visibility).toBe('hidden');
  } finally {
    flushSync(() => root.unmount());
    container.remove();
    outside.remove();
  }
});
