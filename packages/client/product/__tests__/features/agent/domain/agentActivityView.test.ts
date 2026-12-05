import type {
  AgentTimelineEvent as AgentSessionEvent,
  AgentTimelineEventPayload as AgentSessionEventPayload,
} from '@/features/agent/domain/agentTimeline';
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
const view = (events: readonly AgentSessionEvent[]) =>
  buildAgentActivityView(turnView(events));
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

function workItems(activity: ReturnType<typeof buildAgentActivityView>) {
  return activity.work.flatMap<AgentChatTurnView['items'][number]>((block) =>
    block.kind === 'activity-group' ? block.items : [block],
  );
}

describe('agent activity view', () => {
  it('keeps compaction in its own chronological row and starts fresh work after it', () => {
    const events = [
      started,
      editing,
      event(3, { kind: 'context.compaction', status: 'running' }),
    ];
    expect(view(events).work).toMatchObject([
      { kind: 'activity-group', items: [{ key: 'tool:edit' }] },
      {
        kind: 'activity',
        label: 'Compacting conversation…',
        status: 'running',
      },
    ]);
    expect(view(events).current).toBeNull();
    const compacted = [
      ...events,
      event(4, { kind: 'context.compaction', status: 'completed' }),
    ];
    expect(view(compacted).work[1]).toMatchObject({
      kind: 'activity',
      label: 'Compacted conversation',
      status: 'completed',
    });
    expect(view(compacted).current?.label).toBe('Thinking…');
    expect(view(compacted).liveWorkKey).toBeNull();
    const next = view([
      ...compacted,
      event(5, {
        kind: 'tool.started',
        step: 1,
        toolCallId: 'next',
        name: 'edit',
        subject: null,
        count: 0,
      }),
    ]);
    expect(next.work.map((block) => block.kind)).toEqual([
      'activity-group',
      'activity',
      'activity-group',
    ]);
    expect(next.liveWorkKey).toBe('work:tool:next');
    expect(
      view([...events, event(4, { kind: 'turn.cancelled' })]).current,
    ).toBeNull();
  });

  it('keeps concurrent parent and child compactions separate and clears the child on termination', () => {
    const events = [
      started,
      event(2, { kind: 'context.compaction', status: 'running' }),
      event(3, {
        kind: 'agent.spawned',
        childSessionId: 'child',
        childTurnId: 'child-turn',
        toolCallId: 'spawn',
        index: 0,
        frameId: 'frame',
        name: null,
        brief: 'Inspect',
        modelId: 'test',
      }),
      event(4, { kind: 'context.compaction', status: 'running' }, ['child']),
      event(5, { kind: 'turn.cancelled' }, ['child']),
    ];
    expect(view(events).current).toBeNull();
    expect(workItems(view(events))).toContainEqual(
      expect.objectContaining({ kind: 'activity', status: 'running' }),
    );
    expect(
      view([
        ...events,
        event(6, { kind: 'context.compaction', status: 'completed' }),
      ]).current?.label,
    ).toBe('Thinking…');
  });

  it('acknowledges steering below the user while compaction keeps its original position', () => {
    const events = [
      started,
      editing,
      event(3, { kind: 'context.compaction', status: 'running' }),
      event(4, {
        kind: 'message.received',
        messageId: 'steer',
        text: 'Use green',
        attachmentIds: [],
      }),
    ];
    expect(view(events)).toMatchObject({
      current: { label: 'Thinking…' },
      liveWorkKey: null,
    });
    expect(view(events).work.map((block) => block.kind)).toEqual([
      'activity-group',
      'activity',
      'user-message',
    ]);
    const done = view([
      ...events,
      event(5, { kind: 'context.compaction', status: 'completed' }),
    ]);
    expect(done.work[1]).toMatchObject({
      key: 'activity:3',
      label: 'Compacted conversation',
    });
    expect(done.work[2]).toMatchObject({
      kind: 'user-message',
      text: 'Use green',
    });
  });

  it('keeps later assistant text below compaction even when the model continues the same message', () => {
    const activity = view([
      started,
      event(2, {
        kind: 'message.delta',
        step: 0,
        attempt: 1,
        delta: 'Before.',
      }),
      event(3, { kind: 'context.compaction', status: 'running' }),
      event(4, { kind: 'context.compaction', status: 'completed' }),
      event(5, {
        kind: 'message.delta',
        step: 0,
        attempt: 1,
        delta: ' After.',
      }),
      event(6, { kind: 'message.completed', step: 0, text: 'Before. After.' }),
    ]);
    expect(workItems(activity)).toMatchObject([
      { kind: 'text', text: 'Before.' },
      { kind: 'activity', label: 'Compacted conversation' },
      { kind: 'text', text: ' After.' },
    ]);
  });

  it('records repeated compactions independently but ignores duplicate starts and late completion after Stop', () => {
    const events = [
      started,
      event(2, { kind: 'context.compaction', status: 'completed' }),
      event(3, { kind: 'context.compaction', status: 'running' }),
      event(4, { kind: 'context.compaction', status: 'running' }),
      event(5, { kind: 'context.compaction', status: 'completed' }),
      event(6, { kind: 'context.compaction', status: 'running' }),
      event(7, { kind: 'turn.cancelled' }),
      event(8, { kind: 'context.compaction', status: 'completed' }),
      event(9, { kind: 'context.compaction', status: 'running' }),
    ];
    expect(workItems(view(events))).toMatchObject([
      {
        kind: 'activity',
        key: 'activity:3',
        status: 'completed',
        label: 'Compacted conversation',
      },
      {
        kind: 'activity',
        key: 'activity:6',
        status: 'interrupted',
        label: 'Compaction stopped',
      },
    ]);
    expect(view(events).current).toBeNull();
  });

  it('keeps native commentary, steering and tools in order, then separates only the distinct final answer', () => {
    const events = [
      started,
      event(2, {
        kind: 'message.received',
        messageId: 'steer',
        text: 'Use green',
        attachmentIds: ['reference'],
      }),
      event(3, {
        kind: 'message.delta',
        step: 0,
        attempt: 1,
        messageId: 'commentary',
        delta: 'Checking the canvas.',
      }),
      event(4, {
        kind: 'tool.started',
        step: 0,
        toolCallId: 'edit',
        name: 'edit',
        subject: 'Hero',
        count: 1,
      }),
      event(5, {
        kind: 'message.delta',
        step: 0,
        attempt: 1,
        messageId: 'final',
        delta: '\n\nDone.',
      }),
      event(6, {
        kind: 'message.completed',
        step: 0,
        text: 'Checking the canvas.\n\nDone.',
      }),
    ];
    const live = view(events);
    expect(live.finalMessage).toBeNull();
    expect(workItems(live)).toMatchObject([
      { kind: 'user-message', text: 'Use green', attachmentCount: 1 },
      { kind: 'text', text: 'Checking the canvas.' },
      { kind: 'tool', key: 'tool:edit' },
      { kind: 'text', text: '\n\nDone.' },
    ]);
    const done = view([...events, event(7, { kind: 'turn.completed' })]);
    expect(done.finalMessage).toMatchObject({
      kind: 'text',
      text: '\n\nDone.',
    });
    expect(workItems(done)).toEqual(workItems(live).slice(0, -1));
  });

  it('archives interim commentary even without steering and leaves the final answer outside work', () => {
    const done = view([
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
    ]);
    expect(done.finalMessage).toMatchObject({
      kind: 'text',
      text: 'Created the design.',
    });
    expect(workItems(done)).toMatchObject([
      { kind: 'text', text: 'Preparing the design.' },
    ]);
  });

  it('ends the prior live tool group at a standalone image inspection and resumes grouping after it', () => {
    const events = [
      started,
      editing,
      edited,
      event(4, {
        kind: 'tool.started',
        step: 1,
        toolCallId: 'preview',
        name: 'look',
        subject: null,
        count: 0,
      }),
    ];
    const preview = view(events);
    expect(preview.work.map((block) => block.kind)).toEqual([
      'activity-group',
      'tool',
    ]);
    expect(preview.work[1]).toMatchObject({
      name: 'look',
      label: 'Viewed an image',
    });
    expect(preview.liveWorkKey).toBeNull();
    const next = view([
      ...events,
      event(5, {
        kind: 'tool.started',
        step: 2,
        toolCallId: 'read-after-preview',
        name: 'read',
        subject: null,
        count: 0,
      }),
    ]);
    expect(next.work.map((block) => block.kind)).toEqual([
      'activity-group',
      'tool',
      'activity-group',
    ]);
    expect(next.liveWorkKey).toBe('work:tool:read-after-preview');
  });

  it('advances current work from thinking to tools to writing without inventing persisted status rows', () => {
    expect(view([started])).toMatchObject({
      current: { label: 'Thinking…' },
      work: [],
      finalMessage: null,
    });
    expect(view([started, editing]).current).toMatchObject({
      key: 'tool:edit',
      label: 'Editing',
    });
    expect(view([started, editing, edited]).current).toMatchObject({
      label: 'Editing',
    });
    expect(view([started, editing, edited, writing]).current?.label).toBe(
      'Thinking…',
    );
    const done = view([started, editing, edited, writing, written, completed]);
    expect(done.current).toBeNull();
    expect(done.finalMessage?.text).toBe('Done.');
    expect(done.work).toMatchObject([
      {
        kind: 'activity-group',
        items: [{ kind: 'tool', status: 'completed' }],
      },
    ]);
  });

  it.each(['turn.completed', 'turn.failed', 'turn.cancelled'] as const)(
    'shows partial output inline for completion or Stop and archives it on failure (%s)',
    (kind) => {
      const payload: AgentSessionEventPayload =
        kind === 'turn.failed' ? { kind, code: 'internal' } : { kind };
      const done = view([started, writing, event(5, payload)]);
      expect(done.current).toBeNull();
      if (kind !== 'turn.failed') {
        expect(done.finalMessage?.text).toBe('Done');
        expect(done.work).toHaveLength(0);
      } else {
        expect(done.finalMessage).toBeNull();
        expect(workItems(done)).toMatchObject([
          { kind: 'text', text: 'Done', streaming: false },
        ]);
      }
    },
  );

  it('keeps tool work available when stopped before writing a reply', () => {
    const stopped = view([
      started,
      editing,
      edited,
      event(4, { kind: 'message.delta', step: 1, attempt: 1, delta: '  ' }),
      event(5, { kind: 'turn.cancelled' }),
    ]);
    expect(stopped.finalMessage).toBeNull();
    expect(workItems(stopped)).toMatchObject([{ kind: 'tool', status: 'completed' }]);
  });

  it('does not present a response from before steering as a reply to the follow-up', () => {
    const stopped = view([
      started,
      event(2, { kind: 'message.completed', step: 0, text: 'First response' }),
      event(3, { kind: 'message.received', messageId: 'follow-up', text: 'Use green', attachmentIds: [] }),
      event(4, { kind: 'turn.cancelled' }),
    ]);
    expect(stopped.finalMessage).toBeNull();
    expect(workItems(stopped)).toMatchObject([
      { kind: 'text', text: 'First response' },
      { kind: 'user-message', text: 'Use green' },
    ]);
  });

  it('replays the same work groups without duplicates and excludes retracted drafts', () => {
    const events = [
      started,
      editing,
      edited,
      writing,
      event(5, { kind: 'message.retracted', step: 1 }),
      event(6, {
        kind: 'message.delta',
        step: 1,
        attempt: 2,
        delta: 'Corrected',
      }),
      event(7, { kind: 'message.completed', step: 1, text: 'Corrected.' }),
      event(8, { kind: 'turn.completed' }),
    ];
    const live = events.reduce(foldAgentEvent, EMPTY_AGENT_TIMELINE);
    const replay = foldAgentEvents(EMPTY_AGENT_TIMELINE, events);
    expect(
      buildAgentChatView({ timeline: live, pending: [] }).map(
        buildAgentActivityView,
      ),
    ).toEqual(
      buildAgentChatView({ timeline: replay, pending: [] }).map(
        buildAgentActivityView,
      ),
    );
    expect(view(events).finalMessage?.text).toBe('Corrected.');
    expect(workItems(view(events))).toMatchObject([{ kind: 'tool' }]);
    expect(foldAgentEvents(replay, events)).toBe(replay);
  });

  it('retains the immutable trace when only the current message grows', () => {
    const previous = foldAgentEvents(EMPTY_AGENT_TIMELINE, [started, writing]);
    const next = foldAgentEvent(
      previous,
      event(5, { kind: 'message.delta', step: 1, attempt: 1, delta: '.' }),
    );
    expect(next.turns[0]!.activity).toBe(previous.turns[0]!.activity);
    expect(next.turns[0]!.items).not.toBe(previous.turns[0]!.items);
    expect(view([started, writing]).current).toEqual(
      view([
        started,
        writing,
        event(5, { kind: 'message.delta', step: 1, attempt: 1, delta: '.' }),
      ]).current,
    );
  });

  it('follows concurrent nested child tools and returns to another running child after completion', () => {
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
    expect(view(events).current).toMatchObject({
      key: 'b/tool:edit',
      label: 'Editing',
    });
    const afterMessage = [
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
    ];
    expect(view(afterMessage).current).toMatchObject({
      key: 'b/tool:edit',
      label: 'Editing',
    });
    expect(view(afterMessage).work.map((block) => block.kind)).toEqual([
      'activity-group',
      'text',
    ]);
    expect(
      view([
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
      ]).current,
    ).toMatchObject({ key: 'a/tool:read', label: 'Reading page' });
  });

  it('derives current work for old fixtures without a trace and distinguishes queued from pending', () => {
    const oldView = (events: readonly AgentSessionEvent[]) => {
      const { activity: _activity, ...turn } = turnView(events);
      return buildAgentActivityView(turn);
    };
    expect(oldView([started, editing]).current?.label).toBe('Editing');
    expect(oldView([started, writing]).current?.label).toBe('Thinking…');
    expect(oldView([started]).current?.label).toBe('Thinking…');
    const pending = buildAgentChatView({
      timeline: EMPTY_AGENT_TIMELINE,
      pending: [{ turnId: 'p', text: 'Hi' }],
    })[0]!;
    expect(buildAgentActivityView(pending).current?.label).toBe('Starting…');
    expect(
      view([
        event(1, {
          kind: 'turn.queued',
          ordinal: 1,
          text: 'Hi',
          attachmentIds: [],
        }),
      ]).current?.label,
    ).toBe('Queued');
  });

  it('does not replace a real tool with a discarded delta for an already completed message', () => {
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
    expect(view(events).current?.label).toBe('Editing');
  });

  it('returns to thinking and hides the card when an image tool fails', () => {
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
    expect(view(events).current?.label).toBe('Thinking…');
    const failed = view([
      ...events,
      event(3, {
        kind: 'tool.failed',
        toolCallId: 'photos',
        name: 'search_images',
        code: 'unavailable',
      }),
    ]);
    expect(failed.current?.label).toBe('Thinking…');
    expect(workItems(failed)).toEqual([]);
  });

  it('shows Thinking during text streaming even while a native tool runs', () => {
    const tool = event(2, {
      kind: 'tool.started',
      step: 0,
      toolCallId: 'parallel',
      name: 'native:codex:exec_command',
      subject: null,
      count: 0,
    });
    expect(view([started, tool, writing]).current?.label).toBe('Thinking…');
    expect(view([started, tool, writing, written]).current).not.toBeNull();
  });

  it('ends writing on completion of a message and restores a still-running tool', () => {
    expect(view([started, writing, written]).current?.label).toBe('Thinking…');
    expect(view([started, written]).current?.label).toBe('Thinking…');
    expect(view([started, editing, writing, written]).current?.label).toBe(
      'Editing',
    );
  });
});

it('retains the configured phase as successive tools start and complete', () => {
  const phases = [
    ['edit', 'Editing'],
    ['read', 'Reading page'],
    ['native:claude:Bash', 'Running command', 'Ran command'],
    ['native:claude:Read', 'Reading file'],
    ['native:claude:Edit', 'Editing file'],
    ['native:claude:Write', 'Writing file'],
    ['native:codex:exec_command', 'Running command', 'Ran command'],
    ['native:codex:write_stdin', 'Running command', 'Ran command'],
    ['native:codex:apply_patch', 'Editing files'],
    ['guide', 'Thinking…'],
    ['future_tool', 'Thinking…'],
  ] as const;
  let timeline = foldAgentEvent(EMPTY_AGENT_TIMELINE, started);
  let seq = started.seq;
  const currentLabel = (payload: AgentSessionEventPayload) => {
    timeline = foldAgentEvent(timeline, event(++seq, payload));
    const turn = buildAgentChatView({ timeline, pending: [] })[0]!;
    return buildAgentActivityView(turn).current?.label;
  };
  for (const [step, [name, label, completedLabel]] of phases.entries()) {
    expect(
      currentLabel({
        kind: 'tool.started',
        step,
        toolCallId: name,
        name,
        subject: null,
        count: 0,
      }),
      `${name} running`,
    ).toBe(label);
    expect(
      currentLabel({
        kind: 'tool.completed',
        toolCallId: name,
        name,
        subject: null,
        count: 0,
        changedIds: [],
        lint: null,
      }),
      `${name} completed`,
    ).toBe(completedLabel ?? label);
  }
});

it('keeps an active priority tool visible while a later ordinary tool runs', () => {
  const events = [
    started,
    event(2, {
      kind: 'tool.started',
      step: 0,
      toolCallId: 'edit',
      name: 'edit',
      subject: null,
      count: 0,
    }),
    event(3, {
      kind: 'tool.started',
      step: 0,
      toolCallId: 'guide',
      name: 'guide',
      subject: null,
      count: 0,
    }),
  ];
  expect(view(events).current).toMatchObject({
    key: 'tool:edit',
    label: 'Editing',
  });
  expect(
    view([
      ...events,
      event(4, {
        kind: 'tool.completed',
        toolCallId: 'edit',
        name: 'edit',
        subject: null,
        count: 0,
        changedIds: [],
        lint: null,
      }),
    ]).current?.label,
  ).toBe('Thinking…');
});

describe('activity phase continuity', () => {
  const reading = event(2, {
    kind: 'tool.started',
    step: 0,
    toolCallId: 'read',
    name: 'read',
    subject: null,
    count: 0,
  });
  const read = event(3, {
    kind: 'tool.completed',
    toolCallId: 'read',
    name: 'read',
    subject: null,
    count: 0,
    changedIds: [],
    lint: null,
  });

  it('retains Reading page across steering and empty deltas without changing the completed tool', () => {
    const activity = view([
      started,
      reading,
      read,
      event(4, {
        kind: 'message.received',
        messageId: 'steer',
        text: 'Use green',
        attachmentIds: [],
      }),
      event(5, { kind: 'message.delta', step: 1, attempt: 1, delta: '' }),
    ]);
    expect(activity.current).toEqual({
      key: 'tool:read',
      label: 'Reading page',
    });
    expect(activity.liveWorkKey).toBe('work:tool:read');
    expect(workItems(activity)).toContainEqual(
      expect.objectContaining({
        name: 'read',
        status: 'completed',
        statusLabel: null,
      }),
    );
  });

  it.each<AgentSessionEventPayload>([
    { kind: 'message.delta', step: 1, attempt: 1, delta: '  \n' },
    { kind: 'message.completed', step: 1, text: '' },
  ])(
    'does not end the phase for assistant output without visible text ($kind)',
    (payload) => {
      expect(
        view([started, reading, read, event(4, payload)]).current?.label,
      ).toBe('Reading page');
    },
  );

  it.each(['guide', 'edit'])(
    'replaces the retained phase immediately when %s starts and after it completes',
    (name) => {
      const next = event(4, {
        kind: 'tool.started',
        step: 1,
        toolCallId: 'next',
        name,
        subject: null,
        count: 0,
      });
      const nextDone = event(5, {
        kind: 'tool.completed',
        toolCallId: 'next',
        name,
        subject: null,
        count: 0,
        changedIds: [],
        lint: null,
      });
      for (const suffix of [[next], [next, nextDone]]) {
        expect(view([started, reading, read, ...suffix]).current?.label).toBe(
          name === 'edit' ? 'Editing' : 'Thinking…',
        );
      }
    },
  );

  it('prefers the running priority tool, then clears the phase when it fails', () => {
    const events = [started, editing, { ...reading, seq: 3 }, { ...read, seq: 4 }];
    expect(view(events).current).toEqual({ key: 'tool:edit', label: 'Editing' });
    expect(view([
      ...events,
      event(5, {
        kind: 'tool.failed',
        toolCallId: 'edit',
        name: 'edit',
        code: 'unavailable',
      }),
    ]).current?.label).toBe('Thinking…');
  });

  it('retains a child read phase until the child ends, then clears it', () => {
    const events = [
      started,
      event(2, {
        kind: 'tool.started',
        step: 0,
        toolCallId: 'spawn',
        name: 'spawn_agents',
        subject: null,
        count: 1,
      }),
      event(3, {
        kind: 'agent.spawned',
        childSessionId: 'child',
        childTurnId: 'child-turn',
        toolCallId: 'spawn',
        index: 0,
        frameId: 'child-frame',
        name: null,
        brief: 'Read the page',
        modelId: 'test',
      }),
      event(4, {
        kind: 'tool.completed',
        toolCallId: 'spawn',
        name: 'spawn_agents',
        subject: null,
        count: 1,
        changedIds: [],
        lint: null,
      }),
      { ...reading, seq: 5, sessionPath: ['child'], turnId: 'child-turn' },
      { ...read, seq: 6, sessionPath: ['child'], turnId: 'child-turn' },
    ];
    expect(view(events).current).toEqual({
      key: 'child/tool:read',
      label: 'Reading page',
    });
    expect(
      view([...events, event(7, { kind: 'turn.completed' }, ['child'])]).current
        ?.label,
    ).toBe('Thinking…');
  });

  it('ends the phase as soon as assistant text arrives and does not revive it after writing', () => {
    const events = [started, reading, read];
    const streaming = view([...events, writing]);
    expect(streaming.current?.label).toBe('Thinking…');
    expect(streaming.liveWorkKey).toBeNull();
    expect(view([...events, writing, written]).current?.label).toBe(
      'Thinking…',
    );
  });

  it('clears the phase and hides the card when a priority tool fails', () => {
    const activity = view([
      started,
      reading,
      event(3, {
        kind: 'tool.failed',
        toolCallId: 'read',
        name: 'read',
        code: 'unavailable',
      }),
    ]);
    expect(activity.current?.label).toBe('Thinking…');
    expect(workItems(activity)).toEqual([]);
  });

  it.each<AgentSessionEventPayload>([
    { kind: 'turn.completed' },
    { kind: 'turn.cancelled' },
    { kind: 'turn.failed', code: 'internal' },
  ])('clears the retained phase immediately on $kind', (payload) => {
    expect(
      view([started, reading, read, event(4, payload)]).current,
    ).toBeNull();
  });
});

function projectToolStarted(
  seq: number,
  toolCallId: string,
  subject: string | null,
) {
  return event(seq, {
    kind: 'tool.started',
    step: seq,
    toolCallId,
    name: 'code_project',
    subject,
    count: 0,
  });
}

function projectToolCompleted(
  seq: number,
  toolCallId: string,
  subject: string | null,
) {
  return event(seq, {
    kind: 'tool.completed',
    toolCallId,
    name: 'code_project',
    subject,
    count: 0,
    changedIds: [],
    lint: null,
  });
}

it('keeps preview progress visible across status checks and only confirms the matching attempt', () => {
  const opening = [started, projectToolStarted(2, 'preview', 'open_preview')];
  expect(view(opening).current?.label).toBe('Opening preview');
  const waiting = [
    ...opening,
    projectToolCompleted(3, 'preview', 'open_preview:waiting:attempt-a'),
    projectToolStarted(4, 'other-project', 'get'),
    projectToolCompleted(5, 'other-project', 'get:ready:attempt-b'),
    projectToolStarted(6, 'project', 'get'),
  ];
  expect(view(waiting).current).toEqual({
    key: 'tool:preview',
    label: 'Waiting for preview',
  });
  const ready = view([
    ...waiting,
    projectToolCompleted(7, 'project', 'get:ready:attempt-a'),
  ]);
  expect(ready.current).toEqual({
    key: 'tool:preview',
    label: 'Preview ready',
  });
  expect(
    workItems(ready).map((item) => ('label' in item ? item.label : null)),
  ).toEqual(['Preview ready', 'Checked project', 'Checked project']);
  expect(
    view([started, projectToolStarted(2, 'legacy', null)]).current?.label,
  ).toBe('Project activity');
  expect(
    view([started, projectToolStarted(2, 'projects', 'list')]).current?.label,
  ).toBe('Thinking…');
});

it('keeps code mapping reads and recorded results in the tool list', () => {
  const checking = [started, projectToolStarted(2, 'mapping', 'get_sync')];
  expect(view(checking).current?.label).toBe('Thinking…');
  expect(workItems(view(checking))).toMatchObject([
    { kind: 'tool', label: 'Checking code mappings' },
  ]);

  const activity = view([
    ...checking,
    projectToolCompleted(3, 'mapping', 'get_sync'),
    projectToolStarted(4, 'save', 'save_sync'),
    projectToolCompleted(5, 'save', 'save_sync:in_sync'),
    projectToolStarted(6, 'remove', 'remove_sync'),
    projectToolCompleted(7, 'remove', 'remove_sync:unmapped'),
  ]);
  expect(activity.current?.label).toBe('Thinking…');
  expect(activity.work).toMatchObject([
    {
      kind: 'activity-group',
      items: [
        { kind: 'tool', label: 'Checked code mappings' },
        { kind: 'tool', label: 'Code is in sync' },
        { kind: 'tool', label: 'No code mapping' },
      ],
    },
  ]);
});

it('keeps code work and ready for dev actions in the existing tool list', () => {
  const activity = view([
    started,
    event(2, {
      kind: 'tool.started',
      toolCallId: 'begin',
      step: 0,
      name: 'begin_work',
      subject: 'code',
      count: 0,
    }),
    event(3, {
      kind: 'tool.completed',
      toolCallId: 'begin',
      name: 'begin_work',
      subject: 'code:ready',
      count: 1,
      changedIds: [],
      lint: null,
    }),
    event(4, {
      kind: 'tool.started',
      toolCallId: 'mark',
      step: 1,
      name: 'set_ready_for_dev',
      subject: 'ready',
      count: 2,
    }),
    event(5, {
      kind: 'tool.completed',
      toolCallId: 'mark',
      name: 'set_ready_for_dev',
      subject: 'ready',
      count: 1,
      changedIds: ['hero'],
      lint: null,
    }),
  ]);
  expect(activity.work).toMatchObject([
    {
      kind: 'activity-group',
      items: [
        {
          kind: 'tool',
          label: 'Started code work · Marked 1 layer as ready for dev',
        },
        { kind: 'tool', label: 'Marked 1 layer as ready for dev' },
      ],
    },
  ]);
});

it.each([
  ['create', 'create', 'Creating project', 'Created project'],
  ['create', 'create:preparing', 'Creating project', 'Project setup started'],
  [
    'set_preview_command',
    'set_preview_command',
    'Configuring preview',
    'Saved preview settings',
  ],
  [
    'register_preview_process',
    'register_preview_process',
    'Connecting to preview',
    'Connected to preview',
  ],
  [
    'refresh_repository',
    'refresh_repository',
    'Checking repository link',
    'Checked repository link',
  ],
  [
    'open_preview',
    'open_preview:failed:attempt-a',
    'Opening preview',
    'Preview couldn’t start',
  ],
  ['open_preview', 'open_preview', 'Opening preview', 'Preview requested'],
])(
  'labels %s as %s in project activity',
  (action, subject, running, completed) => {
    const events = [started, projectToolStarted(2, 'project', action)];
    expect(workItems(view(events))).toMatchObject([{ label: running }]);
    expect(
      workItems(view([...events, projectToolCompleted(3, 'project', subject)])),
    ).toMatchObject([{ label: completed }]);
  },
);
