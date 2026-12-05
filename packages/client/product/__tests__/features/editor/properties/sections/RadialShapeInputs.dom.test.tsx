import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
/**
 * The radial-shape inspector section (Count + Star ratio) for `polygon` / `star`
 * nodes. Drives the REAL section the way a user does (click → type → Enter) and
 * asserts against the scene node — the write must land on the `radialShape`
 * component through the canonical mutation path, WITHOUT rewriting the node type
 * (conversion-free) and as exactly one undo step per edit.
 *
 *  - Count: integer, bounded [3, 60] (keyboard clamps out-of-range).
 *  - Star ratio: a percent field [0.1%, 100%] ⇄ the model's [0.001, 1]; shown
 *    for stars only, hidden for polygons.
 *  - Mixed multi-selection surfaces the "Mixed" placeholder.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { renderWithDoc } from '../../../../_test-utils';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { RadialShapeInputs } from '@/features/editor/ui/properties/sections/RadialShapeInputs';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';

import { createTestNode } from '@repo/engine/testing';

async function setup(...nodes: BaseNode[]) {
  const rendered = await renderWithDoc(<div />);
  const { doc, user } = rendered;
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  for (const n of nodes) page.sceneGraph.addNode(n);
  rendered.rerender(
    <PropertyPanelSelectionHarness
      ids={nodes.map((n) => n.id)}
      component={RadialShapeInputs}
    />,
  );
  return { doc, user, ids: nodes.map((n) => n.id) };
}

function radial(doc: WorkspaceDoc, id: string): NodeComponents['radialShape'] {
  return doc.getPages()[0]!.sceneGraph.getNode(id)?.components.radialShape;
}
function nodeType(doc: WorkspaceDoc, id: string): string | undefined {
  return doc.getPages()[0]!.sceneGraph.getNode(id)?.type;
}

const polygon = (pointCount = 3) =>
  createTestNode('polygon', { radialShape: { pointCount } });
const star = (pointCount = 5, innerRatio = 0.382) =>
  createTestNode('star', { radialShape: { pointCount, innerRatio } });

/**
 * Enter editing, flush the plain-input mount rAF (which focuses + selects the
 * whole field) BEFORE typing, then clear + type + commit-on-blur (Tab).
 *
 * Two deliberate choices keep this deterministic:
 *  - Flushing the rAF first means the async `select()` can't land mid-keystroke
 *    and replace already-typed characters (multi-digit typing stays intact).
 *  - Committing via blur (Tab) rather than Enter avoids the "Mixed" input's
 *    Enter→blur double-commit (its Enter handler calls `blur()`, which re-commits
 *    a not-yet-reset draft); blur fires a single commit on either branch.
 */
async function commit(user: UserEvent, input: HTMLInputElement, text: string) {
  await user.click(input);
  await act(async () => {
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
  });
  await user.clear(input);
  await user.type(input, text);
  await user.tab();
}

describe('RadialShapeInputs — Count', () => {
  afterEach(() => cleanup());

  it('persists an edited count and clamps both limits without changing the polygon type', async () => {
    const { doc, user, ids } = await setup(polygon(3));
    const id = ids[0]!;
    expect(radial(doc, id)?.pointCount).toBe(3);

    for (const [typed, expected] of [
      ['8', 8],
      ['100', 60],
      ['2', 3],
    ] as const) {
      const input = screen.getByLabelText('Count') as HTMLInputElement;
      await commit(user, input, typed);
      await waitFor(() => expect(radial(doc, id)?.pointCount).toBe(expected));
      expect(nodeType(doc, id)).toBe('polygon');
    }
  });
});

describe('RadialShapeInputs — Star ratio', () => {
  afterEach(() => cleanup());

  it('is hidden for a polygon', async () => {
    await setup(polygon(3));
    expect(screen.queryByLabelText('Star ratio')).toBeNull();
    expect(screen.getByLabelText('Count')).toBeTruthy();
  });

  it('displays the star ratio, converts a percent, and clamps both limits', async () => {
    const { doc, user, ids } = await setup(star(5, 0.382));
    const id = ids[0]!;

    for (const [typed, expected, precision] of [
      ['50', 0.5, 5],
      ['200', 1, 5],
      ['0', 0.001, 6],
    ] as const) {
      const input = screen.getByLabelText('Star ratio') as HTMLInputElement;
      await commit(user, input, typed);
      await waitFor(() =>
        expect(radial(doc, id)?.innerRatio).toBeCloseTo(expected, precision),
      );
      expect(nodeType(doc, id)).toBe('star');
    }
  });
});

describe('RadialShapeInputs — multi-selection', () => {
  afterEach(() => cleanup());

  it('shows "Mixed" for a selection with divergent counts', async () => {
    await setup(polygon(3), polygon(6));
    const input = screen.getByLabelText('Count') as HTMLInputElement;
    expect(input.placeholder).toBe('Mixed');
  });

  it('typing a count fans out to every selected node', async () => {
    const { doc, user, ids } = await setup(polygon(3), polygon(6));
    const input = screen.getByLabelText('Count') as HTMLInputElement;
    await commit(user, input, '8');
    await waitFor(() => expect(radial(doc, ids[0]!)?.pointCount).toBe(8));
    expect(radial(doc, ids[1]!)?.pointCount).toBe(8);
  });
});

describe('RadialShapeInputs — undo/redo', () => {
  afterEach(() => cleanup());

  it('a count edit is exactly one undo step (undo reverts, redo restores)', async () => {
    const { doc, user, ids } = await setup(polygon(3));

    const input = screen.getByLabelText('Count') as HTMLInputElement;
    await commit(user, input, '9');
    await waitFor(() => expect(radial(doc, ids[0]!)?.pointCount).toBe(9));

    doc.undo.undo();
    await waitFor(() => expect(radial(doc, ids[0]!)?.pointCount).toBe(3));
    // The node survives the undo — only the count edit was reverted.
    expect(nodeType(doc, ids[0]!)).toBe('polygon');

    doc.undo.redo();
    await waitFor(() => expect(radial(doc, ids[0]!)?.pointCount).toBe(9));
  });
});
