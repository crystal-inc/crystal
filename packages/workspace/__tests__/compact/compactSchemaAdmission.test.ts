import { writeHistoricalCompactSource } from '../persistence/_compactStoredSource';
import { afterEach, expect, it, vi } from 'vitest';
import { CompactDocument } from '@repo/engine/compact';
import {
  decodeSnapshot,
  encodeSnapshot,
  type ClientBatch,
} from '@repo/document-ops';
import { WorkspaceDoc } from '../../src';
import { WorkspaceTesting } from '../../src/testing';
import {
  CompactPersistence,
  compactWorkspaceDbName,
} from '../../src/persistence/CompactPersistence';
import { workspaceDbName } from '../../src/persistence/types';

afterEach(() => vi.restoreAllMocks());

it('rejects a future compact schema before transport and retains its persisted pending writes', async () => {
  const workspaceId = `future-admission-${crypto.randomUUID()}`;
  const seed = await WorkspaceTesting.openCompact({ workspaceId });
  const state = decodeSnapshot(encodeSnapshot(seed.compactDocument!.committed));
  state.mergeSet(state.record('meta', 'meta'), 'storeVersion', 6, {
    seq: state.headSeq + 1,
    op: 0,
  });
  const snapshot = encodeSnapshot(state);
  await seed.destroy();
  const pending: readonly ClientBatch[] = [
    {
      opId: 'retained-future-write',
      baseSeq: state.headSeq,
      ops: [
        {
          op: 'set',
          kind: 'meta',
          id: 'meta',
          key: 'sys:name',
          value: 'pending',
        },
      ],
    },
  ];
  const database = compactWorkspaceDbName(workspaceDbName(workspaceId));
  const source = await CompactPersistence.open(database);
  await writeHistoricalCompactSource(database, {
    committed: { snapshot, headSeq: state.headSeq, revision: 'future-version' },
    pending,
  });
  await source.persistence.destroy();

  const destroy = vi.spyOn(CompactDocument.prototype, 'destroy');
  let links = 0;
  let sends = 0;
  await expect(
    WorkspaceDoc.open({
      workspaceId,
      backend: 'compact',
      compact: {
        transport: {
          link() {
            links++;
            return {
              attach() {},
              close() {},
              send() {
                sends++;
              },
            };
          },
        },
      },
    }),
  ).rejects.toThrow('Unsupported workspace schema version');
  expect(links).toBe(0);
  expect(sends).toBe(0);
  expect(destroy).toHaveBeenCalledTimes(1);
  const retained = await CompactPersistence.open(database);
  try {
    expect(retained.stored.snapshot).toEqual(snapshot);
    expect(retained.stored.pending).toEqual(pending);
  } finally {
    await retained.persistence.destroy();
  }
});
