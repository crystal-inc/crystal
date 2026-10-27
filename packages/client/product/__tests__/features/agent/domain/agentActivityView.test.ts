import type {
  AgentSessionEvent,
  AgentSessionEventPayload,
} from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import { buildAgentActivityView } from '@/features/agent/domain/agentActivityView';
import {
  buildAgentChatView,
  type AgentChatTurnView,
} from '@/features/agent/domain/agentChatView';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvent,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';

const event = (
  seq: number,
  payload: AgentSessionEventPayload,
  sessionPath: string[] = [],
): AgentSessionEvent => ({
  seq,
  payload,
  sessionPath,
  turnId: sessionPath.length ? 'child-turn' : 'turn',
  createdAt: '2026-10-08T10:00:00.000Z',
});
const turnView = (events: readonly AgentSessionEvent[]) =>
  buildAgentChatView({
    timeline: foldAgentEvents(EMPTY_AGENT_TIMELINE, events),
    pending: [],
  })[0]!;
const labels = (turn: AgentChatTurnView) =>
  buildAgentActivityView(turn).history.map((item) =>
    item.kind === 'notice'
      ? item.notice.message
      : item.kind === 'text' || item.kind === 'user-message'
        ? item.text
        : item.label,
  );
const started = event(1, { kind: 'turn.started', ordinal: 1 });
const editing = event(2, {
  kind: 'tool.started',
  step: 0,
  toolCallId: 'edit',
  name: 'edit',
  subject: 'Hero',
  count: 1,
});
const edited = event(3, {
  kind: 'tool.completed',
  toolCallId: 'edit',
  name: 'edit',
  subject: 'Hero',
  count: 1,
  changedIds: ['hero'],
  lint: null,
});
const writing = event(4, {
  kind: 'message.delta',
  step: 1,
  attempt: 1,
  delta: 'Done',
});
const written = event(5, { kind: 'message.completed', step: 1, text: 'Done.' });
const completed = event(6, { kind: 'turn.completed' });

describe('agent activity view', () => {
  it('archives native commentary after steering and leaves only the last native message outside Worked', () => {
    const events = [
      started,
      event(2, { kind: 'message.received', messageId: 'steer', text: 'Use green', attachmentIds: [] }),
      event(3, { kind: 'message.delta', step: 0, attempt: 1, messageId: 'commentary', delta: 'Checking the canvas.' }),
      event(4, { kind: 'message.delta', step: 0, attempt: 1, messageId: 'final', delta: '\n\nDone.' }),
      event(5, { kind: 'message.completed', step: 0, text: 'Checking the canvas.\n\nDone.' }),
      completed,
    ];
    const live = buildAgentActivityView(turnView(events.slice(0, 4)));
    expect(live.messages.map(item => item.kind === 'text' || item.kind === 'user-message' ? item.text : '')).toEqual(['Use green', 'Checking the canvas.', '\n\nDone.']);
    const done = buildAgentActivityView(turnView(events));
    expect(done.messages).toMatchObject([{ kind: 'text', text: '\n\nDone.' }]);
    expect(labels(turnView(events))).toEqual(expect.arrayContaining(['Use green', 'Checking the canvas.']));
    expect(new Set([...done.messages, ...done.history].map(item => item.key)).size).toBe(done.messages.length + done.history.length);
  });

  it('archives steered input and earlier answers in work chronology, retaining the final distinct answer', () => {
    const events = [
      started,
      event(2, {
        kind: 'message.completed',
        step: 0,
        text: 'I will create red text.',
      }),
      event(3, {
        kind: 'message.received',
        messageId: 'm1',
        text: 'Actually green',
        attachmentIds: ['reference'],
      }),
      event(4, {
        kind: 'tool.started',
        step: 1,
        toolCallId: 'edit',
        name: 'edit',
        subject: null,
        count: 1,
      }),
      event(5, {
        kind: 'tool.completed',
        toolCallId: 'edit',
        name: 'edit',
        subject: null,
        count: 1,
        changedIds: ['text'],
        lint: null,
      }),
      event(6, {
        kind: 'message.received',
        messageId: 'm2',
        text: 'And bold',
        attachmentIds: [],
      }),
      event(7, {
        kind: 'message.completed',
        step: 2,
        text: 'Created green, bold text. You can edit it on the canvas.',
      }),
    ];
    const active = buildAgentActivityView(turnView(events));
    expect(
      active.messages.map((item) =>
        item.kind === 'text' || item.kind === 'user-message'
          ? item.text
          : item.kind,
      ),
    ).toEqual([
      'I will create red text.',
      'Actually green',
      'And bold',
      'Created green, bold text. You can edit it on the canvas.',
    ]);
    expect(
      active.history.some(
        (item) => item.kind === 'text' || item.kind === 'user-message',
      ),
    ).toBe(false);
    const finished = buildAgentActivityView(
      turnView([...events, event(8, { kind: 'turn.completed' })]),
    );
    expect(finished.messages).toEqual([
      {
        kind: 'text',
        key: 'text:2',
        text: 'Created green, bold text. You can edit it on the canvas.',
        streaming: false,
      },
    ]);
    expect(
      finished.history.filter((item) => item.kind !== 'status'),
    ).toMatchObject([
      { kind: 'text', text: 'I will create red text.' },
      { kind: 'user-message', text: 'Actually green', attachmentCount: 1 },
      { kind: 'tool', key: 'tool:edit' },
      { kind: 'user-message', text: 'And bold' },
    ]);
  });

  it('retains both distinct answers outside work for a turn without steering', () => {
    const activity = buildAgentActivityView(
      turnView([
        started,
        event(2, {
          kind: 'message.completed',
          step: 0,
          text: 'Preparing the design.',
        }),
        event(3, {
          kind: 'message.completed',
          step: 1,
          text: 'Created the design.',
        }),
        event(4, { kind: 'turn.completed' }),
      ]),
    );
    expect(activity.messages).toMatchObject([
      { kind: 'text', text: 'Preparing the design.' },
      { kind: 'text', text: 'Created the design.' },
    ]);
    expect(activity.history.some((item) => item.kind === 'text')).toBe(false);
  });

  it('retains the immutable activity trace while only the current message grows', () => {
    const previous = foldAgentEvents(EMPTY_AGENT_TIMELINE, [started, writing]);
    const next = foldAgentEvent(
      previous,
      event(5, {
        kind: 'message.delta',
        step: 1,
        attempt: 1,
        delta: '.',
      }),
    );
    expect(next.turns[0]!.activity).toBe(previous.turns[0]!.activity);
    expect(next.turns[0]!.items).not.toBe(previous.turns[0]!.items);
    expect(
      labels(buildAgentChatView({ timeline: next, pending: [] })[0]!),
    ).toEqual(['Thinking']);
  });

  it('moves prior generic activities into history as tools and writing replace the current row', () => {
    expect(buildAgentActivityView(turnView([started]))).toMatchObject({
      current: { label: 'Thinking…' },
      history: [],
    });
    const editView = buildAgentActivityView(turnView([started, editing]));
    expect(editView.current).toMatchObject({
      key: 'tool:edit',
      label: 'Editing: Hero…',
    });
    expect(editView.history.map((item) => item.kind)).toEqual([
      'status',
      'tool',
    ]);
    expect(labels(turnView([started, editing, edited]))).toEqual([
      'Thinking',
      'Editing: Hero · 1 layer',
    ]);
    expect(
      buildAgentActivityView(turnView([started, editing, edited])).current,
    ).toMatchObject({ label: 'Thinking…' });
    const writingView = turnView([started, editing, edited, writing]);
    expect(buildAgentActivityView(writingView).current).toMatchObject({
      label: 'Writing…',
    });
    expect(labels(writingView)).toEqual([
      'Thinking',
      'Editing: Hero · 1 layer',
      'Thinking',
    ]);
    const done = turnView([
      started,
      editing,
      edited,
      writing,
      written,
      completed,
    ]);
    expect(buildAgentActivityView(done).current).toBeNull();
    expect(labels(done)).toEqual([
      'Thinking',
      'Editing: Hero · 1 layer',
      'Thinking',
      'Writing',
      'Thinking',
    ]);
    expect(done.items.filter((item) => item.kind === 'text')).toEqual([
      { kind: 'text', key: 'text:1', text: 'Done.', streaming: false },
    ]);
  });

  it('reconstructs the same activity history from replay without repeating statuses per text delta', () => {
    const events = [
      started,
      editing,
      edited,
      writing,
      event(5, { kind: 'message.delta', step: 1, attempt: 1, delta: '.' }),
      event(6, { kind: 'turn.completed' }),
    ];
    const live = events.reduce(foldAgentEvent, EMPTY_AGENT_TIMELINE);
    const replay = foldAgentEvents(EMPTY_AGENT_TIMELINE, events);
    expect(buildAgentChatView({ timeline: live, pending: [] })).toEqual(
      buildAgentChatView({ timeline: replay, pending: [] }),
    );
    expect(labels(turnView(events))).toEqual([
      'Thinking',
      'Editing: Hero · 1 layer',
      'Thinking',
      'Writing',
    ]);
    expect(foldAgentEvents(replay, events)).toBe(replay);
  });

  it('follows the latest concurrent child tool after the spawn tool has completed', () => {
    const spawn = event(2, {
      kind: 'tool.started',
      step: 0,
      toolCallId: 'spawn',
      name: 'spawn_agents',
      subject: null,
      count: 2,
    });
    const child = (seq: number, id: string, index: number) =>
      event(seq, {
        kind: 'agent.spawned',
        childSessionId: id,
        childTurnId: `${id}-turn`,
        toolCallId: 'spawn',
        index,
        frameId: `frame-${id}`,
        name: null,
        brief: 'Build a card',
        modelId: 'test',
      });
    const events = [
      started,
      spawn,
      child(3, 'a', 0),
      child(4, 'b', 1),
      event(5, {
        kind: 'tool.completed',
        toolCallId: 'spawn',
        name: 'spawn_agents',
        subject: null,
        count: 2,
        changedIds: [],
        lint: null,
      }),
      event(
        6,
        {
          kind: 'tool.started',
          step: 0,
          toolCallId: 'read',
          name: 'read',
          subject: null,
          count: 0,
        },
        ['a'],
      ),
      event(
        7,
        {
          kind: 'tool.started',
          step: 0,
          toolCallId: 'edit',
          name: 'edit',
          subject: 'Card',
          count: 1,
        },
        ['b'],
      ),
    ];
    const view = buildAgentActivityView(turnView(events));
    expect(view.current).toMatchObject({
      key: 'b/tool:edit',
      label: 'Editing: Card…',
    });
    expect(view.history.map((item) => item.kind)).toEqual(['status', 'tool']);
    const afterMessage = turnView([
      ...events,
      event(8, {
        kind: 'message.delta',
        step: 1,
        attempt: 1,
        delta: 'The agents are building the cards.',
      }),
      event(9, {
        kind: 'message.completed',
        step: 1,
        text: 'The agents are building the cards.',
      }),
    ]);
    expect(buildAgentActivityView(afterMessage).current).toMatchObject({
      key: 'b/tool:edit',
      label: 'Editing: Card…',
    });
    expect(labels(afterMessage)).toEqual(['Thinking', 'Subagents', 'Writing']);
    const resumed = turnView([
      ...events,
      event(
        8,
        {
          kind: 'tool.completed',
          toolCallId: 'edit',
          name: 'edit',
          subject: 'Card',
          count: 1,
          changedIds: [],
          lint: null,
        },
        ['b'],
      ),
    ]);
    expect(buildAgentActivityView(resumed).current).toMatchObject({
      key: 'a/tool:read',
      label: 'Reading page…',
    });
  });

  it.each(['turn.completed', 'turn.cancelled', 'turn.failed'] as const)(
    'stops the current activity on %s and keeps the prior history',
    (kind) => {
      const payload: AgentSessionEventPayload =
        kind === 'turn.failed' ? { kind, code: 'internal' } : { kind };
      const view = buildAgentActivityView(
        turnView([started, writing, event(5, payload)]),
      );
      expect(view.current).toBeNull();
      expect(view.history).toEqual([
        { kind: 'status', key: 'activity:1', label: 'Thinking' },
        { kind: 'status', key: 'activity:4', label: 'Writing' },
      ]);
    },
  );

  it('supports old turn fixtures by deriving running tools, writing, and queued status', () => {
    const oldView = (events: readonly AgentSessionEvent[]) => {
      const { activity: _activity, ...view } = turnView(events);
      return view;
    };
    expect(
      buildAgentActivityView(oldView([started, editing])).current,
    ).toMatchObject({ label: 'Editing: Hero…' });
    expect(
      buildAgentActivityView(oldView([started, writing])).current,
    ).toMatchObject({ label: 'Writing…' });
    expect(buildAgentActivityView(oldView([started])).current).toMatchObject({
      label: 'Thinking…',
    });
    const pending = buildAgentChatView({
      timeline: EMPTY_AGENT_TIMELINE,
      pending: [{ turnId: 'p', text: 'Hi' }],
    })[0]!;
    expect(buildAgentActivityView(pending).current).toMatchObject({
      label: 'Starting…',
    });
    const queued = turnView([
      event(1, {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Hi',
        attachmentIds: [],
      }),
    ]);
    expect(buildAgentActivityView(queued).current).toMatchObject({
      label: 'Queued',
    });
  });

  it('does not replace real tool activity with a discarded delta for a final message', () => {
    const events = [
      started,
      event(2, {
        kind: 'message.completed',
        step: 0,
        text: 'I will edit the hero.',
      }),
      event(3, {
        kind: 'tool.started',
        step: 1,
        toolCallId: 'edit',
        name: 'edit',
        subject: 'Hero',
        count: 1,
      }),
      event(4, { kind: 'message.delta', step: 0, attempt: 1, delta: 'late' }),
    ];
    expect(buildAgentActivityView(turnView(events)).current).toMatchObject({
      label: 'Editing: Hero…',
    });
    expect(labels(turnView(events))).toEqual(['Thinking', 'Editing: Hero']);
  });

  it('uses active image tool facts immediately and returns to thinking when the tool fails', () => {
    const events = [
      started,
      event(2, {
        kind: 'tool.started',
        step: 0,
        toolCallId: 'photos',
        name: 'search_images',
        subject: null,
        count: 0,
      }),
    ];
    expect(buildAgentActivityView(turnView(events)).current).toMatchObject({
      key: 'tool:photos',
      label: 'Searching photos (Pexels)…',
    });
    const failed = turnView([
      ...events,
      event(3, {
        kind: 'tool.failed',
        toolCallId: 'photos',
        name: 'search_images',
        code: 'unavailable',
      }),
    ]);
    expect(buildAgentActivityView(failed).current).toMatchObject({
      label: 'Thinking…',
    });
    expect(buildAgentActivityView(failed).history).toEqual([
      expect.objectContaining({ kind: 'status', label: 'Thinking' }),
      expect.objectContaining({ kind: 'tool', status: 'failed' }),
    ]);
  });

  it('ends Writing when a streamed message completes while keeping its text and prior activity', () => {
    const turn = turnView([started, writing, written]);
    expect(turn.phase).toBe('running');
    expect(turn.items).toEqual([
      { kind: 'text', key: 'text:1', text: 'Done.', streaming: false },
    ]);
    expect(buildAgentActivityView(turn).current).toMatchObject({
      label: 'Thinking…',
    });
    expect(labels(turn)).toEqual(['Thinking', 'Writing']);
  });

  it('does not invent a Writing phase for a completed-only message', () => {
    const turn = turnView([started, written]);
    expect(buildAgentActivityView(turn)).toMatchObject({
      current: { label: 'Thinking…' },
      history: [],
    });
    expect(labels(turnView([started, written, completed]))).toEqual([
      'Thinking',
    ]);
  });

  it('restores a running tool after the message finishes', () => {
    const turn = turnView([started, editing, writing, written]);
    expect(buildAgentActivityView(turn).current).toMatchObject({
      key: 'tool:edit',
      label: 'Editing: Hero…',
    });
    expect(labels(turn)).toEqual(['Thinking', 'Editing: Hero', 'Writing']);
  });
});
