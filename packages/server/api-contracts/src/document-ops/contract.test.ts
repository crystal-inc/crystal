import { describe, expect, it } from 'vitest';
import { encodeBase64 } from '@repo/document-ops';
import {
  batchResultSchema,
  broadcastBatchSchema,
  clientBatchSchema,
} from './contract';

describe('document-ops wire schemas', () => {
  const batch = {
    opId: 'op-1',
    baseSeq: 3,
    ops: [
      {
        op: 'create',
        id: 'n1',
        kind: 'node',
        props: {
          'sys:type': 'rect',
          'sys:placement': { parentId: 'p1', index: 'a0' },
        },
      },
      { op: 'set', kind: 'node', id: 'n1', key: 'transform:x', value: 10 },
      { op: 'set', kind: 'node', id: 'n1', key: 'transform:y', absent: true },
      { op: 'tombstone', kind: 'node', id: 'n2' },
      {
        op: 'text',
        id: 't1',
        update: encodeBase64(new Uint8Array([1, 2, 3, 4])),
      },
    ],
  };

  it('admits every op form', () => {
    expect(clientBatchSchema.parse(batch)).toEqual(batch);
    expect(
      broadcastBatchSchema.parse({
        seq: 4,
        opId: 'op-1',
        actorId: 'u1',
        ops: batch.ops,
      }).seq,
    ).toBe(4);
  });

  it('refuses a set without a value or absent marker, unknown fields and kinds', () => {
    const bad = (op: unknown) =>
      clientBatchSchema.safeParse({ ...batch, ops: [op] }).success;
    expect(bad({ op: 'set', kind: 'node', id: 'n1', key: 'k' })).toBe(false);
    expect(
      bad({ op: 'set', kind: 'node', id: 'n1', key: 'k', absent: false }),
    ).toBe(false);
    expect(
      bad({ op: 'set', kind: 'node', id: 'n1', key: 'k', value: 1, extra: 1 }),
    ).toBe(false);
    expect(bad({ op: 'create', id: 'n1', kind: 'widget', props: {} })).toBe(
      false,
    );
    expect(bad({ op: 'tombstone', id: 'n1' })).toBe(false);
    expect(
      bad({
        op: 'set',
        kind: 'node',
        id: 'n1',
        key: 'k',
        value: Number.POSITIVE_INFINITY,
      }),
    ).toBe(false);
    expect(bad({ op: 'text', id: 't', update: 'not base64' })).toBe(false);
    expect(clientBatchSchema.safeParse({ ...batch, ops: [] }).success).toBe(
      false,
    );
  });

  it('carries typed rejections', () => {
    const rejected = {
      status: 'rejected',
      opId: 'op-1',
      rejection: {
        code: 'cycle',
        opIndex: 2,
        entityId: 'n1',
        key: 'sys:placement',
        message: 'cycle',
      },
    };
    expect(batchResultSchema.parse(rejected)).toEqual(rejected);
    expect(
      batchResultSchema.safeParse({
        ...rejected,
        rejection: { ...rejected.rejection, code: 'nope' },
      }).success,
    ).toBe(false);
  });
});
