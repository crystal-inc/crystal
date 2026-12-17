import { beforeEach, expect, it, vi } from 'vitest';
import {
  CompactDocumentState,
  decodeSnapshot,
  encodeSnapshot,
  replayBatch,
  type ClientBatch,
} from '@repo/document-ops';
import { CompactDocument } from '@repo/engine/compact';
import { decodeCompactWorkspaceCapture } from '../../src/compact/compactWorkspaceSnapshot';
import { prepareCompactWorkspaceUpgrade } from '../../src/migrations/prepareCompactWorkspaceUpgrade';
const changes = vi.hoisted(() => ({
  failAt: 0,
  resource: false,
  pending: false,
  identity: false,
  head: false,
  calls: [] as number[],
}));
vi.mock('../../src/migrations/registry', async (original) => {
  const registry =
    await original<typeof import('../../src/migrations/registry')>();
  const { decodeCompactWorkspaceCapture, encodeCompactWorkspaceCapture } =
    await import('../../src/compact/compactWorkspaceSnapshot');
  const { decodeSnapshot, encodeSnapshot } = await import('@repo/document-ops');
  return {
    ...registry,
    WORKSPACE_COMPACT_MIGRATIONS: {
      ...registry.WORKSPACE_COMPACT_MIGRATIONS,
      minimumVersion: 3,
      steps: [
        ...[3, 4].map((fromVersion) => ({
          id: `compact-${fromVersion + 1}`,
          fromVersion,
          toVersion: fromVersion + 1,
          migrate(bytes: Uint8Array) {
            changes.calls.push(fromVersion);
            if (changes.failAt === fromVersion)
              throw new Error('injected compact failure');
            const capture = decodeCompactWorkspaceCapture(bytes);
            const state = decodeSnapshot(capture.committed);
            state.mergeSet(
              state.record('meta', 'meta'),
              'storeVersion',
              fromVersion + 1,
              { seq: state.headSeq + 1, op: 0 },
            );
            if (changes.identity)
              state.mergeSet(
                state.record('meta', 'meta'),
                'workspaceId',
                'foreign',
                { seq: state.headSeq + 1, op: 1 },
              );
            if (changes.head) state.headSeq++;
            return encodeCompactWorkspaceCapture({
              committed: encodeSnapshot(state),
              pending: changes.pending ? [] : capture.pending,
              resources: changes.resource
                ? new Uint8Array([99])
                : capture.resources,
            });
          },
        })),
        ...registry.WORKSPACE_COMPACT_MIGRATIONS.steps,
      ],
    },
  };
});
beforeEach(() =>
  Object.assign(changes, {
    failAt: 0,
    resource: false,
    pending: false,
    identity: false,
    head: false,
    calls: [],
  }),
);
function source(version = 3) {
  const state = new CompactDocumentState();
  replayBatch(
    state,
    {
      opId: 'seed',
      baseSeq: 0,
      ops: [
        {
          op: 'create',
          kind: 'meta',
          id: 'meta',
          props: { storeVersion: version, workspaceId: 'workspace-one' },
        },
        {
          op: 'create',
          kind: 'page',
          id: 'page-one',
          props: { 'sys:name': 'snapshot' },
        },
      ],
    },
    1,
  );
  const log = [
    {
      seq: 2,
      batch: {
        opId: 'committed-edit',
        baseSeq: 1,
        ops: [
          {
            op: 'set' as const,
            kind: 'page' as const,
            id: 'page-one',
            key: 'sys:name',
            value: 'committed log',
          },
        ],
      },
    },
  ];
  const pending: ClientBatch[] = [
    {
      opId: 'pending-one',
      baseSeq: 2,
      ops: [
        {
          op: 'set',
          kind: 'page',
          id: 'page-one',
          key: 'sys:name',
          value: 'pending edit',
        },
      ],
    },
  ];
  return {
    snapshot: encodeSnapshot(state),
    revision: 'source-revision',
    log,
    pending,
  };
}
it('prepares every skipped compact migration over the full committed log and retains pending identities', () => {
  const input = source();
  const original = input.snapshot.slice();
  const prepared = prepareCompactWorkspaceUpgrade(
    input,
    'workspace-one',
    () => new Uint8Array([0, 0]),
  );
  expect(prepared).not.toBeNull();
  expect(changes.calls).toEqual([3, 4]);
  expect(prepared!.appliedMigrationIds).toEqual([
    'compact-4',
    'compact-5',
    'compact-006-programs',
    'compact-007-prototype',
  ]);
  const output = decodeSnapshot(prepared!.snapshot);
  expect(output.get('meta', 'meta', 'storeVersion')).toBe(7);
  expect(output.get('page', 'page-one', 'sys:name')).toBe('committed log');
  expect(output.headSeq).toBe(2);
  expect(prepared!.pending).toEqual(input.pending);
  const document = CompactDocument.fromSnapshot(prepared!.snapshot);
  document.restorePending(prepared!.pending);
  expect(document.get('page', 'page-one', 'sys:name')).toBe('pending edit');
  document.destroy();
  const recovery = decodeCompactWorkspaceCapture(prepared!.sourceCapture);
  expect(
    decodeSnapshot(recovery.committed).get('meta', 'meta', 'storeVersion'),
  ).toBe(3);
  expect(recovery.pending).toEqual(input.pending);
  expect(recovery.resources).toEqual(new Uint8Array([0, 0]));
  expect(input.snapshot).toEqual(original);
});
it('prepares a schema-5 source with the programs and prototype steps', () => {
  const input = source(5);
  const prepared = prepareCompactWorkspaceUpgrade(
    input,
    'workspace-one',
    () => new Uint8Array([0, 0]),
  )!;
  expect(changes.calls).toEqual([]);
  expect(prepared).toMatchObject({ fromVersion: 5, toVersion: 7, headSeq: 2 });
  expect(prepared.appliedMigrationIds).toEqual([
    'compact-006-programs',
    'compact-007-prototype',
  ]);
  const output = decodeSnapshot(prepared.snapshot);
  expect(output.get('meta', 'meta', 'storeVersion')).toBe(7);
  expect(output.get('page', 'page-one', 'sys:name')).toBe('committed log');
  expect(prepared.pending).toEqual(input.pending);
});
it('admits a current compact source without capturing resources or encoding migration bytes', () => {
  const resources = vi.fn(() => {
    throw new Error('must stay lazy');
  });
  expect(
    prepareCompactWorkspaceUpgrade(source(7), 'workspace-one', resources),
  ).toBeNull();
  expect(resources).not.toHaveBeenCalled();
  expect(changes.calls).toEqual([]);
});
it('leaves the source unchanged when a later migration throws', () => {
  const input = source();
  const snapshot = input.snapshot.slice();
  changes.failAt = 4;
  expect(() =>
    prepareCompactWorkspaceUpgrade(
      input,
      'workspace-one',
      () => new Uint8Array([0, 0]),
    ),
  ).toThrow('compact-5');
  expect(input.snapshot).toEqual(snapshot);
  expect(input.pending[0]!.opId).toBe('pending-one');
});
it.each(['resource', 'pending', 'identity', 'head'] as const)(
  'refuses an unsafe %s change before publication',
  (field) => {
    changes[field] = true;
    expect(() =>
      prepareCompactWorkspaceUpgrade(
        source(),
        'workspace-one',
        () => new Uint8Array([0, 0]),
      ),
    ).toThrow();
  },
);
it('refuses future schemas, foreign workspaces and missing committed log rows', () => {
  expect(() =>
    prepareCompactWorkspaceUpgrade(
      source(99),
      'workspace-one',
      () => new Uint8Array(),
    ),
  ).toThrow();
  expect(() =>
    prepareCompactWorkspaceUpgrade(source(), 'foreign', () => new Uint8Array()),
  ).toThrow();
  const input = source();
  expect(() =>
    prepareCompactWorkspaceUpgrade(
      { ...input, log: [{ ...input.log[0]!, seq: 3 }] },
      'workspace-one',
      () => new Uint8Array(),
    ),
  ).toThrow();
});

it('borrows an already replayed current candidate without another decode, replay or destroy', () => {
  const input = source(7);
  const candidate = CompactDocument.fromSnapshot(input.snapshot);
  candidate.replayCommitted(input.log);
  const replay = vi.spyOn(candidate, 'replayCommitted');
  const destroy = vi.spyOn(candidate, 'destroy');
  const decode = vi.spyOn(CompactDocument, 'fromSnapshot');
  const resources = vi.fn(() => {
    throw new Error('must stay lazy');
  });
  try {
    expect(
      prepareCompactWorkspaceUpgrade(
        input,
        'workspace-one',
        resources,
        candidate,
      ),
    ).toBeNull();
    expect(candidate.get('page', 'page-one', 'sys:name')).toBe('pending edit');
    expect(replay).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
    expect(destroy).not.toHaveBeenCalled();
    expect(resources).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    candidate.destroy();
  }
});
