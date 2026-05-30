import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useInspirationStore } from '@/features/editor/core/stores/inspiration';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';
import { useInspirationRun } from '@/features/editor/core/hooks/useInspiration';

function resetStores() {
  useSceneStore.setState({ graph: null } as never);
  useInspirationStore.getState().close();
  useAiAgentStore.setState({ lastInspirationSet: null });
}

beforeEach(resetStores);

afterEach(() => {
  cleanup();
  resetStores();
});

/** Side-effect-only harness: mounts the run hook. */
function Harness() {
  useInspirationRun();
  return null;
}

describe('useInspirationRun', () => {
  it('opens a session for a freshly-stashed inspiration set, choosing the base', async () => {
    const ids: string[] = [];
    const { doc } = await renderWithDoc(<Harness />, {
      setup: (d) => {
        const page = d.getPages()[0]!;
        for (const x of [0, 1504]) {
          const node = createNode('frame', { transform: { x, y: 0, width: 1440, height: 1024 } });
          page.sceneGraph.addNode(node, null);
          ids.push(node.id);
        }
      },
    });
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const [a0, a1] = ids;

    // Push set #1 via the aiAgent store, then let the subscriber fire.
    useAiAgentStore.setState({ lastInspirationSet: { proposalIds: [a0!, a1!], baseId: a0! } });

    const insp = useInspirationStore.getState();
    expect(insp.active).toBe(true);
    expect(insp.proposalIds).toEqual([a0!, a1!]);
    expect(insp.chosenId).toBe(a0!);
    expect(insp.baseX).toBe(0);
    // consumed once
    expect(useAiAgentStore.getState().lastInspirationSet).toBeNull();
  });

  it('auto-closes the prior phase (keeping its chosen) before opening a new set', async () => {
    const setOneIds: string[] = [];
    const setTwoIds: string[] = [];
    const { doc } = await renderWithDoc(<Harness />, {
      setup: (d) => {
        const page = d.getPages()[0]!;
        // set #1 frames at row x
        for (const x of [0, 1504]) {
          const node = createNode('frame', { transform: { x, y: 0, width: 1440, height: 1024 } });
          page.sceneGraph.addNode(node, null);
          setOneIds.push(node.id);
        }
        // set #2 frames
        for (const x of [0, 1504]) {
          const node = createNode('frame', { transform: { x, y: 2000, width: 1440, height: 1024 } });
          page.sceneGraph.addNode(node, null);
          setTwoIds.push(node.id);
        }
      },
    });
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const [a0, a1] = setOneIds;
    const [b0, b1] = setTwoIds;

    // Push set #1 — base is a0.
    useAiAgentStore.setState({ lastInspirationSet: { proposalIds: [a0!, a1!], baseId: a0! } });
    expect(useInspirationStore.getState().active).toBe(true);
    expect(useInspirationStore.getState().chosenId).toBe(a0!);

    // Choose the NON-base proposal (a1) so teardown should keep a1, remove a0.
    useInspirationStore.getState().choose(a1!);
    expect(useInspirationStore.getState().chosenId).toBe(a1!);

    // Push set #2 — auto-close the prior phase, then open set #2. The teardown
    // runs through an async atomic, so let microtasks flush.
    await act(async () => {
      useAiAgentStore.setState({ lastInspirationSet: { proposalIds: [b0!, b1!], baseId: b0! } });
      await Promise.resolve();
    });

    // Prior phase torn down: a0 removed, a1 kept + repositioned to baseX (0).
    expect(page.sceneGraph.getNode(a0!)).toBeUndefined();
    const keptPrior = page.sceneGraph.getNode(a1!);
    expect(keptPrior).toBeDefined();
    expect(keptPrior!.components.transform.x).toBe(0);

    // New session reflects set #2, choosing the new base.
    const insp = useInspirationStore.getState();
    expect(insp.active).toBe(true);
    expect(insp.proposalIds).toEqual([b0!, b1!]);
    expect(insp.chosenId).toBe(b0!);
    expect(useAiAgentStore.getState().lastInspirationSet).toBeNull();
  });

  it('ignores re-entrant sync invocations for the same pending set (no double open / double teardown)', async () => {
    const setOneIds: string[] = [];
    const setTwoIds: string[] = [];
    const { doc } = await renderWithDoc(<Harness />, {
      setup: (d) => {
        const page = d.getPages()[0]!;
        for (const x of [0, 1504]) {
          const node = createNode('frame', { transform: { x, y: 0, width: 1440, height: 1024 } });
          page.sceneGraph.addNode(node, null);
          setOneIds.push(node.id);
        }
        for (const x of [0, 1504]) {
          const node = createNode('frame', { transform: { x, y: 2000, width: 1440, height: 1024 } });
          page.sceneGraph.addNode(node, null);
          setTwoIds.push(node.id);
        }
      },
    });
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const [a0, a1] = setOneIds;
    const [b0, b1] = setTwoIds;

    // Prior phase ACTIVE — set #1 opened, choose the NON-base proposal (a1) so
    // teardown would remove a0 and reposition a1.
    useAiAgentStore.setState({ lastInspirationSet: { proposalIds: [a0!, a1!], baseId: a0! } });
    useInspirationStore.getState().choose(a1!);
    expect(useInspirationStore.getState().chosenId).toBe(a1!);

    // Spy on the inspiration store's `open` AND the scene graph `removeNode`.
    // Both should fire exactly once for the overlapping triggers.
    const openSpy = vi.spyOn(useInspirationStore.getState(), 'open');
    const removeSpy = vi.spyOn(page.sceneGraph, 'removeNode');

    // Push set #2 and, within the SAME tick (before the teardown await
    // resolves), fire a second store change for the SAME pending set. The
    // in-flight guard must drop the re-entrant invocation.
    await act(async () => {
      useAiAgentStore.setState({ lastInspirationSet: { proposalIds: [b0!, b1!], baseId: b0! } });
      // Re-trigger sync in the same tick while the teardown promise is pending.
      useAiAgentStore.setState({ lastInspirationSet: { proposalIds: [b0!, b1!], baseId: b0! } });
      await Promise.resolve();
      await Promise.resolve();
    });

    // The prior set #2 was opened exactly once.
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith({ proposalIds: [b0!, b1!], chosenId: b0!, baseX: 0 });

    // The prior teardown removed the rejected frame (a0) exactly once.
    expect(removeSpy.mock.calls.filter(([id]) => id === a0!)).toHaveLength(1);

    // Final state reflects set #2 once; set consumed.
    const insp = useInspirationStore.getState();
    expect(insp.active).toBe(true);
    expect(insp.proposalIds).toEqual([b0!, b1!]);
    expect(insp.chosenId).toBe(b0!);
    expect(useAiAgentStore.getState().lastInspirationSet).toBeNull();

    openSpy.mockRestore();
    removeSpy.mockRestore();
  });
});
