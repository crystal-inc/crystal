/**
 * W on a rectangle turned 90° — typed and scrubbed — resizes that rectangle's
 * own width and nothing else on the page. The page is a real one: two turned
 * rectangles beside unturned frames and a rectangle.
 */

import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { clearLocalPresence } from '@/features/editor/core/engine/presenceProvider';
import { renderWithDoc } from '../../../_test-utils';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearLocalPresence();
  useActivePageStore.setState({ activePageId: null });
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

const PAGE = [
  { id: 'r1', type: 'rect', name: 'Rectangle 1', x: 651, y: 257, width: 306, height: 255, rotation: 90 },
  { id: 'f1', type: 'frame', name: 'Frame 1', x: 1281, y: 257, width: 514, height: 310, rotation: 0 },
  { id: 'r2', type: 'rect', name: 'Rectangle 2', x: 1910, y: -779, width: 120, height: 657, rotation: 90 },
  { id: 'f2', type: 'frame', name: 'Frame 2', x: 1767, y: -138, width: 656, height: 465, rotation: 0 },
  { id: 'r3', type: 'rect', name: 'Rectangle 3', x: 2547, y: -281, width: 404, height: 242, rotation: 0 },
] as const;

async function renderPageWith(selectedId: string) {
  const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      for (const { id, type, name, ...transform } of PAGE)
        page.sceneGraph.addNode({ ...createTestNode(type, { transform }), id, name });
      attachSceneGraph(page.sceneGraph);
      useActivePageStore.setState({ activePageId: page.id });
      useSelectionStore.getState().setSelection([nodeSceneTarget(selectedId)]);
    },
  });
  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  return { ...rendered, graph };
}

it.each(['Width', 'Height', 'Rotation'])(
  'shows the %s tooltip over the value',
  async (name) => {
    const { user } = await renderPageWith('r1');
    const field = await screen.findByRole('textbox', { name });

    await user.hover(field);
    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.textContent).toBe(name);
    expect(tooltip.classList.contains('text-caption')).toBe(true);
    expect(field.hasAttribute('aria-describedby')).toBe(false);
  },
);

it('closes the width tooltip when editing and restores it on a later hover', async () => {
  const { user } = await renderPageWith('r1');
  const width = await screen.findByRole('textbox', { name: 'Width' });
  await user.hover(width);
  await screen.findByRole('tooltip', { hidden: true });

  await user.click(width);
  expect(document.activeElement).toBe(width);
  expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();

  await user.unhover(width);
  await user.keyboard('{Escape}');
  expect(document.activeElement).not.toBe(width);
  await user.hover(width);
  const tooltip = await screen.findByRole('tooltip', { hidden: true });
  expect(tooltip.textContent).toBe('Width');
});

it('centers the field and binding tooltips below the field', async () => {
  const { user } = await renderPageWith('r1');
  const width = await screen.findByRole('textbox', { name: 'Width' });
  const field = width.closest('[data-tooltip-field]')!;
  const binding = screen.getByRole('button', { name: 'Token binding: Width' });
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1024);
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(768);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(
    function (this: HTMLElement) {
      if (this.getAttribute('role') !== 'tooltip') return 0;
      return this.textContent === 'Bind token' ? 72 : 40;
    },
  );
  vi.spyOn(field, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(80, 120, 100, 30),
  );
  vi.spyOn(binding, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(125, 123, 16, 16),
  );

  await user.hover(width);
  const widthHint = await screen.findByRole('tooltip', { hidden: true });
  await waitFor(() =>
    expect(widthHint.style.transform).toBe('translate(110px, 152px)'),
  );

  await user.hover(binding);
  const tooltip = await screen.findByRole('tooltip', { hidden: true });
  expect(tooltip.textContent).toBe('Bind token');
  await waitFor(() =>
    expect(tooltip.style.transform).toBe('translate(94px, 152px)'),
  );

  await user.hover(width);
  await user.pointer({ target: width, coords: { x: 10, y: 10 } });
  await waitFor(() =>
    expect(screen.getByRole('tooltip', { hidden: true }).textContent).toBe('Width'),
  );
});

it.each(['r1', 'r2'])(
  'typing W on rotated %s resizes only that node and keeps the page',
  async (id) => {
    const { user, graph } = await renderPageWith(id);
    const width = (await screen.findByLabelText('Width')) as HTMLInputElement;
    await waitFor(() =>
      expect(width.value).toBe(String(PAGE.find((n) => n.id === id)!.width)),
    );

    await user.click(width);
    await user.clear(width);
    await user.type(width, '300{Enter}');

    await waitFor(() =>
      expect(graph.getNode(id)?.components.transform.width).toBe(300),
    );
    const before = PAGE.find((n) => n.id === id)!;
    expect(graph.getNode(id)?.components.transform).toMatchObject({
      height: before.height,
      rotation: 90,
    });
    expect([...graph.getAllNodes().keys()].sort()).toEqual(
      PAGE.map((n) => n.id).sort(),
    );
  },
);

it.each(['r1', 'r2'])(
  'scrubbing W on rotated %s resizes only that node and keeps its place',
  async (id) => {
    const { user, graph } = await renderPageWith(id);
    const before = graph.getNode(id)!.components.transform;
    const label = await screen.findByText('W');
    await user.hover(label);
    await screen.findByRole('tooltip', { hidden: true });
    fireEvent.pointerDown(label, { pointerId: 1, button: 0, clientX: 100 });
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();
    for (const clientX of [110, 120, 130])
      fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, clientX });
    fireEvent.pointerUp(window, { pointerId: 1 });

    await waitFor(() =>
      expect(graph.getNode(id)?.components.transform.width).toBe(
        before.width + 30,
      ),
    );
    expect(graph.getNode(id)?.components.transform).toMatchObject({
      x: before.x,
      y: before.y,
      height: before.height,
      rotation: 90,
    });
    expect(graph.getAllNodes().size).toBe(PAGE.length);
  },
);
