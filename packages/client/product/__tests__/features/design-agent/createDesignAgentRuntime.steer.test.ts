import { describe, expect, it, vi } from 'vitest';
import type { DesignRunGatewayV2 } from '@/features/design-agent/transport/designRunGateway';
import type { createDesignRunProductRuntime } from '@/features/design-agent/runtime/designRunRuntime';
import type { createCheckpointProjection } from '@/features/design-agent/checkpoints/checkpointProjection';

const captured = vi.hoisted(() => ({
  projection: null as Parameters<typeof createCheckpointProjection>[0] | null,
  input: null as Parameters<typeof createDesignRunProductRuntime>[0] | null,
}));
vi.mock(
  '@/features/design-agent/runtime/designRunRuntime',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/features/design-agent/runtime/designRunRuntime')
      >();
    return {
      ...actual,
      createDesignRunProductRuntime: (
        input: Parameters<typeof createDesignRunProductRuntime>[0],
      ) => {
        captured.input = input;
        return {
          registry: {},
          bindDocument: vi.fn(),
          disposeApplication: vi.fn(),
        };
      },
    };
  },
);
vi.mock(
  '@/features/design-agent/checkpoints/checkpointProjection',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/features/design-agent/checkpoints/checkpointProjection')
      >();
    return {
      ...actual,
      createCheckpointProjection: (
        input: Parameters<typeof createCheckpointProjection>[0],
      ) => {
        captured.projection = input;
        return {};
      },
    };
  },
);
import {
  createDesignAgentRuntime,
  type DesignAgentRuntimeInput,
} from '@/features/design-agent/composition/createDesignAgentRuntime';

describe('design agent runtime STEER identity and projection scope', () => {
  it('composes a document-scoped projection with mandatory server page identity', () => {
    let target = {
      documentId: 'document-a',
      logicalPageId: 'page-a',
      localScene: {},
    };
    createDesignAgentRuntime({
      session: { getSnapshot: () => ({ status: 'authenticated' }) },
      localScene: { getTarget: () => target, subscribeTarget: () => () => {} },
      documentObserver: {},
      evidence: {},
      renderer: {},
      gateway: {},
    } as unknown as DesignAgentRuntimeInput);
    captured.input!.checkpointProjection.forDocument({
      workspaceId: 'workspace-a',
      documentId: 'document-a',
    });
    expect(captured.projection!.requirePageIdentity).toBe(true);
    expect(captured.projection!.getTarget()).toBe(target);
    target = { ...target, documentId: 'document-b' };
    expect(captured.projection!.getTarget()).toBeNull();
  });

  it('passes exact run fences and abort signal to preparation instead of hashing display text locally', async () => {
    const identity = {
      intentRevisionId: 'server-intent-revision',
      intentHash: `sha256:${'a'.repeat(64)}`,
    };
    const prepareSteer = vi.fn(async () => identity);
    createDesignAgentRuntime({
      session: { getSnapshot: () => ({ status: 'authenticated' }) },
      localScene: {},
      documentObserver: {},
      evidence: {},
      renderer: {},
      gateway: { prepareSteer } as unknown as DesignRunGatewayV2,
    } as DesignAgentRuntimeInput);
    const callback = captured.input!.createSteeredIntentIdentity;
    const state = {
      runId: 'run-restored',
      fences: { intentRevisionId: 'old', intentRevision: 3 },
    } as Parameters<typeof callback>[1];
    const signal = new AbortController().signal;
    expect(await callback('A green dashboard', state, signal)).toEqual(
      identity,
    );
    expect(prepareSteer).toHaveBeenCalledWith(
      {
        runId: state.runId,
        expectedFences: state.fences,
        userText: 'A green dashboard',
      },
      signal,
    );
  });
});
