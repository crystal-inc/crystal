import { describe, expect, it } from 'vitest';
import {
  AGENT_SESSION_NOTICE_CODES,
  AGENT_TURN_FAILURE_CODES,
  AgentEditorContextSchema,
  AgentSendMessageInputSchema,
  AgentSessionEventPayloadSchema,
  AgentSessionEventSchema,
  AgentSessionStreamItemSchema,
  AgentCanvasActivitySchema,
  AgentSessionModelChoiceSchema,
  AgentSessionModelOptionSchema,
  AgentSessionSummarySchema,
  AgentTurnIdSchema,
  AgentTurnStatusSchema,
  agentContract,
} from './contract';

const asset = `sha256:${'a'.repeat(64)}`;

it('describes the editor context as the page and its selection only', () => {
  const input = { pageId: 'page', selectedIds: ['hero'] };
  expect(AgentEditorContextSchema.parse(input)).toEqual(input);
  expect(
    AgentEditorContextSchema.safeParse({
      ...input,
      space: { id: 'space', panes: [] },
    }).success,
  ).toBe(false);
});

describe('agent event vocabulary', () => {
  it.each([
    {
      kind: 'turn.retry',
      attempt: 1,
      phase: 'access',
      category: 'editor',
      code: 'provider-secret',
    },
    {
      kind: 'turn.retry',
      attempt: 1,
      phase: 'access',
      category: 'editor',
      message: 'provider-secret',
    },
    {
      kind: 'turn.retry',
      attempt: 1,
      phase: 'invented',
      category: 'unexpected',
    },
    {
      kind: 'agent.interrupted',
      attempt: 1,
      source: 'worker-error',
      category: 'provider-secret',
    },
    {
      kind: 'agent.interrupted',
      attempt: 1,
      source: 'worker-error',
      category: 'unexpected',
      stack: 'provider-secret',
    },
  ])('refuses unbounded retry or cancellation diagnostics %#', (payload) => {
    expect(AgentSessionEventPayloadSchema.safeParse(payload).success).toBe(
      false,
    );
  });

  it.each(['agent.spawned', 'agent.completed'] as const)(
    'preserves every assigned frame in %s events',
    (kind) => {
      const payload = {
        kind,
        childSessionId: 'child',
        childTurnId: 'child-turn',
        frameId: 'variant-a',
        frameIds: ['variant-a', 'variant-b'],
        ...(kind === 'agent.spawned'
          ? {
              toolCallId: 'spawn',
              index: 0,
              name: null,
              brief: 'Design both variants.',
              modelId: 'device-model',
            }
          : { status: 'completed', code: null }),
      };
      expect(AgentSessionEventPayloadSchema.parse(payload)).toEqual(payload);
      expect(
        AgentSessionEventPayloadSchema.safeParse({
          ...payload,
          frameIds: ['variant-a', ''],
        }).success,
      ).toBe(false);
    },
  );

  it.each([
    { kind: 'turn.queued', ordinal: 1, text: 'Make a hero', attachmentIds: [] },
    { kind: 'turn.started', ordinal: 1 },
    {
      kind: 'turn.retry',
      attempt: 2,
      phase: 'access',
      category: 'editor',
      code: 'timeout',
    },
    {
      kind: 'agent.interrupted',
      attempt: 1,
      source: 'worker-error',
      childTurnId: 'child-turn',
      category: 'lease-lost',
    },
    {
      kind: 'agent.interrupted',
      attempt: 1,
      source: 'parent-abort',
      category: 'cancelled',
    },
    { kind: 'turn.failed', code: 'model-rate-limited' },
    {
      kind: 'turn.failed',
      code: 'model-usage-limit',
      failureMessage: 'Fable 5.1 requires usage credits.',
      usageLimitResetsAt: 1793902200,
    },
    { kind: 'turn.failed', code: 'interrupted' },
    { kind: 'turn.cancelled' },
    { kind: 'message.delta', step: 0, attempt: 1, delta: 'Hel' },
    { kind: 'message.completed', step: 0, text: 'Hello' },
    { kind: 'message.retracted', step: 0 },
    {
      kind: 'tool.started',
      step: 1,
      toolCallId: 'c1',
      name: 'edit',
      subject: null,
      count: 3,
    },
    {
      kind: 'tool.canvas-targets',
      toolCallId: 'c1',
      targets: [
        { operation: 'create', pageId: 'p1', nodeIds: ['a', 'nested'] },
      ],
    },
    {
      kind: 'tool.canvas-committed',
      toolCallId: 'c1',
      createdIds: ['a', 'nested'],
      createdRootIds: ['a'],
      serverSequence: 4,
    },
    {
      kind: 'tool.completed',
      toolCallId: 'c1',
      name: 'edit',
      subject: 'Hero',
      count: 12,
      changedIds: ['a'],
      lint: { errorCount: 0, warningCount: 2 },
    },
    {
      kind: 'tool.completed',
      toolCallId: 'c1',
      name: 'edit',
      subject: null,
      count: 2,
      changedIds: ['a', 'nested'],
      createdIds: ['a', 'nested'],
      createdRootIds: ['a'],
      serverSequence: 4,
      lint: null,
    },
    {
      kind: 'tool.failed',
      toolCallId: 'c1',
      name: 'edit',
      code: 'document-moved',
    },
    {
      kind: 'artifact.available',
      toolCallId: 'c2',
      artifact: { kind: 'image', id: asset, assetRef: asset, references: [] },
    },
    {
      kind: 'artifact.available',
      toolCallId: 'card-1',
      artifact: {
        kind: 'ui',
        component: 'action-card',
        id: 'ui:card-1',
        title: 'Connect project',
        action: { type: 'connect-project', directory: '/tmp/project' },
        references: [],
      },
    },
    { kind: 'review.lint', round: 1, errorCount: 2, warningCount: 0 },

    {
      kind: 'agent.spawned',
      childSessionId: 'sub-1',
      childTurnId: 'subt-1',
      toolCallId: 'agent:t1:step:1',
      index: 0,
      frameId: 'agent-frame-1',
      name: 'Calm',
      brief:
        'Landing page for a tea shop. Direction: calm, airy, lots of white space.',
      modelId: 'crystal:google-vertex:gemini-2.5-pro',
    },
    {
      kind: 'agent.completed',
      childSessionId: 'sub-1',
      childTurnId: 'subt-1',
      frameId: 'agent-frame-1',
      status: 'completed',
      code: null,
    },
    {
      kind: 'agent.completed',
      childSessionId: 'sub-2',
      childTurnId: 'subt-2',
      frameId: 'agent-frame-2',
      status: 'failed',
      code: 'step-limit',
    },
    {
      kind: 'agent.spawned',
      childSessionId: 'sub-3',
      childTurnId: 'subt-3',
      toolCallId: 'c3',
      index: 2,
      frameId: null,
      name: 'Code',
      brief: 'Inspect the local app.',
      modelId: 'device-model',
    },
    {
      kind: 'agent.completed',
      childSessionId: 'sub-3',
      childTurnId: 'subt-3',
      frameId: null,
      status: 'completed',
      code: null,
    },
    { kind: 'notice', code: 'lint-unavailable', severity: 'warning' },
  ])('accepts $kind', (payload) => {
    expect(AgentSessionEventPayloadSchema.parse(payload)).toEqual(payload);
  });

  it('refuses an unknown kind, an open failure code, prose and extra fields', () => {
    expect(
      AgentSessionEventPayloadSchema.safeParse({ kind: 'turn.exploded' })
        .success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        kind: 'turn.failed',
        code: 'Something broke',
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        kind: 'turn.completed',
        message: 'Done!',
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        kind: 'notice',
        code: 'turn-undone',
        severity: 'info',
      }).success,
    ).toBe(false);
  });

  it('refuses an open child status and a spawned event without an explicit frameId', () => {
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        kind: 'agent.completed',
        childSessionId: 's',
        childTurnId: 't',
        frameId: 'f',
        status: 'exploded',
        code: null,
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        kind: 'agent.spawned',
        childSessionId: 's',
        childTurnId: 't',
        toolCallId: 'c',
        index: 0,
        name: null,
        brief: 'x',
        modelId: 'm',
      }).success,
    ).toBe(false);
  });

  it('keeps every code kebab-case and closed', () => {
    for (const code of [
      ...AGENT_TURN_FAILURE_CODES,
      ...AGENT_SESSION_NOTICE_CODES,
    ])
      expect(code).toMatch(/^[a-z][a-z0-9-]{1,63}$/);
    expect(new Set(AGENT_TURN_FAILURE_CODES).size).toBe(
      AGENT_TURN_FAILURE_CODES.length,
    );
  });

  it('bounds semantic canvas targets without allowing tool arguments', () => {
    const payload = {
      kind: 'tool.canvas-targets',
      toolCallId: 'c1',
      targets: [{ operation: 'read', pageId: 'p1', nodeIds: ['a'] }],
    };
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        ...payload,
        input: { text: 'private' },
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        ...payload,
        targets: [{ operation: 'search', pageId: 'p1', nodeIds: ['a'] }],
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        ...payload,
        targets: [{ operation: 'read', pageId: '', nodeIds: ['a'] }],
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        ...payload,
        targets: [
          { operation: 'read', pageId: 'p1', nodeIds: Array(4097).fill('a') },
        ],
      }).success,
    ).toBe(false);
  });

  it('carries four finite world corners only for a removed target', () => {
    const target = {
      operation: 'remove',
      pageId: 'p1',
      nodeIds: ['gone'],
      removedGeometry: [
        {
          nodeId: 'gone',
          points: [
            { x: 0, y: 0 },
            { x: 20, y: 0 },
            { x: 20, y: 10 },
            { x: 0, y: 10 },
          ],
        },
      ],
    };
    const payload = {
      kind: 'tool.canvas-targets',
      toolCallId: 'c1',
      targets: [target],
    };
    expect(AgentSessionEventPayloadSchema.parse(payload)).toEqual(payload);
    for (const invalid of [
      { ...target, operation: 'edit' },
      {
        ...target,
        removedGeometry: [
          { nodeId: 'other', points: target.removedGeometry[0]!.points },
        ],
      },
      {
        ...target,
        removedGeometry: [
          {
            nodeId: 'gone',
            points: target.removedGeometry[0]!.points.slice(1),
          },
        ],
      },
      {
        ...target,
        removedGeometry: [
          {
            nodeId: 'gone',
            points: [
              { x: NaN, y: 0 },
              ...target.removedGeometry[0]!.points.slice(1),
            ],
          },
        ],
      },
    ])
      expect(
        AgentSessionEventPayloadSchema.safeParse({
          ...payload,
          targets: [invalid],
        }).success,
      ).toBe(false);
  });

  it('wraps a payload in a sequenced record', () => {
    const record = {
      seq: 3,
      turnId: 't1',
      sessionPath: [],
      payload: { kind: 'turn.completed' },
      createdAt: '2026-10-01T10:00:00.000Z',
    };
    expect(AgentSessionEventSchema.parse(record)).toEqual(record);
    expect(
      AgentSessionEventSchema.safeParse({ ...record, seq: 0 }).success,
    ).toBe(false);
  });

  it('allows a zero cursor only for a transient stream-ready marker', () => {
    const ready = {
      seq: 0,
      turnId: null,
      sessionPath: [],
      payload: { kind: 'stream.ready' },
      createdAt: '2026-10-01T10:00:00.000Z',
    };
    expect(AgentSessionEventSchema.parse(ready)).toEqual(ready);
    expect(
      AgentSessionEventSchema.safeParse({
        ...ready,
        payload: { kind: 'turn.completed' },
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventSchema.safeParse({ ...ready, turnId: 't1' }).success,
    ).toBe(false);
    expect(
      AgentSessionEventSchema.safeParse({ ...ready, sessionPath: ['child'] })
        .success,
    ).toBe(false);
  });

  it('carries a photo credit and link on a completed tool card', () => {
    const payload = {
      kind: 'tool.completed',
      toolCallId: 'c1',
      name: 'place_image',
      subject: 'Coffee photo',
      count: 1,
      changedIds: ['photo'],
      lint: null,
      photoAttribution: {
        credit: 'Photo by Ana Example on Pexels',
        pageUrl: 'https://www.pexels.com/photo/1/',
      },
    };
    expect(AgentSessionEventPayloadSchema.parse(payload)).toEqual(payload);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        ...payload,
        photoAttribution: {
          ...payload.photoAttribution,
          pageUrl: 'http://example.com/',
        },
      }).success,
    ).toBe(false);
  });

  it('accepts user MCP tool events and keeps older tool events valid', () => {
    const tool = { toolCallId: 'user-mcp:1:a', name: 'user-mcp' };
    const started = {
      ...tool,
      kind: 'tool.started',
      step: 0,
      subject: null,
      count: 1,
    };
    const completed = {
      ...tool,
      kind: 'tool.completed',
      subject: null,
      count: 1,
      changedIds: [],
      lint: null,
    };
    const failed = {
      ...tool,
      kind: 'tool.failed',
      code: 'mcp-sign-in-required',
    };
    const mcp = { server: 'linear', tool: 'create_issue' };
    const events = [
      started,
      completed,
      failed,
      { ...started, mcp },
      { ...completed, detail: 'DES-412' },
      { ...failed, detail: 'Access denied' },
    ];
    for (const event of events) {
      expect(AgentSessionEventPayloadSchema.parse(event)).toEqual(event);
    }
    for (const event of [
      { ...started, mcp: { ...mcp, server: 'x'.repeat(129) } },
      { ...completed, detail: '' },
      { ...failed, detail: 'x'.repeat(241) },
      { ...started, mcpx: mcp },
    ]) {
      expect(AgentSessionEventPayloadSchema.safeParse(event).success).toBe(
        false,
      );
    }
  });

  it('carries distinct photo credits and all eight search attributions while refusing a ninth', () => {
    const edit = {
      kind: 'tool.completed',
      toolCallId: 'c1',
      name: 'edit',
      subject: 'Two photos',
      count: 2,
      changedIds: ['photo-a', 'photo-b'],
      lint: null,
      photoAttributions: [
        {
          credit: 'Photo by Ana on Pexels',
          pageUrl: 'https://www.pexels.com/photo/1/',
        },
        {
          credit: 'Photo by Bo on Pexels',
          pageUrl: 'https://www.pexels.com/photo/2/',
        },
      ],
    };
    expect(AgentSessionEventPayloadSchema.parse(edit)).toEqual(edit);

    const photo = {
      credit: 'Photo by Ana on Pexels',
      pageUrl: 'https://www.pexels.com/photo/1/',
    };
    const payload = {
      kind: 'tool.completed',
      toolCallId: 'search',
      name: 'search_images',
      subject: null,
      count: 0,
      changedIds: [],
      lint: null,
      photoAttributions: Array.from({ length: 8 }, () => photo),
    };
    expect(AgentSessionEventPayloadSchema.parse(payload)).toEqual(payload);
    const withThumbnail = (thumbnailUrl: string) => ({
      ...payload,
      photoAttributions: [{ ...photo, thumbnailUrl }],
    });
    const canonical = withThumbnail(
      'https://images.pexels.com/photos/1/pexels-photo-1.jpeg?w=280',
    );
    expect(AgentSessionEventPayloadSchema.parse(canonical)).toEqual(canonical);
    expect(
      AgentSessionEventPayloadSchema.safeParse(
        withThumbnail('https://example.com/thumbnail.jpg'),
      ).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        ...payload,
        photoAttributions: [...payload.photoAttributions, photo],
      }).success,
    ).toBe(false);
  });

  it('accepts only bounded durable undo receipt events', () => {
    for (const counts of [
      { result: 'undone', reverted: 2, skipped: 0 },
      { result: 'partial', reverted: 2, skipped: 1 },
    ]) {
      const payload = { kind: 'turn.undone', ...counts };
      expect(AgentSessionEventPayloadSchema.parse(payload)).toEqual(payload);
    }
    for (const result of ['conflict', 'already-undone', 'no-writes']) {
      expect(
        AgentSessionEventPayloadSchema.safeParse({
          kind: 'turn.undone',
          result,
          reverted: 0,
          skipped: 1,
        }).success,
      ).toBe(false);
    }
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        kind: 'turn.undone',
        result: 'undone',
        reverted: -1,
        skipped: 0,
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        kind: 'turn.undone',
        result: 'undone',
        reverted: 1_000_001,
        skipped: 0,
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        kind: 'turn.undone',
        result: 'undone',
        reverted: 1,
        skipped: 0,
        message: 'Done',
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        kind: 'turn.undone',
        result: 'undone',
        reverted: 1,
        skipped: 1,
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        kind: 'turn.undone',
        result: 'partial',
        reverted: 0,
        skipped: 1,
      }).success,
    ).toBe(false);
    expect(
      AgentSessionEventPayloadSchema.safeParse({
        kind: 'turn.undone',
        result: 'partial',
        reverted: 1,
        skipped: 0,
      }).success,
    ).toBe(false);
  });
});

describe('agent procedures', () => {
  it('exposes the exact agent procedure namespace', () => {
    expect(Object.keys(agentContract).sort()).toEqual([
      'acknowledgeAnalytics',
      'attachUrl',
      'cancelTurn',
      'completeAttachmentUpload',
      'createSession',
      'events',
      'eventsMany',
      'listModels',
      'listSessions',
      'listUndoableTurns',
      'pauseTurn',
      'pendingAnalytics',
      'prepareAttachmentUpload',
      'readAttachment',
      'readLookImage',
      'rebindSession',
      'resumeTurn',
      'sendMessage',
      'sendNow',
      'undoTurn',
    ]);
  });

  it('asks a running turn to take in a queued message now, gated by the session capability', () => {
    const input = agentContract.sendNow['~orpc'].inputSchema;
    const output = agentContract.sendNow['~orpc'].outputSchema;
    if (!input || !output) throw new Error('sendNow must declare its schemas');
    expect(input.parse({ turnId: 't1' })).toEqual({ turnId: 't1' });
    expect(input.parse({ turnId: 't1', messageId: 'm1' })).toEqual({
      turnId: 't1',
      messageId: 'm1',
    });
    expect(input.safeParse({ turnId: 't1', urgent: true }).success).toBe(false);
    for (const result of ['requested', 'nothing-waiting', 'already-ended'])
      expect(output.parse({ result })).toEqual({ result });
    expect(output.safeParse({ result: 'stopped' }).success).toBe(false);
    const message = {
      sessionId: 's1',
      text: 'Make it blue',
      editorContext: { pageId: null, selectedIds: [] },
    };
    for (const delivery of ['now', 'queue'] as const)
      expect(
        AgentSendMessageInputSchema.parse({ ...message, delivery }).delivery,
      ).toBe(delivery);
    expect(
      AgentSendMessageInputSchema.safeParse({ ...message, delivery: 'later' })
        .success,
    ).toBe(false);
    expect(
      AgentSessionSummarySchema.safeParse({
        sessionId: 's1',
        documentId: 'd1',
        model: {
          id: 'device:claude',
          executionLocation: 'device',
          canSendNow: true,
        },
        title: null,
        lastTurn: null,
        createdAt: '2026-10-01T10:00:00.000Z',
      }).success,
    ).toBe(true);
  });

  it('lists bounded undoable turn ids for a session', () => {
    const input = agentContract.listUndoableTurns['~orpc'].inputSchema;
    const output = agentContract.listUndoableTurns['~orpc'].outputSchema;
    if (!input || !output)
      throw new Error(
        'listUndoableTurns must declare input and output schemas',
      );
    expect(input.parse({ sessionId: 'session-1' })).toEqual({
      sessionId: 'session-1',
    });
    expect(input.safeParse({ sessionId: 'bad:session' }).success).toBe(false);
    expect(output.parse({ turnIds: ['turn-1', 'turn-2'] })).toEqual({
      turnIds: ['turn-1', 'turn-2'],
    });
    expect(output.safeParse({ turnIds: ['bad:turn'] }).success).toBe(false);
    expect(
      output.safeParse({
        turnIds: Array.from({ length: 10_001 }, (_, i) => `t${i}`),
      }).success,
    ).toBe(false);
  });

  it('accepts only closed and bounded undo turn results', () => {
    const input = agentContract.undoTurn['~orpc'].inputSchema;
    const output = agentContract.undoTurn['~orpc'].outputSchema;
    if (!input || !output)
      throw new Error('undoTurn must declare input and output schemas');
    expect(input.parse({ turnId: 'turn-1' })).toEqual({ turnId: 'turn-1' });
    expect(input.safeParse({ turnId: 'bad:turn' }).success).toBe(false);
    for (const value of [
      { result: 'undone', reverted: 2, skipped: 0 },
      { result: 'partial', reverted: 2, skipped: 1 },
      { result: 'conflict', reverted: 0, skipped: 1 },
      { result: 'already-undone', reverted: 2, skipped: 1 },
      { result: 'already-undone', reverted: 2, skipped: 0 },
      { result: 'no-writes', reverted: 0, skipped: 0 },
    ]) {
      expect(output.parse(value)).toEqual(value);
    }
    expect(
      output.safeParse({ result: 'failed', reverted: 0, skipped: 0 }).success,
    ).toBe(false);
    expect(
      output.safeParse({ result: 'undone', reverted: -1, skipped: 0 }).success,
    ).toBe(false);
    expect(
      output.safeParse({ result: 'undone', reverted: 1, skipped: 1_000_001 })
        .success,
    ).toBe(false);
    expect(
      output.safeParse({
        result: 'undone',
        reverted: 1,
        skipped: 0,
        message: 'Done',
      }).success,
    ).toBe(false);
    expect(
      output.safeParse({ result: 'undone', reverted: 1, skipped: 1 }).success,
    ).toBe(false);
    expect(
      output.safeParse({ result: 'undone', reverted: 0, skipped: 0 }).success,
    ).toBe(false);
    expect(
      output.safeParse({ result: 'partial', reverted: 1, skipped: 0 }).success,
    ).toBe(false);
    expect(
      output.safeParse({ result: 'partial', reverted: 0, skipped: 1 }).success,
    ).toBe(false);
    expect(
      output.safeParse({ result: 'conflict', reverted: 1, skipped: 1 }).success,
    ).toBe(false);
    expect(
      output.safeParse({ result: 'conflict', reverted: 0, skipped: 0 }).success,
    ).toBe(false);
    expect(
      output.safeParse({ result: 'already-undone', reverted: 0, skipped: 1 })
        .success,
    ).toBe(false);
    expect(
      output.safeParse({ result: 'no-writes', reverted: 1, skipped: 0 })
        .success,
    ).toBe(false);
    expect(
      output.safeParse({ result: 'no-writes', reverted: 0, skipped: 1 })
        .success,
    ).toBe(false);
    expect(AgentTurnStatusSchema.safeParse('undone').success).toBe(false);
  });

  it('refuses a turn id that could split a command id', () => {
    expect(AgentTurnIdSchema.safeParse('a:b').success).toBe(false);
    expect(AgentTurnIdSchema.safeParse('3f2a-x_1').success).toBe(true);
  });

  it('defaults attachments, trims text and bounds the message', () => {
    const parsed = AgentSendMessageInputSchema.parse({
      sessionId: 's1',
      text: '  Make a hero  ',
      editorContext: { pageId: 'p1', selectedIds: [] },
    });
    expect(parsed).toEqual({
      sessionId: 's1',
      text: 'Make a hero',
      attachmentIds: [],
      editorContext: { pageId: 'p1', selectedIds: [] },
    });
    expect(
      AgentSendMessageInputSchema.safeParse({ ...parsed, text: '   ' }).success,
    ).toBe(false);
    expect(
      AgentSendMessageInputSchema.safeParse({
        ...parsed,
        text: 'x'.repeat(1_048_577),
      }).success,
    ).toBe(false);
    expect(
      AgentSendMessageInputSchema.safeParse({
        ...parsed,
        attachmentIds: ['a:b'],
      }).success,
    ).toBe(false);
  });

  it('carries a full Unicode user message in send, queue and steering payloads', () => {
    const text = '💪'.repeat(1_048_576);
    const send = {
      sessionId: 's1',
      editorContext: { pageId: 'p1', selectedIds: [] },
    };
    const queued = { kind: 'turn.queued', ordinal: 1, attachmentIds: [] };
    const received = {
      kind: 'message.received',
      messageId: 't1',
      attachmentIds: [],
    };

    expect(AgentSendMessageInputSchema.parse({ ...send, text }).text).toBe(
      text,
    );
    for (const event of [queued, received]) {
      expect(
        AgentSessionEventPayloadSchema.safeParse({ ...event, text }).success,
      ).toBe(true);
      expect(
        AgentSessionEventPayloadSchema.safeParse({ ...event, text: text + 'x' })
          .success,
      ).toBe(false);
    }
    expect(
      AgentSendMessageInputSchema.safeParse({ ...send, text: text + 'x' })
        .success,
    ).toBe(false);
  });

  it('names a device model by offering and connection, a Crystal model by id', () => {
    expect(
      AgentSessionModelChoiceSchema.parse({
        kind: 'crystal',
        modelId: 'crystal:google-vertex:gemini-2.5-pro',
      }).kind,
    ).toBe('crystal');
    expect(
      AgentSessionModelChoiceSchema.parse({
        kind: 'device',
        offeringId: 'device:codex:x',
        device: { deviceId: 'd', connectionId: 'c' },
      }).kind,
    ).toBe('device');
    expect(
      AgentSessionModelChoiceSchema.safeParse({
        kind: 'device',
        offeringId: 'x',
      }).success,
    ).toBe(false);
  });

  it('describes models and sessions with explicit location and status', () => {
    expect(
      AgentSessionModelOptionSchema.safeParse({
        id: 'crystal:e2e:scripted',
        displayName: 'Skrypt E2E',
        executionLocation: 'crystal',
        availability: 'available',
        vision: false,
      }).success,
    ).toBe(true);
    expect(
      AgentSessionSummarySchema.safeParse({
        sessionId: 's1',
        documentId: 'd1',
        model: { id: 'crystal:e2e:scripted', executionLocation: 'crystal' },
        title: 'Make a hero',
        lastTurn: { turnId: 't1', status: 'running' },
        createdAt: '2026-10-01T10:00:00.000Z',
      }).success,
    ).toBe(true);
  });
});

describe('canvas activity and connection control', () => {
  it('accepts bounded activity receipts while keeping connection markers out of the journal', () => {
    const activity = {
      kind: 'canvas.activity',
      activityId: 'c1',
      phase: 'committed',
      operation: 'edit',
      pageId: 'p1',
      nodeIds: ['n1'],
      receipt: { generation: 7, serverSequence: 31, stateHash: asset },
      createdIds: ['n1'],
      removedIds: [],
    };
    expect(AgentCanvasActivitySchema.parse(activity)).toEqual(activity);
    expect(AgentSessionEventPayloadSchema.parse(activity)).toEqual(activity);
    expect(
      AgentSessionStreamItemSchema.parse({ kind: 'caught-up', seq: 0 }),
    ).toEqual({ kind: 'caught-up', seq: 0 });
    expect(
      AgentSessionEventPayloadSchema.safeParse({ kind: 'caught-up', seq: 0 })
        .success,
    ).toBe(false);
    expect(
      AgentSessionStreamItemSchema.safeParse({ kind: 'caught-up', seq: -1 })
        .success,
    ).toBe(false);
    expect(
      AgentCanvasActivitySchema.safeParse({
        ...activity,
        nodeIds: Array(4097).fill('n'),
      }).success,
    ).toBe(false);
    expect(
      AgentCanvasActivitySchema.safeParse({
        ...activity,
        receipt: { generation: 7, serverSequence: 31, stateHash: 'guessed' },
      }).success,
    ).toBe(false);
  });
});
