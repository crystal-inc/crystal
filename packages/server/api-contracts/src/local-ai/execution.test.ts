import { describe, expect, it } from 'vitest';
import {
  LocalAiAssignmentSchema,
  LocalAiDeviceFrameSchema,
  LocalAiPublicationSchema,
  LocalAiCommandSchema,
  LocalAiEnvelopeSchema,
  LocalAiEventSchema,
  LOCAL_AI_LIMITS,
} from './execution';

it('carries bounded model turns only', () => {
  const fence = { assignmentId: 'a1', connectionId: 'c1', generation: 1 };
  const base = {
    fence,
    principalId: 'u1',
    deviceId: 'd1',
    offeringId: 'device:codex-cli:gpt-5.6-sol',
  };
  const open = {
    kind: 'session.open',
    workspaceId: 'agent',
    continuity: { kind: 'ephemeral' },
    interaction: 'bounded-turn',
  };
  expect(
    LocalAiAssignmentSchema.safeParse({ ...base, command: open }).success,
  ).toBe(true);
  for (const command of [
    { ...open, continuity: { kind: 'resume', reference: 'r1' } },
    {
      kind: 'session.delete',
      workspaceId: 'agent',
      continuationReference: 'r1',
    },
    {
      kind: 'inference.run',
      prompt: 'p',
      instruction: 'i',
      outputSchema: null,
      outputKind: 'json',
    },
  ])
    expect(
      LocalAiAssignmentSchema.safeParse({ ...base, command }).success,
    ).toBe(false);
  expect(
    LocalAiDeviceFrameSchema.safeParse({ kind: 'media-chunk', chunk: {} })
      .success,
  ).toBe(false);
  expect(
    LocalAiPublicationSchema.safeParse({
      fence,
      sequence: 1,
      event: { kind: 'json-result', document: {} },
    }).success,
  ).toBe(false);
});

const command = {
  kind: 'session.open',
  workspaceId: 'workspace-1',
  continuity: { kind: 'ephemeral' },
  interaction: 'bounded-turn',
};
describe('local AI execution boundary', () => {
  it.each([
    [
      'a million typed ASCII characters and workspace context',
      () => 'x'.repeat(1_000_000) + '\n\nWorkspace: page 1',
    ],
    ['a million typed emoji', () => '😀'.repeat(1_000_000)],
  ] as const)(
    'carries %s verbatim in native turns and steering',
    (_label, buildText) => {
      const text = buildText();
      const userContent = [{ kind: 'text', text }];
      const initial = {
        kind: 'agent-turn',
        workspaceId: 'workspace',
        sessionId: 'session',
        inputId: 'input',
        model: 'model',
        appendInstructions: '',
        toolSession: { url: 'https://api.example.com/tools', bearer: 'token' },
        userContent,
      };
      const steer = {
        kind: 'agent-turn.steer',
        inputId: 'input',
        messageId: 'message',
        userContent,
      };
      for (const command of [initial, steer]) {
        const assignment = {
          fence: { assignmentId: 'a', connectionId: 'c', generation: 1 },
          principalId: 'u',
          deviceId: 'd',
          offeringId: 'offering',
          command,
        };
        const frame = { kind: 'assignment', assignment };
        const decoded = LocalAiDeviceFrameSchema.safeParse(
          JSON.parse(JSON.stringify(frame)),
        );
        expect(decoded.success).toBe(true);
        if (!decoded.success || decoded.data.kind !== 'assignment')
          throw new Error('The native assignment could not round-trip');
        expect(decoded.data.assignment.command).toEqual(command);
        expect(
          LocalAiEnvelopeSchema.safeParse({
            version: 1,
            requestId: 'a',
            sequence: 0,
            payload: { kind: 'execute', assignment: decoded.data.assignment },
          }).success,
        ).toBe(true);
      }
    },
  );
  it('accepts both complete and provider-scoped discovery requests', () => {
    const frame = { version: 1, requestId: 'discover', sequence: 0 };
    expect(
      LocalAiEnvelopeSchema.safeParse({
        ...frame,
        payload: { kind: 'discover' },
      }).success,
    ).toBe(true);
    expect(
      LocalAiEnvelopeSchema.safeParse({
        ...frame,
        payload: { kind: 'discover', provider: 'claude' },
      }).success,
    ).toBe(true);
    expect(
      LocalAiEnvelopeSchema.safeParse({
        ...frame,
        payload: { kind: 'discover', provider: 'unknown' },
      }).success,
    ).toBe(false);
  });
  it('carries native tool declarations and structured calls without granting device canvas access', () => {
    const tools = [
      {
        name: 'edit',
        description: 'Edit canvas',
        parameters: {
          type: 'object',
          properties: { operations: { type: 'array' } },
        },
      },
    ];
    expect(LocalAiCommandSchema.parse({ ...command, tools })).toEqual({
      ...command,
      tools,
    });
    expect(
      LocalAiEventSchema.parse({
        kind: 'bounded-event',
        event: {
          kind: 'tool.requested',
          callId: 'call-1',
          name: 'edit',
          arguments: { operations: [] },
        },
      }),
    ).toEqual({
      kind: 'bounded-event',
      event: {
        kind: 'tool.requested',
        callId: 'call-1',
        name: 'edit',
        arguments: { operations: [] },
      },
    });
    expect(
      LocalAiEventSchema.safeParse({
        kind: 'bounded-event',
        event: {
          kind: 'tool.requested',
          callId: 'call-1',
          name: 'edit',
          arguments: {},
          executable: '/bin/sh',
        },
      }).success,
    ).toBe(false);
  });
  it('rejects arbitrary executable and credential fields', () => {
    expect(LocalAiCommandSchema.safeParse(command).success).toBe(true);
    for (const extra of [
      { executable: '/bin/sh' },
      { argv: ['-c', 'env'] },
      { accessToken: 'secret' },
      { workingDirectory: '/tmp' },
    ]) {
      expect(
        LocalAiCommandSchema.safeParse({ ...command, ...extra }).success,
      ).toBe(false);
    }
  });
  it('rejects unknown command and wrong protocol version', () => {
    expect(
      LocalAiCommandSchema.safeParse({ kind: 'shell', argv: ['env'] }).success,
    ).toBe(false);
    expect(
      LocalAiEnvelopeSchema.safeParse({
        version: 2,
        requestId: 'req',
        sequence: 0,
        payload: { kind: 'discover' },
      }).success,
    ).toBe(false);
  });
  it('rejects oversized UTF-8 envelope', () => {
    const frame = {
      version: 1,
      requestId: 'req',
      sequence: 0,
      payload: {
        kind: 'discovered',
        discovery: {
          models: [
            {
              id: 'device:codex-cli:gpt-5.6-sol',
              executionLocation: 'device',
              availability: 'available',
              displayName: '😀'.repeat(LOCAL_AI_LIMITS.envelopeBytes / 4),
            },
          ],
          diagnostics: [],
        },
      },
    };
    expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(false);
  });
  it('rejects conversation events and commands while retaining bounded turns', () => {
    expect(
      LocalAiEventSchema.safeParse({
        kind: 'semantic-event',
        event: { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root-1' },
      }).success,
    ).toBe(false);
    expect(
      LocalAiCommandSchema.safeParse({ ...command, interaction: 'live-run' })
        .success,
    ).toBe(false);
    expect(
      LocalAiCommandSchema.safeParse({ kind: 'session.open-run' }).success,
    ).toBe(false);
    expect(LocalAiCommandSchema.safeParse({ kind: 'node.stop' }).success).toBe(
      false,
    );
    expect(
      LocalAiCommandSchema.safeParse({ kind: 'node.send-message' }).success,
    ).toBe(false);
    expect(
      LocalAiEventSchema.safeParse({
        kind: 'bounded-event',
        event: {
          kind: 'message.delta',
          delta: 'hello',
          correlation: { threadId: 'secret' },
        },
      }).success,
    ).toBe(false);
  });
  it('bounds emitted turn deltas by bytes rather than JavaScript string length', () => {
    expect(
      LocalAiEventSchema.safeParse({
        kind: 'bounded-event',
        event: { kind: 'message.delta', delta: '😀'.repeat(16_384) },
      }).success,
    ).toBe(true);
    expect(
      LocalAiEventSchema.safeParse({
        kind: 'bounded-event',
        event: { kind: 'message.delta', delta: '😀'.repeat(16_385) },
      }).success,
    ).toBe(false);
  });
  it('keeps supported turn settings while excluding AbortSignal', () => {
    const turn = {
      requestId: 'r',
      messages: [{ role: 'tool', content: '', toolCallId: 't', name: 'test' }],
      params: { maxTokens: 42, temperature: 1.5, topP: 0.8, stop: ['END'] },
      tools: [
        { name: 'test', description: 'test', parameters: { type: 'object' } },
      ],
      executionProfile: { timeoutMs: 1000, reasoningEffort: 'max' },
      output: { kind: 'object', schema: { type: 'object' } },
    };
    expect(
      LocalAiCommandSchema.parse({
        kind: 'session.run-turn',
        sessionHandle: 's',
        turn,
      }),
    ).toEqual({ kind: 'session.run-turn', sessionHandle: 's', turn });
    expect(
      LocalAiCommandSchema.safeParse({
        kind: 'session.run-turn',
        sessionHandle: 's',
        turn: { ...turn, signal: {} },
      }).success,
    ).toBe(false);
    expect(
      LocalAiCommandSchema.safeParse({
        kind: 'session.run-turn',
        sessionHandle: 's',
        turn: {
          ...turn,
          messages: [
            {
              role: 'user',
              content: 'Look at this',
              images: [{ mediaType: 'image/png', base64: 'AA==' }],
            },
          ],
        },
      }).success,
    ).toBe(true);
  });
  it('fits a full-size uploaded image in a device assignment envelope', () => {
    const image = 'A'.repeat(Math.ceil((10 * 1024 * 1024) / 3) * 4);
    const frame = {
      version: 1,
      requestId: 'req',
      sequence: 1,
      payload: {
        kind: 'execute',
        assignment: {
          fence: { assignmentId: 'a1', connectionId: 'c1', generation: 1 },
          principalId: 'u1',
          deviceId: 'd1',
          offeringId: 'codex',
          command: {
            kind: 'session.run-turn',
            sessionHandle: 's',
            turn: {
              requestId: 'r',
              messages: [
                {
                  role: 'user',
                  content: 'Look',
                  images: [{ mediaType: 'image/png', base64: image }],
                },
              ],
              params: { maxTokens: 42 },
              executionProfile: { timeoutMs: 1000 },
              output: { kind: 'text' },
            },
          },
        },
      },
    };
    expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(true);
  });
});

it('preserves the absence of a durable continuation before the first provider turn', () => {
  expect(
    LocalAiEventSchema.safeParse({
      kind: 'opened',
      sessionHandle: 's',
      continuationReference: null,
    }).success,
  ).toBe(true);
});

it('rejects canvas relay frames', () => {
  const frame = { version: 1, requestId: 'canvas', sequence: 0 } as const;
  expect(
    LocalAiEnvelopeSchema.safeParse({
      ...frame,
      payload: { kind: 'canvas-request', request: {} },
    }).success,
  ).toBe(false);
  expect(
    LocalAiEnvelopeSchema.safeParse({
      ...frame,
      payload: { kind: 'canvas-response' },
    }).success,
  ).toBe(false);
});

it('carries neutral message ids without provider session or turn correlation', () => {
  for (const event of [
    { kind: 'message.delta', delta: 'Hello', messageId: 'message:0' },
    { kind: 'object.delta', delta: '{', messageId: 'message:0' },
    {
      kind: 'message.completed',
      content: { kind: 'text', text: 'Hello' },
      messageId: 'message:0',
    },
  ]) {
    expect(LocalAiEventSchema.parse({ kind: 'bounded-event', event })).toEqual({
      kind: 'bounded-event',
      event,
    });
    expect(
      LocalAiEventSchema.safeParse({
        kind: 'bounded-event',
        event: {
          ...event,
          correlation: { session: 'private', turn: 'private' },
        },
      }).success,
    ).toBe(false);
  }
});

it.each(['session.run-turn', 'session.steer'] as const)(
  'accepts native WebP but rejects GIF in %s',
  (kind) => {
    for (const [mediaType, accepted] of [
      ['image/webp', true],
      ['image/gif', false],
    ] as const) {
      const messages = [
        {
          role: 'user',
          content: 'Look',
          images: [{ mediaType, base64: 'AA==' }],
        },
      ];
      const command =
        kind === 'session.run-turn'
          ? {
              kind,
              sessionHandle: 'h',
              turn: {
                requestId: 'r',
                messages,
                params: { maxTokens: 42 },
                executionProfile: { timeoutMs: 1000 },
                output: { kind: 'text' },
              },
            }
          : { kind, sessionHandle: 'h', requestId: 'r', messages };
      expect(LocalAiCommandSchema.safeParse(command).success).toBe(accepted);
    }
  },
);

it('accepts native agent turns without a task deadline and keeps legacy deadline input compatible', () => {
  const turn = {
    kind: 'agent-turn',
    workspaceId: 'doc',
    sessionId: 'session',
    inputId: 'input',
    userContent: [{ kind: 'text', text: 'Draw' }],
    appendInstructions: 'Use Crystal tools',
    model: 'gpt',
    toolSession: { url: 'https://api.example.com/mcp', bearer: 'synthetic' },
  };
  expect(LocalAiCommandSchema.parse(turn)).toEqual(turn);
  const legacy = { ...turn, deadlineAtMs: 1 };
  expect(LocalAiCommandSchema.parse(legacy)).toEqual(legacy);
});

it('accepts complete native instructions up to 32k without truncation and rejects larger payloads', () => {
  const turn = {
    kind: 'agent-turn',
    workspaceId: 'doc',
    sessionId: 'session',
    inputId: 'input',
    userContent: [{ kind: 'text', text: 'Draw' }],
    appendInstructions: 'x'.repeat(32_000),
    model: 'gpt',
    toolSession: { url: 'https://api.example.com/mcp', bearer: 'synthetic' },
  };
  expect(LOCAL_AI_LIMITS.nativeInstructionsCharacters).toBe(32_000);
  expect(LocalAiCommandSchema.parse(turn)).toEqual(turn);
  expect(
    LocalAiCommandSchema.safeParse({
      ...turn,
      appendInstructions: turn.appendInstructions + 'x',
    }).success,
  ).toBe(false);
});

it('carries an optional bounded inventory of offered native turn tools and accepts legacy commands', () => {
  const turn = {
    kind: 'agent-turn',
    workspaceId: 'doc',
    sessionId: 'session',
    inputId: 'input',
    userContent: [],
    appendInstructions: '',
    model: 'gpt',
    toolSession: { url: 'https://api.example.com/mcp', bearer: 'synthetic' },
  };
  expect(LocalAiCommandSchema.parse(turn)).toEqual(turn);
  const offered = {
    ...turn,
    toolSession: { ...turn.toolSession, toolNames: ['read', 'look'] },
  };
  expect(LocalAiCommandSchema.parse(offered)).toEqual(offered);
  expect(
    LocalAiCommandSchema.safeParse({
      ...turn,
      toolSession: {
        ...turn.toolSession,
        toolNames: Array.from({ length: 129 }, (_, i) => `tool-${i}`),
      },
    }).success,
  ).toBe(false);
  expect(
    LocalAiCommandSchema.safeParse({
      ...turn,
      toolSession: { ...turn.toolSession, toolNames: [''] },
    }).success,
  ).toBe(false);
});
