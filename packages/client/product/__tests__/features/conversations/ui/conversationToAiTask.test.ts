import { describe, expect, it } from 'vitest';
import { conversationToAiTask } from '@/features/conversations/ui/conversationToAiTask';
import type { Conversation } from '@/features/conversations/domain/conversation';

const conversation: Conversation = {
  version: 1,
  id: 'conversation',
  workspaceId: 'workspace',
  title: 'Design',
  selectedModel: 'model',
  createdAt: 1,
  lastActivityAt: 2,
  lifecycle: 'active',
  continuationReference: 'session',
  turns: [
    {
      id: 'turn',
      createdAt: 1,
      status: 'completed',
      entries: [
        {
          kind: 'user-message',
          id: 'request',
          createdAt: 1,
          text: 'Create a page',
        },
        {
          kind: 'assistant-message',
          id: 'answer',
          createdAt: 2,
          parts: [
            { kind: 'text', phase: 'commentary', text: 'Building the layout.' },
            { kind: 'text', phase: 'unknown', text: 'Adding the cards.' },
            {
              kind: 'text',
              phase: 'final',
              text: 'The design is saved to canvas.',
            },
          ],
        },
      ],
    },
  ],
};

describe('durable conversation message boundaries', () => {
  it('keeps each assistant part as a separate ordered message after reload', () => {
    const task = conversationToAiTask(conversation);
    expect(
      task.messages.map(({ id, role, content }) => ({ id, role, content })),
    ).toEqual([
      { id: 'request', role: 'user', content: 'Create a page' },
      { id: 'answer', role: 'assistant', content: 'Building the layout.' },
      { id: 'answer:part:1', role: 'assistant', content: 'Adding the cards.' },
      {
        id: 'answer:part:2',
        role: 'assistant',
        content: 'The design is saved to canvas.',
      },
    ]);
    expect(task.messages.map((message) => message.phase)).toEqual([
      undefined,
      'commentary',
      'unknown',
      'final',
    ]);
    expect(task.messages[0]?.createdAt).toBe(1);
    expect(task.messages.map((message) => message.turnCompleted)).toEqual([
      undefined,
      true,
      true,
      true,
    ]);
    expect(
      conversationToAiTask(JSON.parse(JSON.stringify(conversation))).messages,
    ).toEqual(task.messages);
  });

  it('anchors a terminal notice below the last visible part', () => {
    const failed: Conversation = {
      ...conversation,
      turns: conversation.turns.map((turn) => ({
        ...turn,
        status: 'failed',
        error: 'The connection closed.',
      })),
    };
    const task = conversationToAiTask(failed);
    expect(task.conversationNotices?.[0]).toMatchObject({
      afterMessageId: 'answer:part:2',
    });
    expect(
      task.messages.some((message) => message.turnCompleted === true),
    ).toBe(false);
  });
});
