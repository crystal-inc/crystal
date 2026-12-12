import type {
  AgentTimelineEvent as AgentSessionEvent,
  AgentTimelineEventPayload as AgentSessionEventPayload,
} from '@/features/agent/domain/agentTimeline';
import { describe, expect, it } from 'vitest';
import {
  activeAgentTurn,
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';

const event = (
  seq: number,
  payload: AgentSessionEventPayload,
  turnId: string | null = 't1',
  sessionPath: string[] = [],
  createdAt = '2026-10-01T10:00:00Z',
): AgentSessionEvent => ({ seq, turnId, sessionPath, payload, createdAt });
const fold = (...events: AgentSessionEvent[]) =>
  foldAgentEvents(EMPTY_AGENT_TIMELINE, events);
const asset = `sha256:${'a'.repeat(64)}`;

describe('agent timeline', () => {
  it('keeps a failed MCP tool’s identity, code and detail', () => {
    const mcp = { server: 'linear', tool: 'create_issue' };
    const timeline = fold(
      event(1, {
        kind: 'tool.started',
        step: 0,
        toolCallId: 'call-1',
        name: 'user-mcp',
        subject: null,
        count: 1,
        mcp,
      }),
      event(2, {
        kind: 'tool.failed',
        toolCallId: 'call-1',
        name: 'user-mcp',
        code: 'mcp-tool-error',
        detail: 'Issue could not be created.',
      }),
    );
    expect(timeline.turns[0]?.items).toMatchObject([
      {
        mcp,
        failureCode: 'mcp-tool-error',
        detail: 'Issue could not be created.',
      },
    ]);
  });

  it('retains the request name at completion and the failure code on failure', () => {
    const started = {
      kind: 'tool.started',
      step: 0,
      name: 'native:request:command',
      subject: 'pnpm test',
      count: 1,
    } as const;
    const timeline = fold(
      event(1, { ...started, toolCallId: 'allowed' }),
      event(2, {
        kind: 'tool.completed',
        toolCallId: 'allowed',
        name: 'native:request:command:conversation',
        subject: started.subject,
        count: 1,
        changedIds: [],
        lint: null,
      }),
      event(3, { ...started, toolCallId: 'denied' }),
      event(4, {
        kind: 'tool.failed',
        toolCallId: 'denied',
        name: started.name,
        code: 'request-denied',
      }),
    );
    expect(timeline.turns[0]?.items).toMatchObject([
      { name: 'native:request:command:conversation', failureCode: null },
      { name: 'native:request:command', failureCode: 'request-denied' },
    ]);
  });

  it('persists action cards in the artifact catalog without adding inspection images', () => {
    const artifact = {
      kind: 'ui' as const,
      component: 'action-card' as const,
      id: 'action:1',
      title: 'Preview',
      action: { type: 'open-browser' as const, url: 'http://localhost:5173' },
      references: [],
    };
    const events = [
      event(1, {
        kind: 'tool.started',
        step: 0,
        toolCallId: 'c1',
        name: 'show_in_chat',
        subject: null,
        count: 0,
      }),
      event(2, { kind: 'artifact.available', toolCallId: 'c1', artifact }),
      event(3, {
        kind: 'message.completed',
        step: 0,
        text: '![Preview](artifact:action:1)',
      }),
    ];
    const timeline = fold(...events);
    expect(timeline.artifacts).toEqual([{ seq: 2, artifact }]);
    expect(
      timeline.turns[0]?.items.filter((item) => item.kind === 'ui'),
    ).toEqual([{ kind: 'ui', seq: 2, artifact }]);
    expect(foldAgentEvents(timeline, events)).toBe(timeline);
    expect(
      timeline.turns[0]?.items.find((item) => item.kind === 'tool'),
    ).toMatchObject({ name: 'show_in_chat', lookAssetRefs: [] });
    expect(foldAgentEvents(EMPTY_AGENT_TIMELINE, events)).toEqual(timeline);
  });

  it('keeps the pre-steering image version when completion appends a continuation', () => {
    const first = {
      kind: 'image' as const,
      id: asset,
      assetRef: asset,
      references: ['/tmp/same.png'],
    };
    const second = {
      ...first,
      id: `sha256:${'b'.repeat(64)}`,
      assetRef: `sha256:${'b'.repeat(64)}`,
    };
    const before = '![Before](/tmp/same.png)';
    const after = '![After](/tmp/same.png)';
    const timeline = fold(
      event(1, {
        kind: 'artifact.available',
        toolCallId: 'one',
        artifact: first,
      }),
      event(2, { kind: 'message.delta', step: 1, attempt: 1, delta: before }),
      event(3, {
        kind: 'message.received',
        messageId: 'steer',
        text: 'Change it',
        attachmentIds: [],
      }),
      event(4, {
        kind: 'artifact.available',
        toolCallId: 'two',
        artifact: second,
      }),
      event(5, { kind: 'message.completed', step: 1, text: before + after }),
    );
    expect(
      timeline.turns[0]?.items
        .filter((item) => item.kind === 'text')
        .map((item) => ({ text: item.text, artifactSeq: item.artifactSeq })),
    ).toEqual([
      { text: before, artifactSeq: 2 },
      { text: after, artifactSeq: 5 },
    ]);
  });

  it('retains the observed file snapshot for each message across later overwrites and replay', () => {
    const first = {
      kind: 'image' as const,
      id: asset,
      assetRef: asset,
      references: ['/tmp/same.png'],
    };
    const second = {
      ...first,
      id: `sha256:${'b'.repeat(64)}`,
      assetRef: `sha256:${'b'.repeat(64)}`,
    };
    const events = [
      event(1, {
        kind: 'artifact.available',
        toolCallId: 'one',
        artifact: first,
      }),
      event(2, {
        kind: 'message.delta',
        step: 1,
        attempt: 1,
        delta: '![First](/tmp/same.png)',
      }),
      event(3, {
        kind: 'message.completed',
        step: 1,
        text: '![First](/tmp/same.png)',
      }),
      event(4, {
        kind: 'artifact.available',
        toolCallId: 'two',
        artifact: second,
      }),
      event(5, {
        kind: 'message.completed',
        step: 2,
        text: '![Second](/tmp/same.png)',
      }),
    ];
    const timeline = fold(...events);
    expect(
      timeline.turns[0]?.items
        .filter((item) => item.kind === 'text')
        .map((item) => item.artifactSeq),
    ).toEqual([3, 5]);
    expect(foldAgentEvents(timeline, events)).toBe(timeline);
  });

  it('keeps queued steering below the full streaming reply until delivery', () => {
    const events = [
      event(1, {
        kind: 'message.delta',
        messageId: 'before',
        step: 0,
        attempt: 1,
        delta: 'out',
      }),
      event(2, {
        kind: 'message.received',
        pending: true,
        messageId: 'm1',
        text: '',
        attachmentIds: ['reference'],
      }),
      event(3, {
        kind: 'message.received',
        pending: true,
        messageId: 'm2',
        text: 'Use blue',
        attachmentIds: [],
      }),
      event(4, {
        kind: 'message.delta',
        messageId: 'before',
        step: 0,
        attempt: 1,
        delta: 'line',
      }),
      event(5, { kind: 'message.delivered', messageId: 'm1' }),
      event(6, {
        kind: 'message.delta',
        messageId: 'before',
        step: 0,
        attempt: 1,
        delta: '.',
      }),
      event(7, { kind: 'message.completed', step: 0, text: 'outline.' }),
      event(8, { kind: 'message.delivered', messageId: 'm1' }),
      event(9, {
        kind: 'message.delta',
        messageId: 'after',
        step: 1,
        attempt: 1,
        delta: 'Updated.',
      }),
    ];
    const waiting = fold(...events.slice(0, 4));
    expect(waiting.turns[0]?.items).toMatchObject([
      { kind: 'text', text: 'outline' },
    ]);
    expect(waiting.turns[0]?.pendingMessages).toMatchObject([
      { messageId: 'm1', attachmentIds: ['reference'] },
      { messageId: 'm2', text: 'Use blue' },
    ]);

    const delivered = foldAgentEvents(waiting, events.slice(4));
    expect(delivered).toEqual(fold(...events));
    expect(delivered.turns[0]?.items).toMatchObject([
      { kind: 'text', text: 'outline.', final: true },
      { kind: 'user-message', messageId: 'm1' },
      { kind: 'text', text: 'Updated.' },
    ]);
    expect(delivered.turns[0]?.pendingMessages).toMatchObject([
      { messageId: 'm2' },
    ]);
  });

  it('places completion-only continuation after the accepted steering message', () => {
    const timeline = fold(
      event(1, { kind: 'message.delta', step: 0, attempt: 1, delta: 'Before' }),
      event(2, {
        kind: 'message.received',
        messageId: 'm1',
        text: 'Blue',
        attachmentIds: [],
      }),
      event(3, { kind: 'message.completed', step: 0, text: 'BeforeAfter' }),
    );
    expect(timeline.turns[0]?.items).toMatchObject([
      { kind: 'text', text: 'Before', final: true },
      { kind: 'user-message', messageId: 'm1' },
      { kind: 'text', text: 'After', final: true },
    ]);
  });

  it('keeps repeated steering IDs idempotent and distinct identical requests intact', () => {
    const timeline = fold(
      event(1, {
        kind: 'message.received',
        messageId: 'm1',
        text: 'Blue',
        attachmentIds: ['a'],
      }),
      event(2, {
        kind: 'message.received',
        messageId: 'm1',
        text: 'Blue',
        attachmentIds: ['a'],
      }),
      event(3, {
        kind: 'message.received',
        messageId: 'm2',
        text: 'Blue',
        attachmentIds: ['a'],
      }),
    );
    expect(timeline.turns[0]?.items).toMatchObject([
      { kind: 'user-message', messageId: 'm1' },
      { kind: 'user-message', messageId: 'm2' },
    ]);
  });

  it('replays steering messages between assistant segments without resetting the active turn', () => {
    const events = [
      event(1, {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Build a card',
        attachmentIds: ['original'],
      }),
      event(2, { kind: 'turn.started', ordinal: 1 }),
      event(3, {
        kind: 'message.delta',
        step: 0,
        attempt: 1,
        delta: 'First. ',
      }),
      event(4, {
        kind: 'message.received',
        messageId: 'm1',
        text: 'Make it blue',
        attachmentIds: ['blue'],
      }),
      event(5, { kind: 'message.delta', step: 0, attempt: 1, delta: 'Blue. ' }),
      event(6, {
        kind: 'message.received',
        messageId: 'm2',
        text: 'Make it blue',
        attachmentIds: ['reference'],
      }),
      event(7, { kind: 'message.delta', step: 0, attempt: 1, delta: 'Done.' }),
      event(8, {
        kind: 'message.completed',
        step: 0,
        text: 'First. Blue. Done.',
      }),
    ];
    const live = events.reduce(
      (timeline, item) => foldAgentEvents(timeline, [item]),
      EMPTY_AGENT_TIMELINE,
    );
    expect(live).toEqual(fold(...events));
    expect(live.turns).toHaveLength(1);
    expect(activeAgentTurn(live)).toMatchObject({
      turnId: 't1',
      userText: 'Build a card',
      attachmentIds: ['original'],
      phase: 'running',
    });
    expect(live.turns[0]?.items).toMatchObject([
      { kind: 'text', text: 'First. ', final: true },
      {
        kind: 'user-message',
        messageId: 'm1',
        text: 'Make it blue',
        attachmentIds: ['blue'],
      },
      { kind: 'text', text: 'Blue. ', final: true },
      {
        kind: 'user-message',
        messageId: 'm2',
        text: 'Make it blue',
        attachmentIds: ['reference'],
      },
      { kind: 'text', text: 'Done.', final: true },
    ]);
    expect(foldAgentEvents(live, events)).toBe(live);
  });

  it('retracts assistant segments while retaining the accepted steering messages', () => {
    const timeline = fold(
      event(1, { kind: 'message.delta', step: 0, attempt: 1, delta: 'First' }),
      event(2, {
        kind: 'message.received',
        messageId: 'm1',
        text: 'Blue',
        attachmentIds: [],
      }),
      event(3, { kind: 'message.delta', step: 0, attempt: 1, delta: 'Second' }),
      event(4, { kind: 'message.retracted', step: 0 }),
    );
    expect(timeline.turns[0]?.items).toMatchObject([
      { kind: 'user-message', messageId: 'm1', text: 'Blue' },
    ]);
  });

  it('retains run start and terminal timestamps from the durable event log', () => {
    const startedAt = '2026-10-01T10:00:03.000Z';
    const endedAt = '2026-10-01T10:01:08.000Z';
    const running = fold(
      event(1, {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Make a hero',
        attachmentIds: [],
      }),
      event(2, { kind: 'turn.started', ordinal: 1 }, 't1', [], startedAt),
    );
    expect(running.turns[0]).toMatchObject({
      startedAtMs: Date.parse(startedAt),
      endedAtMs: null,
    });
    const completed = foldAgentEvents(running, [
      event(3, { kind: 'turn.completed' }, 't1', [], endedAt),
    ]);
    expect(completed.turns[0]).toMatchObject({
      startedAtMs: Date.parse(startedAt),
      endedAtMs: Date.parse(endedAt),
    });
    expect(
      foldAgentEvents(completed, [
        event(3, { kind: 'turn.completed' }, 't1', [], endedAt),
      ]),
    ).toBe(completed);
  });
  it('preserves the photo attribution from a completed image tool', () => {
    const photoAttribution = {
      credit: 'Photo by Ana Example on Pexels',
      pageUrl: 'https://www.pexels.com/photo/1/',
    };
    const timeline = fold(
      event(1, {
        kind: 'tool.completed',
        toolCallId: 'p',
        name: 'place_image',
        subject: 'Sunlit studio',
        count: 1,
        changedIds: ['image-1'],
        lint: null,
        photoAttribution,
      }),
    );
    expect(timeline.turns[0]?.items).toEqual([
      expect.objectContaining({ name: 'place_image', photoAttribution }),
    ]);
  });
  it('preserves all photo credits from a completed edit', () => {
    const photoAttributions = [
      {
        credit: 'Photo by Ana on Pexels',
        pageUrl: 'https://www.pexels.com/photo/1/',
      },
      {
        credit: 'Photo by Bo on Pexels',
        pageUrl: 'https://www.pexels.com/photo/2/',
      },
    ];
    const timeline = fold(
      event(1, {
        kind: 'tool.completed',
        toolCallId: 'e',
        name: 'edit',
        subject: 'Hero',
        count: 2,
        changedIds: ['a', 'b'],
        lint: null,
        photoAttributions,
      }),
    );
    expect(timeline.turns[0]?.items).toEqual([
      expect.objectContaining({ name: 'edit', photoAttributions }),
    ]);
  });
  it('builds a turn with text, tool cards, and review', () => {
    const running = fold(
      event(1, {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Make a hero',
        attachmentIds: [],
      }),
      event(2, { kind: 'turn.started', ordinal: 1 }),
      event(3, {
        kind: 'tool.started',
        step: 0,
        toolCallId: 'r',
        name: 'read',
        subject: null,
        count: 0,
      }),
      event(4, { kind: 'message.delta', step: 1, attempt: 1, delta: 'Hel' }),
      event(5, { kind: 'message.delta', step: 1, attempt: 1, delta: 'lo' }),
      event(6, {
        kind: 'tool.started',
        step: 2,
        toolCallId: 'e',
        name: 'edit',
        subject: null,
        count: 1,
      }),
    );
    expect(activeAgentTurn(running)?.turnId).toBe('t1');
    expect(running.turns[0]).toMatchObject({
      ordinal: 1,
      userText: 'Make a hero',
      phase: 'running',
      items: [
        { kind: 'tool' },
        { kind: 'text', text: 'Hello', final: false },
        { kind: 'tool', status: 'running' },
      ],
    });
    const done = foldAgentEvents(running, [
      event(7, {
        kind: 'tool.completed',
        toolCallId: 'e',
        name: 'edit',
        subject: 'Hero',
        count: 2,
        changedIds: ['hero'],
        lint: { errorCount: 0, warningCount: 1 },
      }),
      event(8, {
        kind: 'review.lint',
        round: 1,
        errorCount: 0,
        warningCount: 1,
      }),

      event(10, { kind: 'turn.completed' }),
    ]);
    expect(activeAgentTurn(done)).toBeNull();
    expect(done.turns[0]).toMatchObject({
      phase: 'completed',
      items: [
        { kind: 'tool' },
        { kind: 'text', final: true },
        {
          kind: 'tool',
          status: 'completed',
          subject: 'Hero',
          count: 2,
          changedIds: ['hero'],
        },
      ],
    });
  });

  it('keeps an ordinary text retry in its original position relative to tools', () => {
    const timeline = fold(
      event(1, { kind: 'message.delta', step: 0, attempt: 1, delta: 'Before' }),
      event(2, {
        kind: 'tool.started',
        step: 1,
        toolCallId: 'read',
        name: 'read',
        subject: null,
        count: 0,
      }),
      event(3, { kind: 'message.delta', step: 0, attempt: 2, delta: 'Retry' }),
    );
    expect(timeline.turns[0]?.items).toMatchObject([
      { kind: 'text', text: 'Retry' },
      { kind: 'tool', toolCallId: 'read' },
    ]);
  });

  it('replaces a retried text step and freezes completed text', () => {
    const timeline = fold(
      event(1, { kind: 'message.delta', step: 2, attempt: 1, delta: 'Hel' }),
      event(2, { kind: 'message.delta', step: 2, attempt: 1, delta: 'lo wor' }),
      event(3, { kind: 'message.delta', step: 2, attempt: 2, delta: 'Hello' }),
      event(4, { kind: 'message.delta', step: 2, attempt: 1, delta: ' stale' }),
      event(5, { kind: 'message.delta', step: 2, attempt: 2, delta: ' world' }),
      event(6, { kind: 'message.completed', step: 2, text: 'Hello world!' }),
      event(7, { kind: 'message.delta', step: 2, attempt: 3, delta: 'late' }),
    );
    expect(timeline.turns[0]?.items).toEqual([
      { kind: 'text', step: 2, attempt: 2, text: 'Hello world!', final: true },
    ]);
  });

  it('removes a finish message rejected by review while retaining later work', () => {
    const timeline = fold(
      event(1, {
        kind: 'message.delta',
        step: 1,
        attempt: 1,
        delta: 'Connection unavailable.',
      }),
      event(2, {
        kind: 'message.completed',
        step: 1,
        text: 'Connection unavailable.',
      }),
      event(3, { kind: 'message.retracted', step: 1 }),
      event(4, {
        kind: 'tool.completed',
        toolCallId: 'edit-1',
        name: 'edit',
        subject: 'Hero',
        count: 1,
        changedIds: ['hero'],
        lint: null,
      }),
      event(5, {
        kind: 'message.completed',
        step: 3,
        text: 'Created the design.',
      }),
    );
    expect(timeline.turns[0]?.items).toEqual([
      expect.objectContaining({ kind: 'tool', toolCallId: 'edit-1' }),
      expect.objectContaining({
        kind: 'text',
        step: 3,
        text: 'Created the design.',
      }),
    ]);
  });

  it('ignores replayed events by sequence', () => {
    const events = [
      event(1, { kind: 'turn.started', ordinal: 1 }),
      event(2, { kind: 'message.delta', step: 0, attempt: 1, delta: 'x' }),
    ];
    const once = fold(...events);
    expect(foldAgentEvents(once, events)).toBe(once);
  });

  it('records failures and cancellations and keeps terminal text frozen', () => {
    const failed = fold(
      event(1, { kind: 'turn.started', ordinal: 1 }),
      event(2, { kind: 'message.delta', step: 0, attempt: 1, delta: 'x' }),
      event(3, { kind: 'turn.failed', code: 'model-overloaded' }),
      event(4, { kind: 'message.delta', step: 0, attempt: 2, delta: 'late' }),
      event(5, { kind: 'message.completed', step: 1, text: 'also late' }),
    );
    expect(failed.turns[0]).toMatchObject({
      phase: 'failed',
      failureCode: 'model-overloaded',
      items: [{ text: 'x', final: true }],
    });
    expect(
      fold(
        event(1, { kind: 'turn.started', ordinal: 1 }, 't2'),
        event(2, { kind: 'turn.cancelled' }, 't2'),
      ).turns[0],
    ).toMatchObject({ phase: 'cancelled', failureCode: null });
  });

  it('advances past a legacy turn.undone without creating or changing chat turns', () => {
    const completed = fold(event(1, { kind: 'turn.completed' }));
    const undone = event(2, {
      kind: 'turn.undone',
      result: 'partial',
      reverted: 2,
      skipped: 1,
    });
    const replay = foldAgentEvents(completed, [undone]);
    expect(replay.lastSeq).toBe(2);
    expect(replay.turns).toBe(completed.turns);
    expect(foldAgentEvents(replay, [undone])).toBe(replay);
    expect(fold(undone).turns).toEqual([]);
  });

  it('keeps a failed tool card’s subject and count from its start event', () => {
    const timeline = fold(
      event(1, {
        kind: 'tool.started',
        step: 0,
        toolCallId: 'edit-1',
        name: 'edit',
        subject: 'Hero frame',
        count: 3,
      }),
      event(2, {
        kind: 'tool.failed',
        toolCallId: 'edit-1',
        name: 'edit',
        code: 'document-moved',
      }),
    );
    expect(timeline.turns[0]?.items).toEqual([
      expect.objectContaining({
        kind: 'tool',
        toolCallId: 'edit-1',
        status: 'failed',
        subject: 'Hero frame',
        count: 3,
      }),
    ]);
  });

  it('attaches look images to one card and creates an orphan card', () => {
    const timeline = fold(
      event(1, {
        kind: 'tool.started',
        step: 3,
        toolCallId: 'l',
        name: 'look',
        subject: null,
        count: 0,
      }),
      event(2, {
        kind: 'artifact.available',
        toolCallId: 'l',
        artifact: { kind: 'image', id: asset, assetRef: asset, references: [] },
      }),
      event(3, {
        kind: 'artifact.available',
        toolCallId: 'l',
        artifact: { kind: 'image', id: asset, assetRef: asset, references: [] },
      }),
      event(4, {
        kind: 'artifact.available',
        toolCallId: 'orphan',
        artifact: { kind: 'image', id: asset, assetRef: asset, references: [] },
      }),
    );
    expect(timeline.turns[0]?.items).toEqual([
      expect.objectContaining({ toolCallId: 'l', lookAssetRefs: [asset] }),
      expect.objectContaining({
        toolCallId: 'orphan',
        name: 'look',
        status: 'completed',
        lookAssetRefs: [asset],
      }),
    ]);
  });

  it('nests child events and preserves them when spawn arrives later', () => {
    const timeline = fold(
      event(
        1,
        {
          kind: 'tool.started',
          step: 1,
          toolCallId: 'ce',
          name: 'edit',
          subject: null,
          count: 1,
        },
        't1',
        ['c1'],
      ),
      event(2, {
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
      event(3, { kind: 'turn.completed' }, 't1', ['c1']),
      event(4, { kind: 'notice', code: 'history-compacted', severity: 'info' }),
    );
    expect(timeline.turns[0]?.items).toEqual([
      expect.objectContaining({
        kind: 'child',
        childSessionId: 'c1',
        frameId: 'f1',
        status: 'completed',
        toolCallId: 'spawn-1',
        brief: 'Build the card',
        items: [expect.objectContaining({ toolCallId: 'ce' })],
      }),
      expect.objectContaining({ kind: 'notice', code: 'history-compacted' }),
    ]);
  });

  it('routes a durable child turn id into its parent card after replay', () => {
    const timeline = fold(
      event(1, { kind: 'turn.started', ordinal: 1 }, 'parent'),
      event(
        2,
        {
          kind: 'agent.spawned',
          childSessionId: 'child-session',
          childTurnId: 'child-turn',
          toolCallId: 'spawn',
          index: 0,
          frameId: 'frame',
          name: null,
          brief: 'Variant',
          modelId: 'crystal:test',
        },
        'parent',
      ),
      event(
        3,
        { kind: 'message.completed', step: 1, text: 'Wariant gotowy' },
        'child-turn',
        ['child-session'],
      ),
      event(4, { kind: 'turn.completed' }, 'child-turn', ['child-session']),
      event(
        5,
        {
          kind: 'agent.completed',
          childSessionId: 'child-session',
          childTurnId: 'child-turn',
          frameId: 'frame',
          status: 'completed',
          code: null,
        },
        'parent',
      ),
    );
    expect(timeline.turns).toHaveLength(1);
    expect(timeline.turns[0]).toMatchObject({
      turnId: 'parent',
      items: [
        {
          kind: 'child',
          status: 'completed',
          items: [{ kind: 'text', text: 'Wariant gotowy' }],
        },
      ],
    });
  });

  it('routes nested descendants and freezes their text on root completion', () => {
    const timeline = fold(
      event(
        1,
        { kind: 'message.delta', step: 0, attempt: 1, delta: 'nested' },
        't1',
        ['c1', 'c2'],
      ),
      event(2, { kind: 'turn.completed' }),
    );
    expect(timeline.turns[0]?.items).toMatchObject([
      {
        kind: 'child',
        items: [
          {
            kind: 'child',
            items: [{ kind: 'text', text: 'nested', final: true }],
          },
        ],
      },
    ]);
  });

  it('advances the cursor without creating a turn for session events', () => {
    expect(fold(event(1, { kind: 'turn.completed' }, null))).toEqual({
      lastSeq: 1,
      turns: [],
    });
  });
});

describe('device recovery status', () => {
  it.each(['turn.completed', 'turn.failed', 'turn.cancelled'] as const)(
    'clears recovery after %s and ignores late recovery statuses',
    (kind) => {
      const active = fold(
        event(1, { kind: 'turn.started', ordinal: 1 }),
        event(2, { kind: 'device.recovery', status: 'running' }),
      );
      expect(active.turns[0]).toMatchObject({
        phase: 'running',
        recovering: true,
      });
      const terminal: AgentSessionEventPayload =
        kind === 'turn.failed'
          ? { kind, code: 'device-recovery-unavailable' }
          : kind === 'turn.completed'
            ? { kind }
            : { kind: 'turn.cancelled' };
      const settled = foldAgentEvents(active, [
        event(3, terminal),
        event(4, { kind: 'device.recovery', status: 'running' }),
      ]);
      expect(settled.turns[0]).toMatchObject({ recovering: false });
      expect(settled.turns[0]?.phase).not.toBe('running');
    },
  );
  it('ends recovery on its explicit completion while the turn continues', () => {
    const timeline = fold(
      event(1, { kind: 'turn.started', ordinal: 1 }),
      event(2, { kind: 'device.recovery', status: 'running' }),
      event(3, { kind: 'device.recovery', status: 'completed' }),
    );
    expect(timeline.turns[0]).toMatchObject({
      phase: 'running',
      recovering: false,
    });
    expect(timeline.turns[0]?.items).toEqual([]);
  });
});

it('tracks recovery on the affected child and ignores recovery after that child ends', () => {
  const timeline = fold(
    event(1, { kind: 'turn.started', ordinal: 1 }),
    event(2, {
      kind: 'agent.spawned',
      childSessionId: 'child',
      childTurnId: 'child-turn',
      toolCallId: 'spawn',
      index: 0,
      frameId: null,
      name: 'Hero',
      brief: 'Create hero',
      modelId: 'local',
    }),
    event(3, { kind: 'turn.started', ordinal: 1 }, 'child-turn', ['child']),
    event(4, { kind: 'device.recovery', status: 'running' }, 'child-turn', [
      'child',
    ]),
  );
  expect(timeline.turns[0]?.recovering).toBeUndefined();
  expect(timeline.turns[0]?.items[0]).toMatchObject({
    kind: 'child',
    recovering: true,
    done: false,
  });
  const settled = foldAgentEvents(timeline, [
    event(
      5,
      { kind: 'turn.failed', code: 'device-recovery-unavailable' },
      'child-turn',
      ['child'],
    ),
    event(6, { kind: 'device.recovery', status: 'running' }, 'child-turn', [
      'child',
    ]),
  ]);
  expect(settled.turns[0]?.items[0]).toMatchObject({
    kind: 'child',
    recovering: false,
    done: true,
  });
});
