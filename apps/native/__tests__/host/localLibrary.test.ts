import { describe, expect, it, vi } from 'vitest';
import { createNativeLocalLibrary } from '../../src/host/local-library/nativeLocalLibrary';
import {
  decodeLibraryFrame,
  encodeLibraryFrame,
} from '../../src/host/local-library/localLibraryCodec';
import { WorkspaceWriteError } from '@repo/workspace/persistence';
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
function fixture() {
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
  return { invoke, host: createNativeLocalLibrary({ invoke }) };
}
describe('native local-library handle lifetime', () => {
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
  it('rejects a receipt for another document', async () => {
    const { host, invoke } = fixture();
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
