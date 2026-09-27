import type { NodeType } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEditorDocumentObserver } from '../../../../src/features/design-agent/composition/editorDocumentObserver';
import {
  attachSceneGraph,
  useSceneStore,
} from '../../../../src/features/editor/core/stores/scene';
import { useSelectionStore } from '../../../../src/features/editor/core/stores/selection';

const scope = { workspaceId: 'workspace-1', documentId: 'document-1' };
let detach: () => void = () => undefined;

function node(id: string, type: NodeType) {
  return { ...createTestNode(type), id, name: id };
}

beforeEach(() => {
  // hero > title, then other — two page roots in that order.
  const graph = createStandaloneSceneGraph();
  graph.addNode(node('hero', 'frame'), null);
  graph.addNode(node('title', 'rect'), 'hero');
  graph.addNode(node('other', 'frame'), null);
  detach = attachSceneGraph(graph);
});

afterEach(() => {
  detach();
  useSceneStore.setState({ graph: null });
  useSelectionStore.getState().clearSelection();
});

const ownedRootIds = () =>
  createEditorDocumentObserver().getSnapshot(scope).ownedRootIds;

describe('AI document observation · owned roots', () => {
  it('hands the run the page root a nested selection lives under', () => {
    useSelectionStore.getState().setSelection(nodeSceneTargets(['title']));
    expect(ownedRootIds()).toEqual(['hero']);
  });

  it('owns nothing when nothing is selected', () => {
    useSelectionStore.getState().clearSelection();
    expect(ownedRootIds()).toEqual([]);
  });

  it('lists each selected root once, in page order rather than selection order', () => {
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets(['other', 'title', 'hero']));
    expect(ownedRootIds()).toEqual(['hero', 'other']);
  });
});
