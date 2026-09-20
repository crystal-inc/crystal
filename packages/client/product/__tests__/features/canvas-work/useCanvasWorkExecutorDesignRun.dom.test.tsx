import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import {
  SpecializedWorkExecutorCapabilitySchema,
  type SpecializedWorkExecutorEvent,
  type SpecializedWorkScopeOpenedEvent,
} from '@repo/api-contracts/specialized-work';
import type { CanvasWorkTargetIdentity } from '@/features/canvas-work/canvasWorkTargetOwnership';
import { designSource } from './_designSource';
import { useCanvasWorkExecutor } from '@/features/canvas-work/useCanvasWorkExecutor';
import {
  createDesignRunCanvasGeneration,
  type DesignRunCanvasGenerationSourceV2,
} from '@/features/design-agent/canvas-work/designRunCanvasGeneration';

const api = vi.hoisted(() => ({
  observe: vi.fn<() => Promise<AsyncIterable<SpecializedWorkExecutorEvent>>>(),
  settle: vi.fn(async (_input: unknown) => true),
}));

vi.mock('@/shared/api/client', () => ({
  apiClient: { specializedWork: api },
}));

function RuntimeOwner({
  getTarget,
  source,
  opened,
}: {
  getTarget: () => CanvasWorkTargetIdentity | null;
  source?: DesignRunCanvasGenerationSourceV2;
  opened: SpecializedWorkScopeOpenedEvent;
}) {
  const canvas = useCanvasWorkExecutor(
    getTarget,
    source ? () => createDesignRunCanvasGeneration(source) : undefined,
  );
  return (
    <button
      type='button'
      onClick={() => {
        void canvas.connectScope(opened, new AbortController().signal);
      }}
    >
      Create Netflix design
    </button>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('React owner → specialized work → durable design run', () => {
  it.each([false, true])(
    'starts generation and returns the persistence receipt (StrictMode: %s)',
    async (reactStrictMode) => {
      const doc = await WorkspaceTesting.open({ workspaceId: 'workspace-1' });
      const page = doc.getPages()[0]!;
      const opened: SpecializedWorkScopeOpenedEvent = {
        kind: 'specialized-work.scope-opened',
        capability: SpecializedWorkExecutorCapabilitySchema.parse(
          'executor-capability-12345678901234567890',
        ),
        scope: {
          conversationId: 'conversation-1',
          workspaceId: doc.id,
          rootRunId: 'root-1',
          target: { kind: 'canvas', canvasTargetId: page.id },
        },
      };
      api.observe.mockImplementation(async () =>
        (async function* () {
          yield {
            kind: 'execute' as const,
            request: {
              invocationId: 'invocation-1',
              kind: 'canvas-generation' as const,
              prompt: 'create netflix-like design',
              model: 'frontier-model',
              scope: opened.scope,
            },
          };
        })(),
      );
      const { source, start } = designSource();
      const view = render(
        <RuntimeOwner
          getTarget={() => ({ doc, page })}
          source={source}
          opened={opened}
        />,
        { reactStrictMode },
      );
      try {
        await userEvent.setup().click(
          screen.getByRole('button', {
            name: 'Create Netflix design',
          }),
        );
        await waitFor(() => expect(api.settle).toHaveBeenCalledOnce());
        expect(api.settle.mock.calls[0]?.[0]).toMatchObject({
          capability: opened.capability,
          result: {
            kind: 'committed',
            invocationId: 'invocation-1',
            runId: 'run-1',
            transactionId: 'transaction-1',
            committedRevision: 'revision-8',
          },
        });
        expect(start).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            prompt: 'create netflix-like design',
            requestedModel: 'frontier-model',
          }),
        );
      } finally {
        view.unmount();
        await doc.destroy();
      }
    },
  );
});

it('reports unavailable AI work without changing or disabling the local document', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'workspace-local' });
  const page = doc.getPages()[0]!;
  const opened: SpecializedWorkScopeOpenedEvent = {
    kind: 'specialized-work.scope-opened',
    capability: SpecializedWorkExecutorCapabilitySchema.parse(
      'executor-local-12345678901234567890',
    ),
    scope: {
      conversationId: 'conversation-local',
      workspaceId: doc.id,
      rootRunId: 'root-local',
      target: { kind: 'canvas', canvasTargetId: page.id },
    },
  };
  api.observe.mockImplementation(async () =>
    (async function* () {
      yield {
        kind: 'execute' as const,
        request: {
          invocationId: 'invocation-local',
          kind: 'canvas-generation' as const,
          prompt: 'Create a design',
          model: 'model-1',
          scope: opened.scope,
        },
      };
    })(),
  );
  const revision = doc.getRevision();
  const view = render(
    <RuntimeOwner getTarget={() => ({ doc, page })} opened={opened} />,
  );
  try {
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Create Netflix design' }));
    await waitFor(() => expect(api.settle).toHaveBeenCalledOnce());
    expect(api.settle.mock.calls[0]?.[0]).toMatchObject({
      capability: opened.capability,
      result: {
        kind: 'failed',
        invocationId: 'invocation-local',
        failure: {
          runId: null,
          code: 'DESIGN_RUNTIME_UNAVAILABLE',
          canonicalChange: 'none',
        },
      },
    });
    expect(doc.getRevision()).toBe(revision);
    const node = createTestNode('rect');
    await doc.atomic('Draw rectangle', () => page.sceneGraph.addNode(node));
    expect(page.sceneGraph.getNode(node.id)).toBeDefined();
  } finally {
    view.unmount();
    await doc.destroy();
  }
});
