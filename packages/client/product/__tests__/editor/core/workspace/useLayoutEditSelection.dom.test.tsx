import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { componentFieldTarget } from '@repo/engine/nodes';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { createTestNode } from '@repo/engine/testing';
import {
  attachLiveTestScene,
  clearLiveTestScene,
  PropertyPanelSelectionHarness,
} from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../_test-utils';
import { useLayoutEditSelection } from '@/features/editor/core/workspace/useLayoutEditSession';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';

const WIDTH = componentFieldTarget('transform', ['width']);

function FailClosedEdit({ selection }: { selection: PropertyPanelSelection }) {
  const edit = useLayoutEditSelection(selection.targets);
  return (
    <button
      type='button'
      onClick={() =>
        edit('Incomplete batch', ({ target, node }) =>
          node.id === 'valid'
            ? createSetPropertyIntent(target, WIDTH, 240)
            : undefined,
        )
      }
    >
      Attempt incomplete batch
    </button>
  );
}

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

describe('useLayoutEditSelection', () => {
  it('commits zero targets and creates no undo entry when one target has no intents', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['valid', 'invalid']}
        component={FailClosedEdit}
      />,
      {
        setup: (workspace) => {
          const graph = attachLiveTestScene(workspace).sceneGraph;
          graph.addNode({ ...createTestNode('rect'), id: 'valid' });
          graph.addNode({ ...createTestNode('rect'), id: 'invalid' });
        },
      },
    );
    const graph = doc.getPages()[0]!.sceneGraph;
    const before = graph.getNode('valid')!.components.transform.width;
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;

    await user.click(
      screen.getByRole('button', { name: 'Attempt incomplete batch' }),
    );

    expect(graph.getNode('valid')!.components.transform.width).toBe(before);
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });
});
