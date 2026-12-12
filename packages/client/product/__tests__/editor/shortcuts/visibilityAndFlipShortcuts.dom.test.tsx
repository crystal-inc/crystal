import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, waitFor } from '@testing-library/react';
import { flipTransform } from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderWithDoc } from '../../_test-utils';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';

function ShortcutHost() {
  useToolShortcuts();
  return null;
}

const META = isApplePlatform ? 'Meta' : 'Control';

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

async function fixture(selected: readonly string[]) {
  const rendered = await renderWithDoc(<ShortcutHost />, {
    setup(d) {
      const graph = d.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      for (const [id, x] of [
        ['a', 0],
        ['b', 200],
        ['c', 400],
      ] as const) {
        graph.addNode({
          ...createNode('rect', {
            transform: { x, y: 0, width: 100, height: 50, rotation: 30 },
          }),
          id,
        });
      }
      useSelectionStore.setState({
        selection: createSceneSelection(nodeSceneTargets(selected)),
      });
    },
  });
  rendered.doc.undo.stopCapturing();
  return rendered;
}

const nodeOf = (doc: WorkspaceDoc, id: string) =>
  doc.getPages()[0]!.sceneGraph.getNode(id)!;
const visible = (doc: WorkspaceDoc, id: string) =>
  nodeOf(doc, id).components.appearance.visible;

describe('show / hide shortcut (Shift+Cmd/Ctrl+H)', () => {
  it('hides a mixed selection, shows it again, one undo step each', async () => {
    const { doc, user } = await fixture(['a', 'b']);
    doc.getPages()[0]!.sceneGraph.updateComponent('b', 'appearance', {
      visible: false,
    });
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;

    // Any visible member hides the whole selection.
    await user.keyboard(`{${META}>}{Shift>}h{/Shift}{/${META}}`);
    await awaitWorkspaceActionsIdle(doc);
    expect([visible(doc, 'a'), visible(doc, 'b')]).toEqual([false, false]);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(visible(doc, 'c')).toBe(true);

    doc.undo.stopCapturing();
    await user.keyboard(`{${META}>}{Shift>}h{/Shift}{/${META}}`);
    await awaitWorkspaceActionsIdle(doc);
    expect([visible(doc, 'a'), visible(doc, 'b')]).toEqual([true, true]);
    expect(doc.undo.undoStackLength).toBe(baseline + 2);

    await doc.undo.undoAsync();
    expect([visible(doc, 'a'), visible(doc, 'b')]).toEqual([false, false]);
  });
});

describe('flip shortcuts (Shift+H / Shift+V)', () => {
  it.each([
    ['h', 'horizontal'],
    ['v', 'vertical'],
  ] as const)(
    'Shift+%s flips a single layer %s as one undo step',
    async (key, axis) => {
      const { doc, user } = await fixture(['a']);
      const before = { ...nodeOf(doc, 'a').components.transform };
      const baseline = doc.undo.undoStackLength;
      await user.keyboard(`{Shift>}${key}{/Shift}`);
      await awaitWorkspaceActionsIdle(doc);
      const expected = flipTransform(
        {
          flipHorizontal: before.flipHorizontal ?? false,
          rotation: before.rotation,
          skew: before.skew,
        },
        axis,
      );
      const after = nodeOf(doc, 'a').components.transform;
      expect(after.flipHorizontal ?? false).toBe(expected.flipHorizontal);
      expect(after.rotation).toBeCloseTo(expected.rotation);
      expect(doc.undo.undoStackLength).toBe(baseline + 1);
    },
  );

  it('flips a multi-selection across its shared box as one undo step', async () => {
    const { doc, user } = await fixture(['a', 'b']);
    const baseline = doc.undo.undoStackLength;
    const ax = nodeOf(doc, 'a').components.transform.x;
    const bx = nodeOf(doc, 'b').components.transform.x;
    await user.keyboard('{Shift>}h{/Shift}');
    await waitFor(() =>
      expect(nodeOf(doc, 'a').components.transform.flipHorizontal).toBe(true),
    );
    await awaitWorkspaceActionsIdle(doc);
    expect(nodeOf(doc, 'b').components.transform.flipHorizontal).toBe(true);
    // Mirrored across the pair: the two layers trade sides.
    expect(nodeOf(doc, 'a').components.transform.x).toBeGreaterThan(ax);
    expect(nodeOf(doc, 'b').components.transform.x).toBeLessThan(bx);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });
});
