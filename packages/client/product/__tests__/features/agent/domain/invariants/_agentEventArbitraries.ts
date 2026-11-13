import { fc } from '@fast-check/vitest';
import type {
  AgentTimelineEvent as AgentSessionEvent,
  AgentTimelineEventPayload as AgentSessionEventPayload,
} from '@/features/agent/domain/agentTimeline';

const toolCallId = fc.constantFrom('c0', 'c1', 'c2');
const asset = `sha256:${'f'.repeat(64)}`;

export const payloadArbitrary: fc.Arbitrary<AgentSessionEventPayload> =
  fc.oneof(
    fc.constant({ kind: 'stream.ready' as const }),
    fc.record({
      kind: fc.constant('context.compaction' as const),
      status: fc.constantFrom('running' as const, 'completed' as const),
    }),
    fc.record({
      kind: fc.constant('message.received' as const),
      messageId: fc.constantFrom('m0', 'm1', 'm2'),
      text: fc.constantFrom('Make it green', 'And bold'),
      attachmentIds: fc.subarray(['reference-a', 'reference-b']),
    }),
    fc.record({
      kind: fc.constant('message.retracted' as const),
      step: fc.integer({ min: 0, max: 2 }),
    }),
    fc.record({
      kind: fc.constant('tool.canvas-targets' as const),
      toolCallId,
      targets: fc.array(
        fc.record({
          operation: fc.constantFrom(
            'read' as const,
            'create' as const,
            'edit' as const,
            'remove' as const,
          ),
          pageId: fc.constant('page'),
          nodeIds: fc.subarray(['a', 'b', 'c'], { minLength: 1 }),
        }),
        { minLength: 1, maxLength: 3 },
      ),
    }),
    fc.record({
      kind: fc.constant('tool.canvas-committed' as const),
      toolCallId,
      serverSequence: fc.nat(20),
      createdIds: fc.subarray(['a', 'b', 'c']),
    }),
    fc.record({
      kind: fc.constant('turn.started' as const),
      ordinal: fc.constant(1),
    }),
    fc.record({
      kind: fc.constant('message.delta' as const),
      step: fc.integer({ min: 0, max: 2 }),
      attempt: fc.integer({ min: 1, max: 3 }),
      delta: fc.constantFrom('a', 'b', 'c '),
    }),
    fc.record({
      kind: fc.constant('message.completed' as const),
      step: fc.integer({ min: 0, max: 2 }),
      text: fc.constantFrom('done', 'ok'),
    }),
    fc.record({
      kind: fc.constant('tool.started' as const),
      step: fc.integer({ min: 0, max: 2 }),
      toolCallId,
      name: fc.constantFrom('read', 'edit'),
      subject: fc.constant(null),
      count: fc.nat(3),
    }),
    fc.record({
      kind: fc.constant('tool.completed' as const),
      toolCallId,
      name: fc.constant('edit'),
      subject: fc.constantFrom(null, 'Hero'),
      count: fc.nat(3),
      changedIds: fc.constant(['a']).map((ids) => [...ids]),
      lint: fc.constant(null),
    }),
    fc.record({
      kind: fc.constant('tool.failed' as const),
      toolCallId,
      name: fc.constant('edit'),
      code: fc.constant('document-moved'),
    }),
    fc.record({
      kind: fc.constant('artifact.available' as const),
      toolCallId,
      artifact: fc.constant({
        kind: 'image' as const,
        id: asset,
        assetRef: asset,
        references: [],
      }),
    }),
    fc.record({
      kind: fc.constant('notice' as const),
      code: fc.constant('lint-unavailable' as const),
      severity: fc.constant('warning' as const),
    }),
  );

export const logArbitrary: fc.Arbitrary<AgentSessionEvent[]> = fc
  .array(payloadArbitrary, { minLength: 1, maxLength: 40 })
  .map((payloads) => {
    let seq = 0;
    return payloads.map((payload) => ({
      seq: payload.kind === 'stream.ready' ? seq : ++seq,
      turnId: payload.kind === 'stream.ready' ? null : 't1',
      sessionPath: [],
      payload,
      createdAt: '2026-10-01T10:00:00.000Z',
    }));
  });
