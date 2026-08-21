/**
 * The layer tree's horizontal rule: every row at one depth starts its icon in
 * the same column, whether or not it draws a disclosure arrow.
 *
 * jsdom lays nothing out, so none of this measures a pixel. What it does assert
 * is the STRUCTURE the alignment is made of — that a row without an arrow still
 * emits the arrow's slot rather than dropping it, that whether an arrow is drawn
 * follows the row's children and not its type, and that the row's indent is the
 * one `layerRowIndent` states. Whether the result actually lines up on screen
 * needs a person to look at it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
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

/** The row's leading slot — the column an arrow is drawn in when there is one. */
function disclosureSlot(name: string): Element {
  const row = screen.getByRole('treeitem', { name });
  const slot = row.firstElementChild;
  expect(slot).not.toBeNull();
  return slot!;
}

function drawsArrow(name: string): boolean {
  return disclosureSlot(name).querySelector('svg') !== null;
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
  return rendered;
}

describe('layer row alignment', () => {
  it('reserves the arrow column on every row, arrow or not', async () => {
    const { user } = await renderMixedRoots();
    await expandRow(user, 'Parent frame');

    // Same three parts, in the same order, in every case: the reserved arrow
    // column, the type icon, the name. This is the reported defect stated
    // structurally — a row that dropped its column has two parts and leads
    // with its icon, which is what pulls it left out of its siblings' column.
    for (const name of [
      'Parent frame',
      'Root rect',
      'Empty frame',
      'Nested rect',
    ]) {
      const row = screen.getByRole('treeitem', { name });
      expect(`${name}: ${row.children.length} parts`).toBe(`${name}: 3 parts`);
      expect(disclosureSlot(name).className).toContain('w-3.5');
      expect(disclosureSlot(name).className).toContain('shrink-0');
    }

    // The row that HAS an arrow — the column's reference. Its siblings at the
    // root draw none, and a row one level down draws none either.
    expect(drawsArrow('Parent frame')).toBe(true);
    expect(drawsArrow('Root rect')).toBe(false);
    expect(drawsArrow('Empty frame')).toBe(false);
    expect(drawsArrow('Nested rect')).toBe(false);
  });

  it('draws the arrow off the row’s children, not off its type', async () => {
    await renderMixedRoots();

    // Both are frames — a type that CAN hold children. Only the one that does
    // gets an arrow, so the reservation has to key on the same fact.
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
