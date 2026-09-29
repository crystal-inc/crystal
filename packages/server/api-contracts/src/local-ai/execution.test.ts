import { describe, expect, it } from 'vitest';
import {
  LocalAiDeviceFrameSchema,
  LocalAiCommandSchema,
  LocalAiEnvelopeSchema,
  LocalAiEventSchema,
  LOCAL_AI_LIMITS,
} from './execution';

const command = {
  kind: 'session.open',
  workspaceId: 'workspace-1',
  continuity: { kind: 'new' },
  interaction: 'live-run',
};
describe('local AI execution boundary', () => {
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
        kind: 'publication',
        publication: {
          fence: { assignmentId: 'a', connectionId: 'c', generation: 1 },
          sequence: 1,
          event: {
            kind: 'json-result',
            document: { text: '😀'.repeat(LOCAL_AI_LIMITS.envelopeBytes / 4) },
          },
        },
      },
    };
    expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(false);
  });
  it('preserves neutral conversation event shapes', () => {
    const event = {
      kind: 'semantic-event',
      event: { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root-1' },
    };
    expect(LocalAiEventSchema.parse(event)).toEqual(event);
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
  it('bounds emitted text by bytes rather than JavaScript string length', () => {
    expect(
      LocalAiEventSchema.safeParse({
        kind: 'text-chunk',
        text: '😀'.repeat(16_384),
      }).success,
    ).toBe(true);
    expect(
      LocalAiEventSchema.safeParse({
        kind: 'text-chunk',
        text: '😀'.repeat(16_385),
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
  });
});

it('announces the proven connection before device-scoped conversation requests', () => {
  expect(
    LocalAiDeviceFrameSchema.parse({
      kind: 'connected',
      connectionId: 'c',
      generation: 1,
    }),
  ).toEqual({ kind: 'connected', connectionId: 'c', generation: 1 });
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

it('requires exactly one bounded canvas response result or refusal', () => {
  const frame = { version: 1, requestId: 'canvas', sequence: 0 } as const;
  expect(
    LocalAiEnvelopeSchema.safeParse({
      ...frame,
      payload: { kind: 'canvas-response', result: { kind: 'accepted' } },
    }).success,
  ).toBe(true);
  expect(
    LocalAiEnvelopeSchema.safeParse({
      ...frame,
      payload: { kind: 'canvas-response', error: 'UNAVAILABLE' },
    }).success,
  ).toBe(true);
  expect(
    LocalAiEnvelopeSchema.safeParse({
      ...frame,
      payload: { kind: 'canvas-response' },
    }).success,
  ).toBe(false);
  expect(
    LocalAiEnvelopeSchema.safeParse({
      ...frame,
      payload: { kind: 'canvas-response', result: {}, error: 'UNAVAILABLE' },
    }).success,
  ).toBe(false);
});
