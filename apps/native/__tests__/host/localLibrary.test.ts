import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { readLibraryRecords } from '../../src/host/local-library/readLibraryRecords';
import { createNativeLocalLibrary } from '../../src/host/local-library/nativeLocalLibrary';
import {
  decodeLibraryFrame,
  encodeLibraryFrame,
  LIBRARY_FRAME_MAX_BODY,
} from '../../src/host/local-library/localLibraryCodec';
import { WorkspaceWriteError } from '@repo/workspace/persistence';
setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
const auth = (accountId: string, epoch = accountId) => ({
  accountId,
  epoch,
  authorization: { authorization: 'Bearer test-access-token-opaque' },
});
const opened = (accountId: string) => ({
  handleId: `native-${accountId}`,
  libraryId: `library-${accountId}`,
  accountId,
});
function fixture(onWrite?: () => void) {
  const invoke = vi.fn(
    async (command: string, input?: unknown): Promise<unknown> => {
      if (command === 'local_library_verify_account') return undefined;
      if (command === 'local_library_open') {
        if (
          !input ||
          typeof input !== 'object' ||
          !('accountId' in input) ||
          typeof input.accountId !== 'string'
        )
          throw new Error('Invalid test request');
        return opened(input.accountId);
      }
      if (command === 'local_library_io') {
        const { header } = decodeLibraryFrame(input);
        if (header.operation === 'document_admission')
          return encodeLibraryFrame({ kind: 'ok', documentBytes: '153463953' })
            .buffer;
        if (header.operation === 'journal_size')
          return encodeLibraryFrame({
            kind: 'ok',
            checkpointBytes: '0',
            updateCount: '129',
            updateBytes: '129',
            largestUpdateBytes: '1',
          }).buffer;
        if (header.operation === 'append')
          return encodeLibraryFrame({
            kind: 'receipt',
            receipt: {
              libraryId: 'library-account-a',
              workspaceId: header.streamId,
              operationId: header.operationId,
              sequence: '1',
            },
          }).buffer;
        return encodeLibraryFrame({ kind: 'ok' }).buffer;
      }
      return undefined;
    },
  );
  return { invoke, host: createNativeLocalLibrary({ invoke, onWrite }) };
}
describe('opening a journal with a long suffix', () => {
  it('honours cancellation during a reply that finishes the journal', async () => {
    const controller = new AbortController();
    const calls: string[] = [];
    const answer = readLibraryRecords(
      async (operation) => {
        calls.push(operation);
        if (operation !== 'load_end') controller.abort();
        return operation === 'load_group'
          ? {
              header: { kind: 'group', lengths: [1, 1] },
              body: new Uint8Array([5, 6]),
            }
          : {
              header: { kind: 'part', totalLength: '1' },
              body: new Uint8Array([5]),
            };
      },
      'load',
      2,
      controller.signal,
    );
    await expect(answer).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(2);
    expect(calls.at(-1)).toBe('load_end');
  });

  it('reads 257 edits in one request after the checkpoint', async () => {
    const { invoke, host } = fixture();
    const answer = invoke.getMockImplementation()!;
    const edits = Array.from(
      { length: 257 },
      (_, i) => new Uint8Array([i & 255, i >>> 8]),
    );
    const reads: string[] = [];
    invoke.mockImplementation(async (command, input) => {
      if (command !== 'local_library_io') return answer(command, input);
      const { header } = decodeLibraryFrame(input);
      if (header.operation === 'load_start')
        return encodeLibraryFrame({
          kind: 'load',
          loadId: 'one',
          sequence: '258',
          hasCheckpoint: true,
          updateCount: '257',
        });
      if (
        header.operation === 'load_group' ||
        header.operation === 'load_part'
      ) {
        reads.push(header.operation);
        const index = Number(header.recordIndex);
        if (!index)
          return encodeLibraryFrame(
            { kind: 'part', totalLength: '1' },
            new Uint8Array([7]),
          );
        if (header.operation === 'load_group') {
          expect(index).toBe(1);
          return encodeLibraryFrame(
            { kind: 'group', lengths: edits.map((e) => e.length) },
            new Uint8Array(edits.flatMap((e) => [...e])),
          );
        }
        return encodeLibraryFrame(
          { kind: 'part', totalLength: '2' },
          edits[index - 1]!,
        );
      }
      return answer(command, input);
    });
    await host.verifyAccount(auth('account-a'));
    const handle = await host.open('account-a');
    try {
      const loaded = await handle.journal.load('doc');
      expect(loaded.checkpoint).toEqual(new Uint8Array([7]));
      expect(loaded.updates).toEqual(edits);
      expect(loaded.sequence).toBe('258');
      expect(loaded.updates[0]!.buffer).not.toBe(loaded.updates[1]!.buffer);
      expect(reads).toEqual(['load_group', 'load_group']);
    } finally {
      await handle.close();
    }
  });

  it.each([
    [0, 2],
    [1, 1, 1],
    [1],
    [1, 2],
    [1, 0.5],
    [1, '1'],
    [1, -1],
    [1, Number.MAX_SAFE_INTEGER],
  ])(
    'rejects invalid grouped lengths and releases the load (%s, %s)',
    async (...lengths) => {
      const calls: string[] = [];
      await expect(
        readLibraryRecords(
          async (operation) => {
            calls.push(operation);
            return {
              header: { kind: 'group', lengths },
              body: new Uint8Array([1, 2]),
            };
          },
          'load',
          2,
        ),
      ).rejects.toThrow('INVALID_LIBRARY_LOAD');
      expect(calls).toEqual(['load_group', 'load_end']);
    },
  );

  it('finishes a split record with parts and only groups again at a boundary', async () => {
    const calls: unknown[] = [];
    const records = await readLibraryRecords(
      async (operation, meta) => {
        calls.push([operation, meta.recordIndex, meta.offset]);
        if (meta.recordIndex === '1')
          return {
            header: { kind: 'group', lengths: [1, 1] },
            body: new Uint8Array([3, 4]),
          };
        return {
          header: { kind: 'part', totalLength: '2' },
          body: new Uint8Array([meta.offset === '0' ? 1 : 2]),
        };
      },
      'load',
      3,
    );
    expect(records).toEqual([
      new Uint8Array([1, 2]),
      new Uint8Array([3]),
      new Uint8Array([4]),
    ]);
    expect(calls).toEqual([
      ['load_group', '0', '0'],
      ['load_part', '0', '1'],
      ['load_group', '1', '0'],
      ['load_end', undefined, undefined],
    ]);
  });

  it('cancels between groups without starting another read', async () => {
    const controller = new AbortController();
    const calls: string[] = [];
    await expect(
      readLibraryRecords(
        async (operation) => {
          calls.push(operation);
          controller.abort(new Error('closed'));
          return {
            header: { kind: 'group', lengths: [1, 1] },
            body: new Uint8Array([1, 2]),
          };
        },
        'load',
        4,
        controller.signal,
      ),
    ).rejects.toThrow('closed');
    expect(calls).toEqual(['load_group', 'load_end']);
  });
});

describe('native local-library handle lifetime', () => {
  it('can check persisted size without transferring a journal and respects lease retirement', async () => {
    const { invoke, host } = fixture();
    await host.verifyAccount(auth('account-a'));
    const handle = await host.open('account-a');
    await expect(handle.assertCanOpenDocument('doc')).resolves.toBe(153463953);
    const operations = invoke.mock.calls.flatMap(([command, input]) =>
      command === 'local_library_io'
        ? [decodeLibraryFrame(input).header.operation]
        : [],
    );
    expect(operations).toContain('document_admission');
    expect(operations).not.toContain('load_start');
    await handle.close();
    await expect(handle.assertCanOpenDocument('doc')).rejects.toThrow();
  });

  it('last_borrower_owns_close', async () => {
    const { invoke, host } = fixture();
    await host.verifyAccount(auth('account-a'));
    const one = await host.open('account-a'),
      two = await host.open('account-a');
    expect(one.libraryId).toBe(two.libraryId);
    expect(
      invoke.mock.calls.filter(([command]) => command === 'local_library_open'),
    ).toHaveLength(1);
    await one.close();
    expect(
      invoke.mock.calls.filter(
        ([command]) => command === 'local_library_close',
      ),
    ).toHaveLength(0);
    await two.journal.flush();
    await two.close();
    await two.close();
    expect(
      invoke.mock.calls.filter(
        ([command]) => command === 'local_library_close',
      ),
    ).toHaveLength(1);
  });
  it('closing a borrower releases its compaction hold on the shared journal', async () => {
    const { invoke, host } = fixture();
    await host.verifyAccount(auth('account-a'));
    const borrower = await host.open('account-a');
    const remaining = await host.open('account-a');
    const release = borrower.journal.deferCompaction?.('doc');
    expect(release).toBeTypeOf('function');
    const compactionLoads = () =>
      invoke.mock.calls.filter(
        ([command, input]) =>
          command === 'local_library_io' &&
          decodeLibraryFrame(input).header.operation === 'load_start',
      );

    for (let index = 0; index < 129; index++) {
      await remaining.journal.append({
        streamId: 'doc',
        operationId: `edit-${index}`,
        update: new Uint8Array([1]),
      });
    }
    expect(compactionLoads()).toHaveLength(0);

    await borrower.close();
    await vi.waitFor(() => expect(compactionLoads()).toHaveLength(1));
    release?.();
    await remaining.journal.flush();
    await remaining.close();
    expect(compactionLoads()).toHaveLength(1);
  });
  it('an open document postpones a large rebuild, but the catalog does not count as one', async () => {
    const { invoke, host } = fixture();
    const answer = invoke.getMockImplementation()!;
    const loaded: unknown[] = [];
    invoke.mockImplementation(async (command, input) => {
      if (command === 'local_library_io') {
        const { header } = decodeLibraryFrame(input);
        if (header.operation === 'journal_size')
          return encodeLibraryFrame({
            kind: 'ok',
            checkpointBytes: '0',
            updateCount: '7',
            updateBytes: '49000000',
            largestUpdateBytes: '7000000',
          });
        if (header.operation === 'load_start') {
          loaded.push(header.streamId);
          return encodeLibraryFrame({
            kind: 'load',
            loadId: 'load',
            hasCheckpoint: false,
            updateCount: '0',
            sequence: '0',
          });
        }
      }
      return answer(command, input);
    });
    await host.verifyAccount(auth('account-a'));
    const handle = await host.open('account-a');
    const open = async (stream: string) => {
      const persistence = handle.storage
        .forDocument(stream)
        .create(stream, new Y.Doc());
      await persistence.whenSynced();
      return persistence;
    };
    const catalog = await open('catalog');
    const editor = await open('editor');
    await handle.journal.append({
      streamId: 'large',
      operationId: 'edit',
      update: new Uint8Array([1]),
    });
    await handle.journal.flush();
    expect(loaded).toEqual(['catalog', 'editor']);

    await editor.destroy();
    await vi.waitFor(() =>
      expect(loaded).toEqual(['catalog', 'editor', 'large']),
    );
    await catalog.destroy();
    await handle.close();
  });
  it('folds a large backlog when its document opens, and keeps later edits', async () => {
    const { invoke, host } = fixture();
    const answer = invoke.getMockImplementation()!;
    const source = new Y.Doc();
    let updates: Uint8Array[] = [];
    source.on('update', (update: Uint8Array) => updates.push(update.slice()));
    for (let index = 0; index < 5; index++)
      source.getMap('nodes').set('image', new Uint8Array(7 << 20).fill(index));
    const through = updates.length;
    let stored = new Uint8Array(0);
    const operations: string[] = [];
    invoke.mockImplementation(async (command, input) => {
      if (command !== 'local_library_io') return answer(command, input);
      const { header, body } = decodeLibraryFrame(input);
      operations.push(String(header.operation));
      switch (header.operation) {
        case 'load_start':
          return encodeLibraryFrame({
            kind: 'load',
            loadId: 'load',
            hasCheckpoint: false,
            updateCount: String(updates.length),
            sequence: String(updates.length),
          });
        case 'load_group':
        case 'load_part': {
          const record = updates[Number(header.recordIndex)]!;
          const offset = Number(header.offset);
          return encodeLibraryFrame(
            { kind: 'part', totalLength: String(record.length) },
            record.subarray(offset, offset + LIBRARY_FRAME_MAX_BODY),
          );
        }
        case 'append':
          updates.push(body.slice());
          break;
        case 'checkpoint_start':
          expect(header.throughSequence).toBe(String(through));
          stored = new Uint8Array(Number(header.totalLength));
          return encodeLibraryFrame({ kind: 'ok', transferId: 'transfer' });
        case 'append_part':
          stored.set(body, Number(header.offset));
          break;
        case 'append_commit':
          updates = updates.slice(through);
      }
      return answer(command, input);
    });
    await host.verifyAccount(auth('account-a'));
    const handle = await host.open('account-a');
    const doc = new Y.Doc();
    const persistence = handle.storage.forDocument('doc').create('doc', doc);
    await persistence.whenSynced();
    doc.getMap('nodes').set('edit', 'kept');
    await persistence.flush();
    await vi.waitFor(() => expect(operations).toContain('append_commit'));
    await vi.waitFor(() => expect(updates).toHaveLength(1));

    expect(stored.byteLength).toBeLessThan(8 << 20);
    const reopened = new Y.Doc();
    Y.applyUpdate(reopened, stored);
    expect(reopened.getMap('nodes').has('edit')).toBe(false);
    Y.applyUpdate(reopened, updates[0]!);
    expect(reopened.getMap('nodes').get('edit')).toBe('kept');
    expect(
      (reopened.getMap('nodes').get('image') as Uint8Array).every(
        (byte) => byte === 4,
      ),
    ).toBe(true);
    await persistence.destroy();
    await handle.close();
  });
  it('releases what a load read once its caller lets go of it', async () => {
    const { invoke, host } = fixture();
    const answer = invoke.getMockImplementation()!;
    let failures = 0;
    invoke.mockImplementation(async (command, input) => {
      if (command === 'local_library_io') {
        const { header } = decodeLibraryFrame(input);
        if (header.operation === 'load_start') {
          if (failures-- > 0) throw new Error('transport lost');
          return encodeLibraryFrame({
            kind: 'load',
            loadId: 'load',
            hasCheckpoint: true,
            updateCount: '0',
            sequence: '1',
          });
        }
        if (header.operation === 'load_part')
          return encodeLibraryFrame(
            { kind: 'part', totalLength: '64' },
            new Uint8Array(64),
          );
      }
      return answer(command, input);
    });
    await host.verifyAccount(auth('account-a'));
    const handle = await host.open('account-a');
    const released = await (async () => {
      const { checkpoint, verified } = await handle.journal.load('doc');
      expect(verified).toBe(true);
      return new WeakRef(checkpoint!);
    })();
    for (let round = 0; round < 4 && released.deref(); round++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      gc();
    }
    expect(released.deref()).toBeUndefined();

    // A failed load reaches its caller and does not block the next one.
    failures = 1;
    const [failed, next] = await Promise.allSettled([
      handle.journal.load('doc'),
      handle.journal.load('doc'),
    ]);
    expect(failed.status).toBe('rejected');
    expect(next).toMatchObject({
      status: 'fulfilled',
      value: { sequence: '1' },
    });
    await handle.close();
  });
  it('does not treat an account string as native verification', async () => {
    const { host, invoke } = fixture();
    await expect(host.open('account-a')).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
  });
  it('late_verification_cannot_rebind_account', async () => {
    const { host, invoke } = fixture();
    let release!: () => void;
    invoke.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const earlier = host.verifyAccount(auth('account-a', 'epoch-a'));
    void earlier.catch(() => {});
    await host.verifyAccount(auth('account-b', 'epoch-b'));
    release();
    await expect(earlier).rejects.toThrow();
    await expect(host.open('account-a')).rejects.toThrow();
    const active = await host.open('account-b');
    expect(active.accountId).toBe('account-b');
    await active.close();
  });
  it('rejects a late receipt from a retired account before publishing it', async () => {
    const { host, invoke } = fixture();
    await host.verifyAccount(auth('account-a'));
    const old = await host.open('account-a');
    let finish!: (value: unknown) => void;
    invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = old.journal.append({
      streamId: 'document-one',
      operationId: 'operation-one',
      update: new Uint8Array([1, 2]),
    });
    void pending.catch(() => {});
    await host.verifyAccount(auth('account-b'));
    finish(
      encodeLibraryFrame({
        kind: 'receipt',
        receipt: {
          libraryId: old.libraryId,
          workspaceId: 'document-one',
          operationId: 'operation-one',
          sequence: '1',
        },
      }).buffer,
    );
    await expect(pending).rejects.toMatchObject({ outcome: 'unknown' });
    await old.close();
    const current = await host.open('account-b');
    await current.close();
  });
  it('closes an opening native lease when its account is retired', async () => {
    const { host, invoke } = fixture();
    await host.verifyAccount(auth('account-a'));
    let finish!: (value: unknown) => void;
    invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const opening = host.open('account-a');
    void opening.catch(() => {});
    await host.verifyAccount(auth('account-b'));
    finish(opened('account-a'));
    await expect(opening).rejects.toThrow();
    expect(invoke).toHaveBeenCalledWith('local_library_close', {
      handleId: 'native-account-a',
    });
  });
  it('keeps the same-account handle during a verified session refresh', async () => {
    const { host } = fixture();
    await host.verifyAccount(auth('account-a'));
    const one = await host.open('account-a');
    await host.verifyAccount(auth('account-a', 'refreshed'));
    await one.journal.flush();
    const two = await host.open('account-a');
    await one.close();
    await two.close();
  });
  it('rejects a receipt for another document without reporting progress', async () => {
    const onWrite = vi.fn();
    const { host, invoke } = fixture(onWrite);
    await host.verifyAccount(auth('account-a'));
    const handle = await host.open('account-a');
    invoke.mockResolvedValueOnce(
      encodeLibraryFrame({
        kind: 'receipt',
        receipt: {
          libraryId: handle.libraryId,
          workspaceId: 'other',
          operationId: 'op',
          sequence: '1',
        },
      }),
    );
    await expect(
      handle.journal.append({
        streamId: 'document',
        operationId: 'op',
        update: new Uint8Array([1]),
      }),
    ).rejects.toMatchObject({
      outcome: 'unknown',
      cause: { message: 'INVALID_LIBRARY_RECEIPT' },
    });
    expect(onWrite).not.toHaveBeenCalled();
    await handle.close();
  });
  it('exposes native values as raw binary and scopes reservations to the opened library', async () => {
    const { host, invoke } = fixture();
    await host.verifyAccount(auth('account-a'));
    const handle = await host.open('account-a');
    const seen: Uint8Array[] = [];
    invoke.mockImplementation(async (command, input) => {
      if (command !== 'local_library_io') return undefined;
      const { header, body } = decodeLibraryFrame(input);
      if (header.operation === 'values_get_start')
        return encodeLibraryFrame({
          kind: 'values',
          loadId: 'snapshot',
          versions: [null],
        });
      if (header.operation === 'values_cas') {
        seen.push(body);
        return encodeLibraryFrame({
          kind: 'values',
          result: { applied: true, version: '2' },
        });
      }
      if (header.operation === 'reserve_workspace')
        return encodeLibraryFrame({
          kind: 'reservation',
          reservation: {
            libraryId: handle.libraryId,
            workspaceId: header.streamId,
            attemptId: header.attemptId,
            token: 'native-token',
          },
        });
      return encodeLibraryFrame({ kind: 'ok' });
    });
    await handle.values.put('asset', new Uint8Array([0, 127, 255]));
    expect(seen).toEqual([new Uint8Array([1, 0, 127, 255])]);
    expect(await handle.storage.reserve('document', 'attempt')).toEqual({
      libraryId: handle.libraryId,
      workspaceId: 'document',
      attemptId: 'attempt',
      token: 'native-token',
    });
    await handle.close();
    await expect(handle.values.get('asset')).rejects.toThrow();
  });
  it('opens an explicit library independently of the primary library', async () => {
    const { host, invoke } = fixture();
    await host.verifyAccount(auth('account-a'));
    const primary = await host.open('account-a');
    invoke.mockResolvedValueOnce({
      handleId: 'native-restored',
      libraryId: 'restored-library',
      accountId: 'account-a',
    });
    const restored = await host.open('account-a', 'restored-library');
    expect(restored.libraryId).toBe('restored-library');
    expect(invoke).toHaveBeenCalledWith('local_library_open', {
      accountId: 'account-a',
      libraryId: 'restored-library',
    });
    await primary.close();
    await restored.journal.flush();
    await restored.close();
  });
  it('keeps a native disk failure typed and treats a lost transport response as unknown', async () => {
    const { host, invoke } = fixture();
    await host.verifyAccount(auth('account-a'));
    const handle = await host.open('account-a');
    invoke.mockRejectedValueOnce({
      code: 'DISK_FULL',
      outcome: 'not-committed',
    });
    await expect(
      handle.journal.append({
        streamId: 'document-one',
        operationId: 'operation-one',
        update: new Uint8Array([1]),
      }),
    ).rejects.toMatchObject({ outcome: 'not-committed' });
    invoke.mockRejectedValueOnce(new Error('transport lost'));
    await expect(handle.journal.flush()).rejects.toBeInstanceOf(
      WorkspaceWriteError,
    );
    await handle.close();
  });
});

it('extends a close deadline on a completed write, never on a read', async () => {
  const onWrite = vi.fn();
  const { host } = fixture(onWrite);
  await host.verifyAccount(auth('account-a'));
  const handle = await host.open('account-a');
  await handle.assertCanOpenDocument('doc');
  expect(onWrite).not.toHaveBeenCalled();
  await handle.journal.append({
    streamId: 'doc',
    operationId: 'edit',
    update: new Uint8Array([1]),
  });
  expect(onWrite).toHaveBeenCalledOnce();
  await handle.close();
});
