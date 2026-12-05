import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { page as browser } from '@vitest/browser/context';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import { worldToScreen } from '@repo/engine/geometry';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { readyForDevScope } from '@/features/editor/core/code-mode/readyForDev';
import { CodeCanvasOverlay } from '@/features/editor/ui/editor/components/CodeCanvasOverlay';
import { createFakeAgentSessionService } from '@test/features/agent/_fakeAgentSessionService';

it('tracks the rendered camera for both the selection mask and the HTML status at a nonzero opening origin', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const position = { x: 50, y: 40 };
  const frame = createTestNode('frame', {
    transform: { ...position, width: 200, height: 150 },
  });
  const section = createTestNode('section');
  page.sceneGraph.addNode(frame);
  page.sceneGraph.addNode(section);
  page.sceneGraph.addNode(createTestNode('frame'), section.id);
  page.sceneGraph.addNode(createTestNode('rect'));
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
        scope: readyForDevScope(page.sceneGraph, [frame.id]),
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
    const marker = container.querySelector<HTMLElement>(
      '[data-code-canvas-frame-control]',
    )!;
    const checkbox = marker.querySelector('input')!;
    expect(container.querySelectorAll('input[type=checkbox]')).toHaveLength(1);
    expect(checkbox.checked).toBe(false);
    marker.querySelector('label')!.click();
    await expect.poll(() => checkbox.checked).toBe(true);
    expect(selection.getState().selection.targets.size).toBe(1);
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

    const png = await browser.screenshot({ element: container, save: false });
    const image = await fetch(`data:image/png;base64,${png}`).then((response) =>
      response.blob(),
    );
    const canvas = document.createElement('canvas');
    canvas.width = container.clientWidth;
    canvas.height = container.clientHeight;
    const context = canvas.getContext('2d')!;
    const bitmap = await createImageBitmap(image);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    // Sample just inside the selected frame's right/bottom corner and just outside it.
    expect(context.getImageData(331, 290, 1, 1).data[0]).toBe(0);
    expect(context.getImageData(351, 290, 1, 1).data[0]).toBeGreaterThan(110);
    expect(context.getImageData(351, 290, 1, 1).data[0]).toBeLessThan(125);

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
