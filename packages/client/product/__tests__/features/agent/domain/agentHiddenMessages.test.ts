import { normalizeAgentTimelineEvent } from '@/features/agent/compatibility';
import { AgentSessionEventPayloadSchema } from '@repo/api-contracts';
import { expect, it } from 'vitest';
import { buildAgentChatView } from '@/features/agent/domain/agentChatView';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
  type AgentTimelineEvent,
} from '@/features/agent/domain/agentTimeline';

const text = 'Technical preview setup instruction';
const presentation = 'hidden' as const;
const event = (seq: number, payload: unknown): AgentTimelineEvent =>
  normalizeAgentTimelineEvent({
    seq,
    turnId: 'setup',
    sessionPath: [],
    createdAt: '2026-11-07T12:00:00.000Z',
    payload: AgentSessionEventPayloadSchema.parse(payload),
  })!;

it('hides the accepted startup message before its durable event arrives', () => {
  const pending = [{ turnId: 'setup', text, presentation }];
  expect(
    buildAgentChatView({ timeline: EMPTY_AGENT_TIMELINE, pending })[0],
  ).toMatchObject({
    userText: null,
    phase: 'queued',
  });
  const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
    event(1, { kind: 'turn.started', ordinal: 1 }),
  ]);
  expect(buildAgentChatView({ timeline, pending })[0]?.userText).toBeNull();
});

it('keeps the instruction hidden after replay while showing agent work and questions', () => {
  const events = [
    event(1, {
      kind: 'turn.queued',
      ordinal: 1,
      text,
      presentation,
      attachmentIds: [],
    }),
    event(2, { kind: 'turn.started', ordinal: 1 }),
    event(3, {
      kind: 'tool.started',
      step: 0,
      toolCallId: 'inspect',
      name: 'terminal',
      subject: null,
      count: 1,
    }),
    event(4, {
      kind: 'message.delta',
      step: 1,
      attempt: 1,
      delta: 'Which app should I start?',
    }),
  ];
  // A fresh fold is also the path used when reopening the conversation.
  const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, events);
  const [view] = buildAgentChatView({ timeline, pending: [] });
  expect(view?.userText).toBeNull();
  expect(view?.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'tool', name: 'terminal' }),
      expect.objectContaining({
        kind: 'text',
        text: 'Which app should I start?',
      }),
    ]),
  );
  expect(timeline.turns[0]?.userText).toBe(text);
});

it('hides technical follow-ups while keeping ordinary user replies visible', () => {
  const events = [
    event(1, {
      kind: 'turn.queued',
      ordinal: 1,
      text: 'Start my project',
      attachmentIds: [],
    }),
    event(2, {
      kind: 'message.received',
      messageId: 'technical',
      text,
      presentation,
      pending: true,
      attachmentIds: [],
    }),
  ];
  let timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, events);
  expect(
    buildAgentChatView({ timeline, pending: [] })[0]?.pendingMessages,
  ).toEqual([]);
  timeline = foldAgentEvents(timeline, [
    event(3, { kind: 'message.delivered', messageId: 'technical' }),
    event(4, {
      kind: 'message.received',
      messageId: 'reply',
      text: 'The landing app',
      attachmentIds: [],
    }),
  ]);
  const [view] = buildAgentChatView({ timeline, pending: [] });
  expect(view?.userText).toBe('Start my project');
  expect(
    view?.items.filter((item) => item.kind === 'user-message'),
  ).toMatchObject([{ text: 'The landing app' }]);
});
