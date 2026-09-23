import { expect, it } from 'vitest';
import type { AgentTranscriptItem } from '@repo/api-contracts';
import type { AiChatMessage } from '@/features/ai-agent/domain/aiTask';
import {
  anchorConversationNotices,
  designReviewAnchor,
  mergeChatTranscript,
} from '@/features/editor/ai-chat/chatTimeline';

const messages: AiChatMessage[] = [
  {
    id: 'user',
    turnId: 'design',
    role: 'user',
    content: 'Create a design',
    createdAt: 10,
  },
  {
    id: 'commentary',
    turnId: 'design',
    role: 'assistant',
    phase: 'commentary',
    content: 'Starting the design',
  },
  {
    id: 'update',
    turnId: 'design',
    role: 'assistant',
    phase: 'commentary',
    content: 'The layout is ready',
  },
  {
    id: 'final',
    turnId: 'design',
    role: 'assistant',
    phase: 'final',
    content: 'The design is saved',
  },
  {
    id: 'next-user',
    turnId: 'follow-up',
    role: 'user',
    content: 'Create a design',
    createdAt: 50,
  },
  {
    id: 'next-final',
    turnId: 'follow-up',
    role: 'assistant',
    phase: 'final',
    content: 'Second design saved',
  },
];

it('keeps a failure below its streamed reply and before a later turn', () => {
  const durable = [messages[0]!, messages[4]!, messages[5]!];
  const streamed: AgentTranscriptItem[] = [
    {
      kind: 'message',
      id: 'failure-answer',
      role: 'assistant',
      content: 'The first design could not be completed.',
    },
  ];
  const turnByItem = { 'failure-answer': 'design' };
  const items = mergeChatTranscript(durable, streamed, turnByItem);
  const notices = anchorConversationNotices(
    [
      {
        id: 'failure',
        afterMessageId: 'user',
        kind: 'failed',
        message: 'The agent could not complete this turn',
      },
    ],
    items,
    durable,
    turnByItem,
  );
  expect(notices[0]?.afterMessageId).toBe('failure-answer');
  expect(items.map((item) => item.id)).toEqual([
    'user',
    'failure-answer',
    'next-user',
    'next-final',
  ]);
});

it('interleaves native activity between its durable messages in each turn', () => {
  const streamed: AgentTranscriptItem[] = [
    {
      kind: 'message',
      id: 'echo-user',
      role: 'user',
      content: 'Create a design',
    },
    {
      kind: 'message',
      id: 'echo-commentary',
      role: 'assistant',
      content: 'Starting the design',
    },
    {
      kind: 'activity',
      id: 'planning',
      label: 'Planning',
      status: 'completed',
    },
    {
      kind: 'message',
      id: 'echo-update',
      role: 'assistant',
      content: 'The layout is ready',
    },
    {
      kind: 'activity',
      id: 'polishing',
      label: 'Polishing',
      status: 'completed',
    },
    {
      kind: 'message',
      id: 'echo-final',
      role: 'assistant',
      content: 'The design is saved',
    },
  ];
  const turnByItem = Object.fromEntries(
    streamed.map((item) => [item.id, 'design']),
  );
  expect(
    mergeChatTranscript(messages, streamed, turnByItem).map((item) => item.id),
  ).toEqual([
    'user',
    'commentary',
    'planning',
    'update',
    'polishing',
    'final',
    'next-user',
    'next-final',
  ]);
});

it('places unanchored work after commentary but before the final answer', () => {
  expect(
    mergeChatTranscript(
      messages,
      [
        {
          kind: 'activity',
          id: 'working',
          label: 'Designing',
          status: 'completed',
        },
      ],
      { working: 'design' },
    ).map((item) => item.id),
  ).toEqual([
    'user',
    'commentary',
    'update',
    'working',
    'final',
    'next-user',
    'next-final',
  ]);
});

it('keeps restored design progress in its original turn after a new user message', () => {
  const items = mergeChatTranscript(messages, [], {});
  expect(designReviewAnchor(items, messages, undefined, 25)).toBe('final');
  expect(designReviewAnchor(items, messages, undefined, 60)).toBe('next-final');
});

it('keeps the submitted user message before a live assistant when the provider sends no user echo', () => {
  const assistant: AgentTranscriptItem = {
    kind: 'message',
    id: 'live-comment',
    role: 'assistant',
    content: 'Starting now',
  };
  expect(
    mergeChatTranscript([messages[0]!], [assistant], {
      'live-comment': 'design',
    }).map((item) => item.id),
  ).toEqual(['user', 'live-comment']);
});

it('places design progress after live opening commentary before it has become durable', () => {
  const native: AgentTranscriptItem[] = [
    {
      kind: 'message',
      id: 'commentary-live',
      role: 'assistant',
      content: 'Starting now',
    },
    {
      kind: 'activity',
      id: 'working-live',
      label: 'Designing',
      status: 'in-progress',
    },
  ];
  const items = mergeChatTranscript([messages[0]!], native, {
    'commentary-live': 'design',
    'working-live': 'design',
  });
  expect(designReviewAnchor(items, [messages[0]!], undefined, 25)).toBe(
    'working-live',
  );
  expect(
    designReviewAnchor(items.slice(0, 2), [messages[0]!], undefined, 25),
  ).toBeUndefined();
});
