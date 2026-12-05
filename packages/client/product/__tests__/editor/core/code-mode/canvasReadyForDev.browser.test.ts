import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { page as browser } from '@vitest/browser/context';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import type {
  CanvasAnimationInstance,
  ContainerLabelSource,
} from '@repo/renderer';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { CanvasReadyForDev } from '@/features/editor/ui/editor/components/CanvasReadyForDev';

it('reveals Ready for dev near the trailing slot and swaps a working icon only at the slot', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const frame = { ...createTestNode('frame'), name: 'Dashboard' };
  page.sceneGraph.addNode(frame);
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'main-canvas',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  view.session.binding.state.viewport
    .getState()
    .setViewport({ x: 0, y: 0, scale: 1 });
  let working = false;
  let statusIds: readonly string[] = [];
  const listeners = new Set<() => void>();
  const labels: ContainerLabelSource = {
    read: () => null,
    readWorkingIndicator: () => null,
    setWorkingFrames() {},
    setLabelControls(_, ids) {
      statusIds = ids;
    },
    readStatus(id) {
      if (!statusIds.includes(id)) return null;
      return {
        working,
        angleRad: 0,
        opacity: 1,
        worldAnchor: { x: 110, y: 100 },
        offsetCssPx: { x: -4, y: -4 },
        bounds: {
          quad: [
            { x: 106, y: 96 },
            { x: 114, y: 96 },
            { x: 114, y: 104 },
            { x: 106, y: 104 },
          ],
          aabb: { x: 106, y: 96, width: 8, height: 8 },
        },
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  let painted: readonly CanvasAnimationInstance[] = [];
  const detach = view.session.attachRenderer(
    {
      id: 'test-labels',
      containerLabels: labels,
      canvasAnimations: {
        acquire(catalog) {
          expect(catalog.clips.map(({ id }) => id)).toEqual(
            expect.arrayContaining(['code', 'loader']),
          );
          return {
            set(instances) {
              painted = instances;
            },
            dispose() {
              painted = [];
            },
          };
        },
      },
      beginReset: async () => {},
      endReset() {},
      resync() {},
      settleApplied: async () => true,
    },
    null,
  );
  const container = document.createElement('div');
  container.setAttribute('data-canvas-view', 'test-canvas');
  container.style.cssText =
    'position:relative;width:200px;height:180px;--success:#15803d;--selection:#0d99ff;';
  container.innerHTML =
    '<style>.absolute{position:absolute}.inset-0{inset:0}.pointer-events-none{pointer-events:none}.size-5{width:20px;height:20px}</style>';
  const mount = document.createElement('div');
  container.append(mount);
  document.body.append(container);
  const root = createRoot(mount);
  try {
    flushSync(() =>
      root.render(
        createElement(CanvasSessionProvider, {
          value: view.session,
          children: createElement(CanvasReadyForDev),
        }),
      ),
    );
    for (const listener of listeners) listener();
    const probe = (name: string, top: number) => {
      const target = document.createElement('div');
      target.setAttribute('role', 'button');
      target.setAttribute('aria-label', name);
      target.style.cssText = `position:absolute;left:108px;top:${top}px;width:4px;height:4px;overflow:hidden`;
      container.append(target);
      return browser.getByRole('button', { name });
    };
    const above = probe('Above status', 48);
    const below = probe('Below status', 148);
    const far = document.createElement('button');
    far.textContent = 'Far from status';
    container.append(far);
    const ready = browser.getByRole('button', {
      name: 'Mark as ready for dev · Dashboard',
    });
    const removeReady = browser.getByRole('button', {
      name: 'Remove ready for dev · Dashboard',
    });
    const away = browser.getByRole('button', { name: 'Far from status' });
    const glyph = () =>
      painted.find(({ clipId }) => clipId === 'code' || clipId === 'loader');
    expect(glyph()).toBeUndefined();
    await above.hover();
    expect(glyph()).toBeUndefined();
    await below.hover();
    expect(glyph()?.clipId).toBe('code');
    working = true;
    for (const listener of listeners) listener();
    expect(glyph()?.clipId).toBe('loader');
    expect(glyph()?.tints).toEqual([0x0d99ffff]);
    expect(glyph()?.placement).toMatchObject({
      kind: 'screen',
      sizeCssPx: [8, 8],
      offsetCssPx: [-4, -4],
    });
    await ready.hover();
    expect(glyph()?.clipId).toBe('code');
    expect(ready.element().querySelector('svg')).toBeNull();
    await ready.click();
    expect(
      doc.pluginData.readPrivate(frame.id, 'crystal.design', 'ready-for-dev'),
    ).toBe('true');
    working = false;
    for (const listener of listeners) listener();
    await away.click();
    expect(glyph()?.clipId).toBe('code');
    expect(glyph()?.tints).toEqual([0x15803dff]);
    const placement = glyph()?.placement;
    expect(placement).toMatchObject({
      kind: 'screen',
      worldAnchor: [110, 100],
    });
    view.session.binding.state.viewport
      .getState()
      .setViewport({ x: 8, y: 3, scale: 1.1 });
    expect(glyph()?.placement).toEqual(placement);

    await removeReady.click();
    expect(
      doc.pluginData.readPrivate(frame.id, 'crystal.design', 'ready-for-dev'),
    ).toBe('');
    await away.click();
    expect(glyph()).toBeUndefined();
    working = true;
    for (const listener of listeners) listener();
    expect(glyph()?.clipId).toBe('loader');
  } finally {
    flushSync(() => root.unmount());
    container.remove();
    detach();
    view.close();
    await doc.destroy();
  }
});
