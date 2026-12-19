import type {
  AgentTimelineEvent as AgentSessionEvent,
  AgentTimelineEventPayload as AgentSessionEventPayload,
} from '@/features/agent/domain/agentTimeline';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildAgentChatView } from '@/features/agent/domain/agentChatView';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';

let seq = 0;
beforeEach(() => {
  seq = 0;
});
const at = (
  payload: AgentSessionEventPayload,
  turnId = 't1',
  sessionPath: string[] = [],
  createdAt = '2026-10-01T10:00:00.000Z',
): AgentSessionEvent => ({
  seq: ++seq,
  turnId,
  sessionPath,
  payload,
  createdAt,
});
const asset = `sha256:${'a'.repeat(64)}`;

describe('agent chat view', () => {
  describe('user MCP rows', () => {
    const start = () => [
      at({ kind: 'turn.started', ordinal: 1 }),
      at({
        kind: 'tool.started',
        step: 0,
        name: 'user-mcp',
        subject: null,
        count: 1,
        toolCallId: 'mcp-1',
        mcp: { server: 'notion', tool: 'create_issue' },
      }),
    ];

    function tool(...events: AgentSessionEvent[]) {
      const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [...events]);
      return buildAgentChatView({ timeline, pending: [] })[0]?.items[0];
    }

    it('shows the server, tool and short result in the chat', () => {
      const [turn] = start();
      const item = tool(
        turn!,
        at({
          kind: 'tool.started',
          step: 0,
          name: 'user-mcp',
          subject: null,
          count: 1,
          toolCallId: 'mcp-1',
          mcp: { server: 'linear', tool: 'create_issue' },
        }),
        at({
          kind: 'tool.completed',
          name: 'user-mcp',
          toolCallId: 'mcp-1',
          subject: null,
          count: 1,
          changedIds: [],
          lint: null,
          detail: 'DES-412',
        }),
      );
      expect(item).toMatchObject({
        kind: 'tool',
        label: 'linear · Create issue',
        detail: 'DES-412',
        statusLabel: null,
      });
      expect(item).not.toHaveProperty('detailSeverity');
    });

    it('shows a live MCP provider failure with its detail', () => {
      const item = tool(
        ...start(),
        at({
          kind: 'tool.failed',
          name: 'user-mcp',
          toolCallId: 'mcp-1',
          code: 'mcp-tool-error',
          detail: 'The issue could not be created.',
        }),
      );
      expect(item).toMatchObject({
        statusLabel: 'Failed',
        detail: 'The issue could not be created.',
      });
      expect(item).not.toHaveProperty('detailSeverity');
    });

    it.each([
      [
        'mcp-sign-in-required',
        'Notion needs a separate sign-in for agents in Crystal.',
      ],
      ['mcp-signed-out', 'You’ve been signed out of Notion.'],
    ])('shows the sign-in detail for %s', (code, detail) => {
      expect(
        tool(
          ...start(),
          at({
            kind: 'tool.failed',
            name: 'user-mcp',
            toolCallId: 'mcp-1',
            code,
          }),
        ),
      ).toMatchObject({
        statusLabel: 'Failed',
        detail,
        detailNote: 'Connect it in Settings → Agents.',
        detailSeverity: 'warning',
      });
    });

    it('keeps the detail null for older Crystal tools', () => {
      expect(
        tool(
          at({
            kind: 'tool.started',
            step: 0,
            name: 'read',
            subject: null,
            count: 1,
            toolCallId: 'read-1',
          }),
        ),
      ).toMatchObject({ kind: 'tool', detail: null });
    });
  });

  it('hides failed tools while keeping successful and running tools visible', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({ kind: 'turn.started', ordinal: 1 }),
      at({
        kind: 'tool.started',
        step: 1,
        toolCallId: 'wait',
        name: 'wait_agents',
        subject: null,
        count: 0,
      }),
      at({
        kind: 'tool.completed',
        toolCallId: 'wait',
        name: 'wait_agents',
        subject: null,
        count: 0,
        changedIds: [],
        lint: null,
      }),
      at({
        kind: 'tool.failed',
        toolCallId: 'guide',
        name: 'guide',
        code: 'tool-error',
      }),
      at({
        kind: 'tool.started',
        step: 2,
        toolCallId: 'send',
        name: 'manage_agents',
        subject: 'send',
        count: 2,
      }),
      at({
        kind: 'tool.completed',
        toolCallId: 'send',
        name: 'manage_agents',
        subject: 'send',
        count: 2,
        changedIds: [],
        lint: null,
      }),
      at({
        kind: 'tool.started',
        step: 3,
        toolCallId: 'cancel',
        name: 'manage_agents',
        subject: 'cancel',
        count: 1,
      }),
      at({
        kind: 'tool.failed',
        toolCallId: 'cancel',
        name: 'manage_agents',
        code: 'tool-error',
      }),
      at({
        kind: 'tool.started',
        step: 4,
        toolCallId: 'legacy',
        name: 'manage_agents',
        subject: null,
        count: 0,
      }),
    ]);
    expect(
      buildAgentChatView({ timeline, pending: [] })[0]?.items,
    ).toMatchObject([
      {
        kind: 'tool',
        label: 'Sending message to subagents',
        status: 'completed',
      },
      { kind: 'tool', label: 'Managing subagents', status: 'running' },
    ]);
    expect(timeline.turns[0]?.items).toContainEqual(
      expect.objectContaining({
        kind: 'tool',
        toolCallId: 'cancel',
        status: 'failed',
      }),
    );
  });

  it('shows accepted attachment counts before the initial turn event arrives', () => {
    expect(
      buildAgentChatView({
        timeline: EMPTY_AGENT_TIMELINE,
        pending: [
          { turnId: 't1', text: 'Original', attachmentIds: ['a', 'b'] },
        ],
      })[0]?.attachmentCount,
    ).toBe(2);
  });

  it('keeps steering bubbles and assistant segments ordered with stable distinct keys', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Original',
        attachmentIds: [],
      }),
      at({ kind: 'message.delta', step: 0, attempt: 1, delta: 'Before' }),
      at({
        kind: 'message.received',
        messageId: 'm1',
        text: 'Follow up',
        attachmentIds: ['a'],
      }),
      at({ kind: 'message.delta', step: 0, attempt: 1, delta: 'After' }),
    ]);
    const view = buildAgentChatView({ timeline, pending: [] });
    expect(view).toHaveLength(1);
    expect(view[0]?.items).toMatchObject([
      { kind: 'text', text: 'Before' },
      { kind: 'user-message', text: 'Follow up', attachmentCount: 1 },
      { kind: 'text', text: 'After' },
    ]);
    expect(new Set(view[0]?.items.map((item) => item.key)).size).toBe(3);
  });

  it('retains unchanged turn views as another turn streams and invalidates changed facts', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({ kind: 'turn.started', ordinal: 1 }),
      at({ kind: 'turn.completed' }),
      at({ kind: 'turn.started', ordinal: 2 }, 't2'),
    ]);
    const before = buildAgentChatView({ timeline, pending: [] });
    const next = foldAgentEvents(timeline, [
      at({ kind: 'message.delta', step: 0, attempt: 1, delta: 'Hello' }, 't2'),
    ]);
    const after = buildAgentChatView({ timeline: next, pending: [] });
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(after[1]!.items).toContainEqual(
      expect.objectContaining({ text: 'Hello' }),
    );
  });

  it('refreshes cached pending text when the same logged turn receives different delivery facts', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({ kind: 'turn.started', ordinal: 1 }),
    ]);
    const before = buildAgentChatView({
      timeline,
      pending: [{ turnId: 't1', text: 'First' }],
    });
    const after = buildAgentChatView({
      timeline,
      pending: [{ turnId: 't1', text: 'Corrected' }],
    });
    expect(after[0]!.userText).toBe('Corrected');
    expect(after[0]).not.toBe(before[0]);
  });

  it('projects durable timing into the run row after replay', () => {
    const startedAt = '2026-10-01T10:00:03.000Z';
    const endedAt = '2026-10-01T10:01:08.000Z';
    const running = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({ kind: 'turn.started', ordinal: 1 }, 't1', [], startedAt),
    ]);
    expect(
      buildAgentChatView({ timeline: running, pending: [] })[0]?.timing,
    ).toEqual({ startedAtMs: Date.parse(startedAt), endedAtMs: null });
    const completed = foldAgentEvents(running, [
      at({ kind: 'turn.completed' }, 't1', [], endedAt),
    ]);
    expect(
      buildAgentChatView({ timeline: completed, pending: [] })[0]?.timing,
    ).toEqual({
      startedAtMs: Date.parse(startedAt),
      endedAtMs: Date.parse(endedAt),
    });
  });

  it('counts active time across pause, resume and model replacement', () => {
    const events = [
      at(
        { kind: 'turn.started', ordinal: 1 },
        't1',
        [],
        '2026-10-01T10:00:00Z',
      ),
      at({ kind: 'turn.paused' }, 't1', [], '2026-10-01T10:00:05Z'),
      at({ kind: 'turn.resumed' }, 't1', [], '2026-10-01T10:01:05Z'),
      at({ kind: 'turn.paused' }, 't1', [], '2026-10-01T10:01:08Z'),
      at({ kind: 'turn.cancelled' }, 't1', [], '2026-10-01T10:02:00Z'),
    ];
    const elapsed = (length: number) => {
      const timeline = foldAgentEvents(
        EMPTY_AGENT_TIMELINE,
        events.slice(0, length),
      );
      const { timing } = buildAgentChatView({ timeline, pending: [] })[0]!;
      return timing!.endedAtMs! - timing!.startedAtMs;
    };
    expect(elapsed(2)).toBe(5_000);
    expect(elapsed(4)).toBe(8_000);
    expect(elapsed(5)).toBe(8_000);
  });
  it('groups spawned agents under their parent tool by task index with final scores', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({
        kind: 'tool.started',
        step: 1,
        toolCallId: 'spawn',
        name: 'spawn_agents',
        subject: null,
        count: 2,
      }),
      at({
        kind: 'agent.spawned',
        childSessionId: 'c2',
        childTurnId: 'ct2',
        toolCallId: 'spawn',
        index: 1,
        frameId: 'f2',
        name: 'Wariant B',
        brief: 'Zrób drugi wariant',
        modelId: 'crystal:test',
      }),
      at({
        kind: 'agent.spawned',
        childSessionId: 'c1',
        childTurnId: 'ct1',
        toolCallId: 'spawn',
        index: 0,
        frameId: 'f1',
        name: null,
        brief: 'Zrób pierwszy wariant',
        modelId: 'crystal:test',
      }),
      at(
        {
          kind: 'tool.started',
          step: 0,
          toolCallId: 'child-guide',
          name: 'guide',
          subject: null,
          count: 0,
        },
        'ct1',
        ['c1'],
      ),
      at({ kind: 'message.completed', step: 1, text: 'Gotowe' }, 'ct1', ['c1']),
      at({
        kind: 'agent.completed',
        childSessionId: 'c1',
        childTurnId: 'ct1',
        frameId: 'f1',
        status: 'completed',
        code: null,
      }),
      at({
        kind: 'agent.completed',
        childSessionId: 'c2',
        childTurnId: 'ct2',
        frameId: 'f2',
        status: 'failed',
        code: 'step-limit',
      }),
    ]);
    const [tool] = buildAgentChatView({ timeline, pending: [] })[0]!.items;
    expect(tool).toMatchObject({
      kind: 'tool',
      label: 'Subagents',
      subagents: [
        {
          childSessionId: 'c1',
          label: 'Subagent 1',
          statusLabel: 'Done',

          frameId: 'f1',
          brief: 'Zrób pierwszy wariant',
          items: [{ kind: 'text', text: 'Gotowe' }],
        },
        {
          childSessionId: 'c2',
          label: 'Wariant B',
          statusLabel: 'Failed',

          frameId: 'f2',
        },
      ],
    });
    expect(
      buildAgentChatView({ timeline, pending: [] })[0]!.items,
    ).toHaveLength(1);
  });
  it('carries photo credit and the image description to the tool card', () => {
    const photoAttribution = {
      credit: 'Photo by Ana Example on Pexels',
      pageUrl: 'https://www.pexels.com/photo/1/',
    };
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({
        kind: 'tool.completed',
        toolCallId: 'p',
        name: 'place_image',
        subject: 'Sunlit studio',
        count: 1,
        changedIds: ['image-1'],
        lint: null,
        photoAttribution,
      }),
    ]);
    expect(buildAgentChatView({ timeline, pending: [] })[0]?.items).toEqual([
      expect.objectContaining({
        label: 'Photo: Sunlit studio',
        photoAttribution,
      }),
    ]);
  });
  it('words every item of a finished turn', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Make a hero',
        attachmentIds: [],
      }),
      at({ kind: 'turn.started', ordinal: 1 }),
      at({
        kind: 'tool.completed',
        toolCallId: 'r',
        name: 'read',
        subject: null,
        count: 0,
        changedIds: [],
        lint: null,
      }),
      at({
        kind: 'tool.completed',
        toolCallId: 'e',
        name: 'edit',
        subject: 'Hero',
        count: 2,
        changedIds: ['a', 'b'],
        lint: { errorCount: 0, warningCount: 1 },
      }),
      at({
        kind: 'artifact.available',
        toolCallId: 'l',
        artifact: { kind: 'image', id: asset, assetRef: asset, references: [] },
      }),
      at({ kind: 'message.completed', step: 3, text: 'Gotowe.' }),
      at({ kind: 'notice', code: 'lint-unavailable', severity: 'warning' }),
      at({
        kind: 'agent.spawned',
        childSessionId: 'c1',
        childTurnId: 'ct1',
        toolCallId: 'spawn-1',
        index: 0,
        frameId: 'f1',
        name: null,
        brief: 'Build the card',
        modelId: 'crystal:test',
      }),
      at({ kind: 'review.lint', round: 1, errorCount: 0, warningCount: 1 }),

      at({ kind: 'turn.completed' }),
    ]);
    const [turn] = buildAgentChatView({ timeline, pending: [] });
    expect(turn).toMatchObject({
      turnId: 't1',
      userText: 'Make a hero',
      pending: false,
      phase: 'completed',
      outcome: null,
    });
    expect(turn!.items).toEqual([
      {
        kind: 'tool',
        key: 'tool:r',
        name: 'read',
        photoAttribution: null,
        label: 'Reading page',
        statusLabel: null,
        status: 'completed',
        detail: null,
        changedIds: [],
        lookAssetRefs: [],
        subagents: [],
      },
      {
        kind: 'tool',
        key: 'tool:e',
        name: 'edit',
        photoAttribution: null,
        label: 'Editing',
        statusLabel: null,
        status: 'completed',
        detail: null,
        changedIds: ['a', 'b'],
        lookAssetRefs: [],
        subagents: [],
      },
      {
        kind: 'tool',
        key: 'tool:l',
        name: 'look',
        photoAttribution: null,
        label: 'Viewed an image',
        statusLabel: null,
        status: 'completed',
        detail: null,
        changedIds: [],
        lookAssetRefs: [asset],
        subagents: [],
      },
      {
        kind: 'text',
        key: 'text:3',
        text: 'Gotowe.',
        streaming: false,
        artifactSeq: 6,
      },
      {
        kind: 'child',
        key: 'child:c1',
        label: 'Subagent 1',
        statusLabel: null,
        status: 'running' as const,
        done: false,
        childSessionId: 'c1',
        frameId: 'f1',
        brief: 'Build the card',

        items: [],
      },
    ]);
    expect(turn).not.toHaveProperty('review');
  });

  it('shows a failure as the turn outcome and leaves Stop to the timer', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at(
        { kind: 'turn.queued', ordinal: 1, text: 'A', attachmentIds: [] },
        'a',
      ),
      at({ kind: 'turn.failed', code: 'model-overloaded' }, 'a'),
      at(
        { kind: 'turn.queued', ordinal: 2, text: 'B', attachmentIds: [] },
        'b',
      ),
      at({ kind: 'turn.cancelled' }, 'b'),
    ]);
    const [failed, cancelled] = buildAgentChatView({ timeline, pending: [] });
    expect(failed!.outcome).toMatchObject({
      id: 'agent-turn:model-overloaded',
      severity: 'error',
      action: 'retry-turn',
    });
    expect(cancelled!.outcome).toBeNull();
    expect(failed).not.toHaveProperty('review');
  });

  it('shows a sent message before its turn reaches the log', () => {
    const view = buildAgentChatView({
      timeline: EMPTY_AGENT_TIMELINE,
      pending: [{ turnId: 'p1', text: 'Darker' }],
    });
    expect(view).toEqual([
      {
        turnId: 'p1',
        userText: 'Darker',
        attachmentCount: 0,
        pending: true,
        phase: 'queued',
        timing: null,
        items: [],

        outcome: null,
      },
    ]);
  });

  it('keeps sent attachments visible after replaying the server event log', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Use these references',
        attachmentIds: ['image-1', 'url-2'],
      }),
    ]);
    expect(buildAgentChatView({ timeline, pending: [] })[0]).toMatchObject({
      attachmentCount: 2,
    });
  });
});

it('shows an exhausted usage limit with the reset supplied by the provider', () => {
  const usageLimitResetsAt = 1793902200;
  const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
    at({ kind: 'turn.queued', ordinal: 1, text: 'A', attachmentIds: [] }),
    at({ kind: 'turn.failed', code: 'model-usage-limit', usageLimitResetsAt }),
  ]);
  const reset = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(usageLimitResetsAt * 1000);
  expect(
    buildAgentChatView({ timeline, pending: [] })[0]?.outcome,
  ).toMatchObject({
    severity: 'error',
    message: `The AI usage limit was reached. Try again after ${reset}.`,
  });
});

it.each([
  ['model-usage-limit', 'Fable 5.1 requires usage credits.'],
  ['model-rate-limited', 'Too many requests.'],
  ['model-failed', 'Connection to the provider was lost.'],
] as const)(
  'shows the provider message for %s after replaying the chat',
  (code, failureMessage) => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({ kind: 'turn.queued', ordinal: 1, text: 'A', attachmentIds: [] }),
      at({
        kind: 'turn.failed',
        code,
        failureMessage,
        usageLimitResetsAt: 1793902200,
      }),
    ]);
    expect(
      buildAgentChatView({ timeline, pending: [] })[0]?.outcome,
    ).toMatchObject({
      severity: 'error',
      message: failureMessage,
    });
  },
);

describe('a refused turn', () => {
  const refused = (text: string, failureMessage: string) =>
    foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at({ kind: 'turn.queued', ordinal: 1, text: 'A', attachmentIds: [] }),
      at({ kind: 'message.delta', step: 0, attempt: 1, delta: text }),
      at({ kind: 'turn.failed', code: 'model-refused', failureMessage }),
    ]);

  it('shows the refusal words once, as the outcome', () => {
    const [turn] = buildAgentChatView({
      timeline: refused('I can’t help with that.', 'I can’t help with that.'),
      pending: [],
    });
    expect(turn!.items.filter((item) => item.kind === 'text')).toEqual([]);
    expect(turn!.outcome?.message).toBe('I can’t help with that.');
  });

  it('shows a refusal cut to 500 characters once', () => {
    const long = `${'word '.repeat(150)}end`;
    const cut = long.slice(0, 500).trim();
    const [turn] = buildAgentChatView({
      timeline: refused(long, cut),
      pending: [],
    });
    expect(long.slice(0, 500)).toHaveLength(500);
    expect(turn!.items).toEqual([]);
    expect(turn!.outcome?.message).toBe(cut);
  });

  it('keeps nothing of the words lost when the text continues past the message', () => {
    const [turn] = buildAgentChatView({
      timeline: refused(
        'I can’t help with that. Try asking differently.',
        'I can’t help with that.',
      ),
      pending: [],
    });
    expect(turn!.items).toEqual([]);
    expect(turn!.outcome?.message).toBe('I can’t help with that.');
  });

  it('keeps the text when it is not the refusal message', () => {
    const [turn] = buildAgentChatView({
      timeline: refused('Here is what I did first.', 'I can’t help with that.'),
      pending: [],
    });
    expect(turn!.items).toMatchObject([
      { kind: 'text', text: 'Here is what I did first.' },
    ]);
  });
});

describe('the latest failed turn of a signed-out agent', () => {
  const twoFailed = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
    at({ kind: 'turn.queued', ordinal: 1, text: 'A', attachmentIds: [] }, 'a'),
    at(
      { kind: 'turn.failed', code: 'model-failed', failureMessage: 'boom' },
      'a',
    ),
    at({ kind: 'turn.queued', ordinal: 2, text: 'B', attachmentIds: [] }, 'b'),
    at(
      { kind: 'turn.failed', code: 'model-failed', failureMessage: 'boom' },
      'b',
    ),
  ]);

  it('reads as signed out on the last failed turn only', () => {
    const [first, second] = buildAgentChatView({
      timeline: twoFailed,
      pending: [],
      sessionAgent: { signIn: 'signed-out', displayName: 'Gemini CLI' },
    });
    expect(first!.outcome?.message).toBe('boom');
    expect(second!.outcome).toMatchObject({
      message: 'You’ve been signed out of Gemini CLI.',
      action: 'retry-turn',
    });
  });

  it('keeps the stored outcomes without a session agent', () => {
    const turns = buildAgentChatView({ timeline: twoFailed, pending: [] });
    expect(turns.map((turn) => turn.outcome?.message)).toEqual([
      'boom',
      'boom',
    ]);
  });

  it('keeps the per-turn cache when the agent is signed in', () => {
    const [signedIn] = buildAgentChatView({
      timeline: twoFailed,
      pending: [],
      sessionAgent: { signIn: 'signed-in' },
    });
    const [again] = buildAgentChatView({ timeline: twoFailed, pending: [] });
    expect(signedIn).toBe(again);
  });

  it('names no agent when it has no display name', () => {
    const [, second] = buildAgentChatView({
      timeline: twoFailed,
      pending: [],
      sessionAgent: { signIn: 'signed-out' },
    });
    expect(second!.outcome?.message).toBe('You’ve been signed out.');
  });

  it('returns the same turn object on repeated builds', () => {
    const build = () =>
      buildAgentChatView({
        timeline: twoFailed,
        pending: [],
        sessionAgent: { signIn: 'signed-out', displayName: 'Gemini CLI' },
      });
    expect(build()[1]).toBe(build()[1]);
  });

  it('keeps the stored text of a failed turn that a later turn followed', () => {
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      at(
        { kind: 'turn.queued', ordinal: 1, text: 'A', attachmentIds: [] },
        'a',
      ),
      at(
        { kind: 'turn.failed', code: 'model-failed', failureMessage: 'boom' },
        'a',
      ),
      at(
        { kind: 'turn.queued', ordinal: 2, text: 'B', attachmentIds: [] },
        'b',
      ),
      at({ kind: 'turn.completed' }, 'b'),
    ]);
    const [failed] = buildAgentChatView({
      timeline,
      pending: [],
      sessionAgent: { signIn: 'signed-out', displayName: 'Gemini CLI' },
    });
    expect(failed!.outcome?.message).toBe('boom');
  });
});
