import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { page as browser } from '@vitest/browser/context';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import { worldToScreen } from '@repo/engine/geometry';
import { nodeSceneTarget } from '@repo/engine/scene';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { readyForDevScope } from '@/features/editor/core/code-mode/readyForDev';
import { CodeCanvasOverlay } from '@/features/editor/ui/editor/components/CodeCanvasOverlay';
import {
  canvasLabelPaint,
  type CanvasLabelVisual,
} from '@/features/editor/ui/editor/components/canvasLabelVisual';
import { readCanvasLabelPalette } from '@/features/editor/ui/editor/components/canvasLabelGlyphs';
import { createFakeAgentSessionService } from '@test/features/agent/_fakeAgentSessionService';

it('repaints the selection mask on deselection and follows camera and work changes', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const position = { x: 50, y: 40 };
  const frame = createTestNode('frame', {
    transform: { ...position, width: 200, height: 150 },
  });
  const nested = createTestNode('frame', {
    transform: { x: 20, y: 20, width: 100, height: 90 },
  });
  const section = createTestNode('section');
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
    transform: { width: 50, height: 50 },
  });
  const component = createTestNode('frame', {
    componentSet: { defaultVariantId: variant.id, variantAxes: [] },
    transform: { x: 500, y: 120, width: 50, height: 50 },
  });
  page.sceneGraph.addNode(frame);
  page.sceneGraph.addNode(nested, frame.id);
  page.sceneGraph.addNode(section);
  page.sceneGraph.addNode(createTestNode('frame'), section.id);
  page.sceneGraph.addNode(createTestNode('rect'));
  page.sceneGraph.addNode(component);
  page.sceneGraph.addNode(variant, component.id);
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
  const { viewport, viewportSize, selection } = view.session.binding.state;
  viewportSize.getState().setOrigin(12, 76);
  viewport.getState().setViewport({ x: 25, y: 60, scale: 1.25 });
  const fake = createFakeAgentSessionService();
  const onOpenChat = vi.fn();

  // Only the positioning utilities used by the overlay are needed for geometry.
  const scope = document.createElement('div');
  scope.innerHTML =
    '<style>.absolute{position:absolute}.inset-0{inset:0}.size-full{width:100%;height:100%}.flex{display:flex}.block{display:block}.relative{position:relative}.size-5{width:20px;height:20px}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}</style>';
  const container = document.createElement('div');
  container.style.cssText =
    'position:relative;width:800px;height:600px;background:black;--app-surface-bg:white;';
  scope.append(container);
  document.body.append(scope);
  const root = createRoot(container);
  try {
    const agentProps = {
      service: fake.service,
      children: createElement(CodeCanvasOverlay, {
        scope: readyForDevScope(page.sceneGraph, [frame.id, component.id]),
        onOpenChat,
      }),
    };
    const canvasProps = {
      value: view.session,
      children: createElement(AgentSessionProvider, agentProps),
    };
    flushSync(() =>
      root.render(createElement(CanvasSessionProvider, canvasProps)),
    );
    const control = (id: string) =>
      container.querySelector<HTMLElement>(
        `[data-code-canvas-frame-control="${id}"]`,
      )!;
    const marker = control(frame.id);
    const checkbox = marker.querySelector('input')!;
    const toggle = () => marker.querySelector('label')!.click();
    const sampleFrame = async (x = 150, y = 150) => {
      const png = await browser.screenshot({ element: container, save: false });
      const image = await fetch(`data:image/png;base64,${png}`).then(
        (response) => response.blob(),
      );
      const bitmap = await createImageBitmap(image);
      const canvas = document.createElement('canvas');
      canvas.width = container.clientWidth;
      canvas.height = container.clientHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      return context.getImageData(x, y, 1, 1).data[0];
    };
    expect(container.querySelectorAll('input[type=checkbox]')).toHaveLength(2);
    expect(checkbox.checked).toBe(false);
    toggle();
    await expect.poll(() => checkbox.checked).toBe(true);
    expect(selection.getState().selection.targets.size).toBe(1);
    expect(await sampleFrame()).toBe(0);
    toggle();
    await expect.poll(() => checkbox.checked).toBe(false);
    expect(selection.getState().selection.targets.size).toBe(0);
    expect(await sampleFrame()).toBeGreaterThan(110);
    flushSync(() => selection.getState().select(nodeSceneTarget(nested.id)));
    expect(await sampleFrame()).toBe(0);
    expect(await sampleFrame(270)).toBeGreaterThan(110);
    expect(
      container.querySelector(
        `[data-code-canvas-frame-control="${nested.id}"]`,
      ),
    ).toBeNull();
    flushSync(() => selection.getState().clearSelection());
    expect(await sampleFrame()).toBeGreaterThan(110);
    toggle();
    await expect.poll(() => checkbox.checked).toBe(true);
    const polygon = container.querySelector(
      'mask polygon',
    ) as SVGPolygonElement;
    const expectAlignment = () => {
      const expected = worldToScreen(
        position,
        view.session.state.getViewport(),
      );
      const maskPoint = polygon.points
        .getItem(0)
        .matrixTransform(polygon.getCTM()!);
      const badge = marker.querySelector('label')!.getBoundingClientRect();
      const surface = container.getBoundingClientRect();
      expect(maskPoint.x).toBeCloseTo(expected.x);
      expect(maskPoint.y).toBeCloseTo(expected.y);
      expect((badge.left + badge.right) / 2 - surface.left).toBeCloseTo(
        expected.x + 200 * viewport.getState().scale,
      );
      expect(badge.bottom - surface.top).toBeCloseTo(expected.y);
    };
    expectAlignment();

    viewport.getState().setViewport({ x: 23.75, y: -18, scale: 1.75 });
    // The two elements update in the camera's turn, even before React paints.
    expectAlignment();
    viewportSize.getState().setOrigin(100, 31);
    expectAlignment();

    fake.service.canvas.notePending(
      doc.id,
      'build-chat',
      'turn',
      [frame.id],
      page.id,
      { codeWork: true },
    );
    const working = () =>
      marker.querySelector<HTMLButtonElement>('button[aria-label^=Working]');
    await expect.poll(() => working() !== null).toBe(true);
    expect(marker.querySelector('input[type=checkbox]')).toBeNull();
    working()!.click();
    expect(onOpenChat).toHaveBeenCalledWith('build-chat');
    fake.emit('build-chat', 'turn', { kind: 'turn.completed' });
    await expect.poll(() => working() === null).toBe(true);
    const checkedAgain = marker.querySelector<HTMLInputElement>(
      'input[type=checkbox]',
    );
    expect(checkedAgain?.checked).toBe(true);
  } finally {
    flushSync(() => root.unmount());
    scope.remove();
    fake.service.dispose();
    view.close();
    await doc.destroy();
  }
});

it('keeps Code Mode status glyphs and checkboxes visible away from the pointer', () => {
  const appearance = document.createElement('div');
  appearance.style.cssText =
    'color-scheme:light;--foreground:#111318;--warning:#d97706;--selection:#0d99ff;--success:#15803d;';
  document.body.append(appearance);
  const paint = (visual: CanvasLabelVisual, hovered = false, working = false) =>
    canvasLabelPaint({
      id: 'frame',
      visual,
      labels: {
        read: () => null,
        readWorkingIndicator: () => null,
        setWorkingFrames() {},
        subscribe: () => () => {},
        readStatus: () => ({
          working,
          opacity: 1,
          angleRad: 0,
          worldAnchor: { x: 100, y: 50 },
          offsetCssPx: { x: -4, y: -4 },
          bounds: {
            quad: [
              { x: 96, y: 46 },
              { x: 104, y: 46 },
              { x: 104, y: 54 },
              { x: 96, y: 54 },
            ],
            aabb: { x: 96, y: 46, width: 8, height: 8 },
          },
        }),
      },
      palette: readCanvasLabelPalette(appearance),
      nearby: hovered,
      hovered,
      focused: false,
      statusFocused: false,
      menuOpen: false,
      reducedMotion: false,
      viewport: { x: 0, y: 0, scale: 1 },
      surface: { width: 800, height: 600 },
    });
  const paintCheckbox = (checked: boolean, hovered: boolean) =>
    paint({ kind: 'checkbox', outOfSync: true, checked }, hovered);
  try {
    for (const icon of ['in-sync', 'out-of-sync'] as const) {
      const visual = { kind: 'status', icon, alwaysVisible: true } as const;
      expect(paint(visual)).toMatchObject([
        { clipId: icon, placement: { kind: 'screen', sizeCssPx: [20, 20] } },
      ]);
      expect(paint(visual, false, true)).toMatchObject([
        {
          clipId: 'loader',
          tints: [0x0d99ffff],
          placement: { kind: 'screen', sizeCssPx: [8, 8] },
        },
      ]);
    }
    expect(paint({ kind: 'status', icon: 'code' })).toEqual([]);
    const [ready] = paint({ kind: 'status', icon: 'code', ready: true });
    expect(ready?.tints).toEqual([0x15803dff]);
    expect(
      paint({ kind: 'status', icon: 'in-sync', codeWork: true }, false, true),
    ).toMatchObject([
      {
        clipId: 'loader',
        tints: ready?.tints,
        placement: { kind: 'screen', sizeCssPx: [8, 8] },
      },
    ]);
    expect(paintCheckbox(false, false).map(({ clipId }) => clipId)).toEqual([
      'out-of-sync',
    ]);
    expect(paintCheckbox(false, true).map(({ clipId }) => clipId)).toEqual([
      'hover',
      'out-of-sync',
    ]);
    expect(
      paintCheckbox(false, true).find(({ clipId }) => clipId === 'out-of-sync')
        ?.tints,
    ).toEqual([0xd97706ff]);
    const glyph = () =>
      paintCheckbox(true, true).find(({ clipId }) => clipId === 'checked');
    expect(glyph()).toMatchObject({
      tints: [0x000000ff, 0x000000ff, 0xffffffff],
      placement: { kind: 'screen', sizeCssPx: [20, 20] },
    });

    appearance.style.cssText =
      'color-scheme:dark;--border:#2e2e2e;--panel-input-bg:#242424;--foreground-muted:#9a9a9a;--warning:#fbbf24;';
    expect(paintCheckbox(false, false)[0]?.tints).toEqual([0xfbbf24ff]);
    expect(glyph()?.tints).toEqual([0x2e2e2eff, 0x242424ff, 0x9a9a9aff]);
  } finally {
    appearance.remove();
  }
});
