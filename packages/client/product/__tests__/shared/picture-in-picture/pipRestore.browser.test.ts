import { createElement, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { page } from '@vitest/browser/context';
import { createCodeModePresentation } from '@/features/editor/core/code-mode/codeModePresentation';
import { PictureInPictureFrame } from '@/shared/picture-in-picture/PictureInPictureFrame';

it.each(['left', 'right'] as const)(
  'retains browser pointer capture while revealing from the %s handle',
  async (edge) => {
    await page.viewport(1200, 800);
    const application = { x: 0, y: 0, width: 1200, height: 800 };
    const owner = createCodeModePresentation();
    owner.setBounds({
      application,
      preview: { x: 400, y: 60, width: 780, height: 720 },
    });
    owner.setMode('code');
    owner.move({ x: edge === 'left' ? 12 : 888, y: 170 });
    owner.park(edge);
    const container = document.createElement('div');
    container.style.cssText =
      'position:fixed;inset:0;width:1200px;height:800px';
    document.body.append(container);
    const root = createRoot(container);
    function Fixture() {
      const rect = useSyncExternalStore(owner.subscribe, owner.getCanvasRect);
      const tucked = useSyncExternalStore(owner.subscribe, owner.getTucked);
      return createElement(
        PictureInPictureFrame,
        {
          role: 'region',
          'aria-label': 'Preview',
          application,
          rect,
          floating: true,
          locked: false,
          hidden: false,
          tucked,
          sliding: owner.isPipSliding(),
          onMove: owner.move,
          onResize: owner.resize,
          onPark: owner.park,
          onMoveHandle: owner.movePipHandle,
          onDropHandle: owner.dropPipHandle,
          onReveal: owner.revealPip,
        },
        'Preview content',
      );
    }
    try {
      flushSync(() => root.render(createElement(Fixture)));
      const handle = container.querySelector<HTMLButtonElement>(
        '[data-pip-restore-handle]',
      )!;
      const preview = container.querySelector<HTMLElement>('[role="region"]')!;
      const observations: Array<{
        visible: string;
        opacity: string;
        captured: boolean;
        mounted: boolean;
        x: number;
      }> = [];
      // Use a trusted browser press to establish capture. At its capture event,
      // replay precise inward moves synchronously before the browser releases.
      handle.addEventListener('gotpointercapture', (event) => {
        if (!(event.target instanceof Element)) return;
        const target = event.target;
        for (const distance of [16, 90]) {
          flushSync(() => {
            target.dispatchEvent(
              new PointerEvent('pointermove', {
                bubbles: true,
                pointerId: event.pointerId,
                clientX: event.clientX + (edge === 'left' ? distance : -distance),
                clientY: event.clientY,
                buttons: 1,
              }),
            );
          });
          observations.push({
            visible: getComputedStyle(preview).visibility,
            opacity: getComputedStyle(handle).opacity,
            captured: target.hasPointerCapture(event.pointerId),
            mounted: handle.isConnected,
            x: owner.getCanvasRect().x,
          });
        }
      });
      await page.getByRole('button', { name: 'Restore picture-in-picture' }).click();
      expect(observations).toEqual(
        [16, 90].map((distance) => ({
          visible: 'visible',
          opacity: '0',
          captured: true,
          mounted: true,
          x: edge === 'left' ? -300 + distance : 1200 - distance,
        })),
      );
    } finally {
      flushSync(() => root.unmount());
      container.remove();
    }
  },
);
