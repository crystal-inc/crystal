/**
 * The layer tree's horizontal rule: content starts at the shared inset, while
 * disclosure sits at the far edge only when there are children to disclose.
 *
 * jsdom lays nothing out, so none of this measures a pixel. What it does assert
 * is the STRUCTURE the spacing is made of — that type and name stay grouped,
 * that whether a trailing arrow is drawn follows the row's children and not
 * its type, and that the row's indent is the one `layerRowIndent` states.
 * Whether the result actually lines up on screen needs a person to look at it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import {
  LAYER_WINDOW_BODY,
  parseLayerWindowResult,
} from '../../../../../../../testing/e2e/services/nativeRuntime/layerWindow';
import { cleanup, screen, waitFor } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { createTestNode } from '@repo/engine/testing';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { Layers } from '@/features/editor/ui/layers';
import { layerRowIndent } from '@/features/editor/ui/layers/layerRowMetrics';
import { renderWithDoc } from '../../../_test-utils';

function LayersHarness() {
  return (
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>
  );
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    hoveredTarget: null,
    dropTargetFrameId: null,
    editingPathId: null,
  });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

/** The row's trailing disclosure slot, present only when it draws an arrow. */
function disclosureSlot(name: string): Element | null {
  const row = screen.getByRole('treeitem', { name });
  return row.ariaExpanded === null
    ? null
    : (row.lastElementChild?.lastElementChild ?? null);
}

function drawsArrow(name: string): boolean {
  return disclosureSlot(name)?.querySelector('svg') != null;
}

/**
 * The tree opens with every parent collapsed, so a nested row has to be
 * disclosed before it can be looked at. Done the way a reader would: focus the
 * row and press the key its `aria-expanded` advertises.
 */
async function expandRow(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
): Promise<void> {
  const row = screen.getByRole('treeitem', { name });
  await user.click(row);
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('treeitem', { name }).ariaExpanded).toBe('true');
}

/**
 * A page holding, at the root: a frame with one child, a bare rectangle, and an
 * EMPTY frame. The three are siblings, and only the first of them has anything
 * to disclose.
 */
async function renderMixedRoots() {
  const rendered = await renderWithDoc(<div />);
  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  attachSceneGraph(graph);

  const parentFrame = {
    ...createTestNode('frame'),
    id: 'parent-frame',
    name: 'Parent frame',
  };
  const nestedRect = {
    ...createTestNode('rect'),
    id: 'nested-rect',
    name: 'Nested rect',
  };
  const rootRect = {
    ...createTestNode('rect'),
    id: 'root-rect',
    name: 'Root rect',
  };
  const emptyFrame = {
    ...createTestNode('frame'),
    id: 'empty-frame',
    name: 'Empty frame',
  };

  graph.addNode(parentFrame);
  graph.addNode(nestedRect, parentFrame.id);
  graph.addNode(rootRect);
  graph.addNode(emptyFrame);

  rendered.rerender(<LayersHarness />);
  return { ...rendered, graph };
}

describe('layer row alignment', () => {
  it('maps the serialized layer window to the real disclosure and reveals horizontal overflow', async () => {
    await renderMixedRoots();
    const tree = screen.getByRole('tree', { name: 'Layer tree' });
    let left = 0;
    let width = 240;
    Object.defineProperties(tree, {
      scrollLeft: { get: () => left },
      scrollWidth: { get: () => width },
      scrollTo: {
        value: ({ left: next = left }: { left?: number }) => {
          left = Math.max(0, Math.min(next, width - 240));
        },
      },
      clientHeight: { value: 200 },
      clientWidth: { value: 240 },
      scrollHeight: { value: 200 },
      getBoundingClientRect: { value: () => new DOMRect(0, 0, 240, 200) },
    });
    const rows = screen.getAllByRole('treeitem');
    rows.forEach((row, index) => {
      Object.defineProperty(row, 'getBoundingClientRect', {
        value: () => new DOMRect(-left, index * 30, width, 28),
      });
    });
    const parent = screen.getByRole('treeitem', { name: 'Parent frame' });
    const top = rows.indexOf(parent) * 30;
    const label = parent.firstElementChild!.lastElementChild!;
    const disclosure = disclosureSlot('Parent frame')!;
    Object.defineProperty(label, 'getBoundingClientRect', {
      value: () => new DOMRect(24 - left, top, 100, 28),
    });
    Object.defineProperty(disclosure, 'getBoundingClientRect', {
      value: () => new DOMRect(width - 20 - left, top + 6, 16, 16),
    });
    const observe = (alignPosition: number | null = null) =>
      parseLayerWindowResult(
        runInNewContext(
          `(function (__operation, __payload) { ${LAYER_WINDOW_BODY} })('layer-window', request)`,
          {
            document,
            request: { treeName: 'Layer tree', scrollTop: null, alignPosition },
          },
        ),
      );
    const parentDisclosure = (result: ReturnType<typeof observe>) =>
      result.window.rows.find((row) => row.name === 'Parent frame')?.disclosure;
    expect(parentDisclosure(observe())).toEqual({ x: 228 / 240, y: 0.5 });

    // jsdom does not lay out overflow: these observed metrics model a long label,
    // while the row/disclosure structure above is the actual rendered component.
    width = 1000;
    expect(parentDisclosure(observe())).toBeNull();
    const revealed = parentDisclosure(
      observe(Number(parent.getAttribute('aria-posinset'))),
    );
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(width - 240);
    expect(revealed).not.toBeNull();
    const physicalX = -left + width * revealed!.x;
    expect(physicalX).toBeGreaterThanOrEqual(0);
    expect(physicalX).toBeLessThan(240);
  });

  it('exposes visibility as a public layer action without changing selection', async () => {
    const { user, graph } = await renderMixedRoots();

    await user.click(
      screen.getByRole('button', { name: 'Hide layer Root rect' }),
    );

    await waitFor(() => {
      expect(graph.getNode('root-rect')?.components.appearance.visible).toBe(
        false,
      );
    });
    expect(useSelectionStore.getState().selection.targets.size).toBe(0);
    expect(
      screen.getByRole('button', { name: 'Show layer Root rect' }),
    ).toBeTruthy();

    await user.click(
      screen.getByRole('button', { name: 'Show layer Root rect' }),
    );
    await waitFor(() => {
      expect(graph.getNode('root-rect')?.components.appearance.visible).toBe(
        true,
      );
    });
  });

  it('places a larger disclosure at the far edge only for parent rows', async () => {
    const { user } = await renderMixedRoots();
    await expandRow(user, 'Parent frame');

    const parent = screen.getByRole('treeitem', { name: 'Parent frame' });
    const parentContent = parent.firstElementChild;
    const parentDisclosure = disclosureSlot('Parent frame');

    expect(parent.className).toContain('justify-between');
    expect(parent.children).toHaveLength(2);
    expect(parentContent?.className).toContain('gap-1.5');
    expect(parentContent?.children).toHaveLength(2);
    expect(parentDisclosure).toBe(parent.lastElementChild?.lastElementChild);
    expect(parentDisclosure?.className).toContain('w-4');
    expect(parentDisclosure?.className).toContain('h-4');
    expect(parentDisclosure?.className).toContain('shrink-0');
    expect(parentDisclosure?.querySelector('svg')?.getAttribute('width')).toBe(
      '12',
    );

    // Every row owns a public visibility action; leaves still omit the inert
    // disclosure control and its reserved space.
    for (const name of ['Root rect', 'Empty frame', 'Nested rect']) {
      const row = screen.getByRole('treeitem', { name });
      expect(row.children).toHaveLength(2);
      expect(disclosureSlot(name)).toBeNull();
      expect(row.firstElementChild?.querySelector('svg')).not.toBeNull();
    }

    // The parent is the only row that ends with an arrow. Its siblings at the
    // root draw none, and a row one level down draws none either.
    expect(drawsArrow('Parent frame')).toBe(true);
    expect(drawsArrow('Root rect')).toBe(false);
    expect(drawsArrow('Empty frame')).toBe(false);
    expect(drawsArrow('Nested rect')).toBe(false);
  });

  it('draws the arrow off the row’s children, not off its type', async () => {
    await renderMixedRoots();

    // Both are frames — a type that CAN hold children. Only the one that does
    // gets an arrow and its space, so the slot has to key on the same fact.
    expect(drawsArrow('Parent frame')).toBe(true);
    expect(drawsArrow('Empty frame')).toBe(false);
    expect(
      screen.getByRole('treeitem', { name: 'Empty frame' }).ariaExpanded,
    ).toBeNull();
  });

  it('indents a row by the shared rule, root rows included', async () => {
    const { user } = await renderMixedRoots();
    await expandRow(user, 'Parent frame');

    for (const name of ['Parent frame', 'Root rect', 'Empty frame']) {
      expect(
        (screen.getByRole('treeitem', { name }) as HTMLElement).style
          .paddingLeft,
      ).toBe(`${layerRowIndent(0)}px`);
    }

    expect(
      (screen.getByRole('treeitem', { name: 'Nested rect' }) as HTMLElement)
        .style.paddingLeft,
    ).toBe(`${layerRowIndent(1)}px`);
  });

  it('keeps the root row off its own left edge', async () => {
    await renderMixedRoots();

    const paddingLeft = (
      screen.getByRole('treeitem', { name: 'Root rect' }) as HTMLElement
    ).style.paddingLeft;

    expect(paddingLeft).not.toBe('');
    expect(paddingLeft).not.toBe('0px');
  });
});
