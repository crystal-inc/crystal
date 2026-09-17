import { describe, expect, it, vi } from 'vitest';
import type {
  createDesignRunProductRuntime,
  DesignRunGatewayV2,
  createCheckpointProjection,
} from '@repo/product/design-agent';
const captured = vi.hoisted(() => ({
  projection: null as Parameters<typeof createCheckpointProjection>[0] | null,
  input: null as Parameters<typeof createDesignRunProductRuntime>[0] | null,
}));
vi.mock('@repo/product/design-agent', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@repo/product/design-agent')>();
  return {
    ...actual,
    createCheckpointProjection: (
      input: Parameters<typeof createCheckpointProjection>[0],
    ) => {
      captured.projection = input;
      return {};
    },
    createDesignRunProductRuntime: (
      input: Parameters<typeof createDesignRunProductRuntime>[0],
    ) => {
      captured.input = input;
      return { registry: {}, bindDocument: vi.fn() };
    },
  };
});
import {
  createNativeDesignAgentRuntime,
  type NativeDesignAgentRuntimeInput,
} from '../../src/design-agent/createNativeDesignAgentRuntime';

describe('native STEER uses authenticated request identity', () => {
  it('composes a document-scoped projection with mandatory server page identity', () => {
    let target = {
      documentId: 'document-a',
      logicalPageId: 'page-a',
      localScene: {},
    };
    createNativeDesignAgentRuntime({
      session: { getSnapshot: () => ({ status: 'authenticated' }) },
      localScene: { getTarget: () => target, subscribeTarget: () => () => {} },
      documentObserver: {},
      evidence: {},
      renderer: {},
      gateway: {},
    } as unknown as NativeDesignAgentRuntimeInput);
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
    createNativeDesignAgentRuntime({
      session: { getSnapshot: () => ({ status: 'authenticated' }) },
      localScene: {},
      documentObserver: {},
      evidence: {},
      renderer: {},
      gateway: { prepareSteer } as unknown as DesignRunGatewayV2,
    } as NativeDesignAgentRuntimeInput);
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
