import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import { worldToScreen } from '@repo/engine/geometry';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { codeCanvasBuildsFor } from '@/features/editor/core/code-mode/codeCanvasBuilds';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { CodeCanvasOverlay } from '@/features/editor/ui/editor/components/CodeCanvasOverlay';
import { createFakeAgentSessionService } from '@test/features/agent/_fakeAgentSessionService';

it('tracks the selection mask and a single working icon through camera changes, then clears the icon', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const position = { x: 50, y: 40 };
  const frame = createTestNode('frame', {
    transform: { ...position, width: 200, height: 150 },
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
    '<style>.absolute{position:absolute}.inset-0{inset:0}.size-full{width:100%;height:100%}.flex{display:flex}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}</style>';
  const container = document.createElement('div');
  container.style.cssText =
    'position:relative;width:800px;height:600px;background:black;--app-surface-bg:white;';
  scope.append(container);
  document.body.append(scope);
  const root = createRoot(container);
  try {
    const agentProps = {
      service: fake.service,
      children: createElement(CodeCanvasOverlay, { onOpenChat }),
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
    expect(container.querySelectorAll('input[type=checkbox]')).toHaveLength(3);
    // A one-variant definition shares its bounds with the variant.
    expect(control(component.id).getBoundingClientRect().bottom).toBeLessThan(
      control(variant.id).getBoundingClientRect().top,
    );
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
      const badge = marker.getBoundingClientRect();
      const surface = container.getBoundingClientRect();
      expect(maskPoint.x).toBeCloseTo(expected.x);
      expect(maskPoint.y).toBeCloseTo(expected.y);
      expect(badge.left - surface.left).toBeCloseTo(expected.x);
      expect(badge.bottom - surface.top + 5).toBeCloseTo(expected.y);
    };
    expectAlignment();

    viewport.getState().setViewport({ x: 23.75, y: -18, scale: 1.75 });
    // The two elements update in the camera's turn, even before React paints.
    expectAlignment();
    viewportSize.getState().setOrigin(100, 31);
    expectAlignment();

    let finishLaunch!: () => void;
    const start = codeCanvasBuildsFor(fake.service).start(
      {
        documentKey: doc.id,
        pageId: page.id,
        frameIds: [frame.id],
        target: null,
      },
      async (_, _context, created) => {
        created('build-chat');
        return new Promise((resolve) => {
          finishLaunch = () =>
            resolve({ sessionId: 'build-chat', turnId: 'turn' });
        });
      },
    );
    const phase = () => marker.dataset.buildPhase;
    await expect.poll(phase).toBe('starting');
    expect(checkbox.disabled).toBe(true);
    expect(marker.querySelector('[aria-label^=Working]')).not.toBeNull();
    finishLaunch();
    await expect.poll(phase).toBe('queued');
    fake.emit('build-chat', 'turn', { kind: 'turn.started', ordinal: 1 });
    await expect.poll(phase).toBe('running');
    marker.querySelector('button')!.click();
    expect(onOpenChat).toHaveBeenCalledWith('build-chat');
    fake.emit('build-chat', 'turn', { kind: 'turn.paused' });
    await expect.poll(phase).toBe('paused');
    expect(checkbox.disabled).toBe(true);
    expect(marker.querySelector('[aria-label^=Working]')).toBeNull();
    fake.emit('build-chat', 'turn', { kind: 'turn.resumed' });
    await expect.poll(phase).toBe('running');
    expect(marker.querySelector('[aria-label^=Working]')).not.toBeNull();
    fake.emit('build-chat', 'turn', { kind: 'turn.completed' });
    await expect(start).resolves.toBe('started');
    await expect.poll(phase).toBe('completed');
    expect(checkbox.disabled).toBe(false);
    expect(marker.querySelector('button')).toBeNull();
  } finally {
    flushSync(() => root.unmount());
    scope.remove();
    fake.service.dispose();
    view.close();
    await doc.destroy();
  }
});
