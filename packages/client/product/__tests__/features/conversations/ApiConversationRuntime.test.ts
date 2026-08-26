import { describe, expect, it, vi } from 'vitest';
import type { ConversationTurnEvent } from '@repo/api-contracts';
import { createApiConversationRuntime } from '@/features/conversations/runtime/ApiConversationRuntime';

async function* events(items: readonly ConversationTurnEvent[]) {
  yield* items;
}

describe('API conversation runtime', () => {
  it('projects native run events while returning exactly one durable terminal result', async () => {
    const projected = vi.fn();
    const complete = vi.fn(async () =>
      events([
        { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root-1' },
        {
          kind: 'agent.discovered',
          runId: 'run-1',
          node: {
            id: 'child-1',
            parentId: 'root-1',
            label: 'Canvas child',
            status: 'running',
            capabilities: { directInput: false, targetedStop: true },
          },
        },
        {
          kind: 'completed',
          continuationReference: 'opaque-reference',
          parts: [{ kind: 'text', phase: 'final', text: 'Root answer' }],
        },
      ]),
    );
    const runtime = createApiConversationRuntime(complete, vi.fn());

    await expect(
      runtime.completeTurn({
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        turnId: 'durable-turn-1',
        selectedModel: 'model-1',
        continuationReference: null,
        text: 'Persist me once',
        onAgentRunEvent: projected,
      }),
    ).resolves.toEqual({
      kind: 'completed',
      continuationReference: 'opaque-reference',
      parts: [{ kind: 'text', phase: 'final', text: 'Root answer' }],
    });
    expect(projected.mock.calls.map(([event]) => event.kind)).toEqual([
      'run.opened',
      'agent.discovered',
    ]);
    expect(complete).toHaveBeenCalledWith(
      {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        turnId: 'durable-turn-1',
        selectedModel: 'model-1',
        continuationReference: null,
        text: 'Persist me once',
      },
      undefined,
    );
  });

  it('fails closed when the stream ends without a durable terminal result', async () => {
    const runtime = createApiConversationRuntime(
      async () =>
        events([{ kind: 'run.opened', runId: 'run-1', rootNodeId: 'root-1' }]),
      vi.fn(),
    );

    await expect(
      runtime.completeTurn({
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        turnId: 'durable-turn-1',
        selectedModel: 'model-1',
        continuationReference: null,
        text: 'Prompt',
      }),
    ).rejects.toThrow('without a terminal result');
  });
});
