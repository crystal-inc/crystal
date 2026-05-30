import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { cleanup, within } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useInspirationStore } from '@/features/editor/core/stores/inspiration';
import { useInspiration } from '@/features/editor/core/hooks/useInspiration';

beforeEach(() => {
  useSceneStore.setState({ graph: null } as never);
  useInspirationStore.getState().close();
});

afterEach(() => {
  cleanup();
  useSceneStore.setState({ graph: null } as never);
  useInspirationStore.getState().close();
});

/** Tiny harness: exposes the hook's `close` behind a button. */
function Harness() {
  const { close } = useInspiration();
  return (
    <button type="button" onClick={() => void close()}>
      Close inspiration
    </button>
  );
}

describe('close inspiration teardown', () => {
  it('keeps the chosen frame at baseX, removes the rest, in one undo step', async () => {
    const ids: string[] = [];
    const { doc, user, container } = await renderWithDoc(<Harness />, {
      setup: (d) => {
        const page = d.getPages()[0]!;
        const xs = [0, 1504, 3008, 4512];
        for (const x of xs) {
          const node = createNode('frame', {
            transform: { x, y: 0, width: 1440, height: 1024 },
          });
          page.sceneGraph.addNode(node, null);
          ids.push(node.id);
        }
      },
    });

    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const [f0, f1, f2, f3] = ids;

    // Open a session choosing a NON-base proposal (f2).
    useInspirationStore.getState().open({
      proposalIds: [f0!, f1!, f2!, f3!],
      chosenId: f2!,
      baseX: 0,
    });

    await user.click(within(container).getByRole('button', { name: 'Close inspiration' }));

    // Non-chosen frames are gone; chosen frame survives, repositioned to baseX.
    expect(page.sceneGraph.getNode(f0!)).toBeUndefined();
    expect(page.sceneGraph.getNode(f1!)).toBeUndefined();
    expect(page.sceneGraph.getNode(f3!)).toBeUndefined();
    const chosen = page.sceneGraph.getNode(f2!);
    expect(chosen).toBeDefined();
    expect(chosen!.components.transform.x).toBe(0);

    // Session reset.
    expect(useInspirationStore.getState().active).toBe(false);

    // One atomic, labeled.
    expect(doc.undo.peekUndoLabel()).toBe('Wybierz wariant');

    // One undo step reverts the whole teardown.
    doc.undo.undo();
    expect(page.sceneGraph.getNode(f0!)).toBeDefined();
    expect(page.sceneGraph.getNode(f1!)).toBeDefined();
    expect(page.sceneGraph.getNode(f3!)).toBeDefined();
    expect(page.sceneGraph.getNode(f2!)!.components.transform.x).toBe(3008);
  });

  it('no-op teardown (still resets state) when no chosen id', async () => {
    const { doc, user, container } = await renderWithDoc(<Harness />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const baselineUndo = doc.undo.peekUndoLabel();

    // active but no chosenId yet → hook's close should NOT write, only reset.
    useInspirationStore.setState({
      active: true,
      proposalIds: ['x'],
      chosenId: null,
      baseX: 0,
    } as never);

    await user.click(within(container).getByRole('button', { name: 'Close inspiration' }));

    expect(doc.undo.peekUndoLabel()).toBe(baselineUndo);
    expect(useInspirationStore.getState().active).toBe(false);
  });
});
