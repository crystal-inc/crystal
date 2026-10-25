import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createNativeLocalLibrary } from '../../src/host/local-library/nativeLocalLibrary';
import {
  decodeLibraryFrame,
  encodeLibraryFrame,
} from '../../src/host/local-library/localLibraryCodec';
it('scopes the document pool by account even when library and document ids coincide', async () => {
  const invoke = vi.fn(
    async (
      command: string,
      input?: Record<string, unknown> | Uint8Array,
    ): Promise<unknown> => {
      if (
        command === 'local_library_open' &&
        input &&
        !(input instanceof Uint8Array)
      )
        return {
          handleId: String(input.accountId),
          libraryId: 'same-library',
          accountId: input.accountId,
        };
    },
  );
  const keys: string[] = [];
  const host = createNativeLocalLibrary({ invoke });
  for (const accountId of ['account-a', 'account-b']) {
    await host.verifyAccount({
      accountId,
      authorization: { authorization: 'Bearer opaque' },
      epoch: accountId,
    });
    const handle = await host.open(accountId, 'same-library');
    keys.push(handle.storage.forDocument('same-document').poolKey);
    await handle.close();
  }
  expect(keys[0]).not.toBe(keys[1]);
});
it('a document persistence owner pins its native journal after the catalog borrower closes', async () => {
  let sequence = 0;
  const invoke = vi.fn(
    async (command: string, input?: unknown): Promise<unknown> => {
      if (command === 'local_library_open')
        return {
          handleId: 'native-handle',
          libraryId: 'library-a',
          accountId: 'account-a',
        };
      if (command === 'local_library_io') {
        const { header } = decodeLibraryFrame(input);
        if (header.operation === 'load_start')
          return encodeLibraryFrame({
            kind: 'load',
            loadId: 'load',
            hasCheckpoint: false,
            updateCount: '0',
            sequence: '0',
          }).buffer;
        if (header.operation === 'append')
          return encodeLibraryFrame({
            kind: 'receipt',
            receipt: {
              libraryId: 'library-a',
              workspaceId: 'document',
              operationId: header.operationId,
              sequence: String(++sequence),
            },
          }).buffer;
        return encodeLibraryFrame({ kind: 'ok' }).buffer;
      }
    },
  );
  const host = createNativeLocalLibrary({ invoke });
  await host.verifyAccount({
    accountId: 'account-a',
    authorization: { authorization: 'Bearer opaque' },
    epoch: 'one',
  });
  const handle = await host.open('account-a');
  const doc = new Y.Doc();
  const persistence = handle.storage
    .forDocument('document')
    .create('document', doc);
  await persistence.whenSynced();
  await handle.close();
  expect(
    invoke.mock.calls.filter(([command]) => command === 'local_library_close'),
  ).toHaveLength(0);
  doc.getMap('text').set('kept', 'after catalog close');
  await persistence.flush();
  await persistence.destroy();
  doc.destroy();
  expect(
    invoke.mock.calls.filter(([command]) => command === 'local_library_close'),
  ).toHaveLength(1);
});
it('a failed native close remains retryable instead of forgetting its exact handle', async () => {
  let attempts = 0;
  const invoke = vi.fn(async (command: string): Promise<unknown> => {
    if (command === 'local_library_open')
      return {
        handleId: 'same-handle',
        libraryId: 'library-a',
        accountId: 'account-a',
      };
    if (command === 'local_library_close' && ++attempts === 1)
      throw Error('Temporary transport failure');
  });
  const host = createNativeLocalLibrary({ invoke });
  await host.verifyAccount({
    accountId: 'account-a',
    authorization: { authorization: 'Bearer opaque' },
    epoch: 'one',
  });
  const handle = await host.open('account-a');
  await expect(handle.close()).rejects.toThrow();
  await handle.close();
  expect(attempts).toBe(2);
});
it('restores a selected verified copy under a new native identity and preserves source arguments', async () => {
  const invoke = vi.fn(async (command: string): Promise<unknown> => {
    if (command === 'local_library_recovery_copies')
      return [
        {
          copyId: '1740000000000-00112233445566778899aabbccddeeff',
          createdAtMs: 1740000000000,
          sequence: '9',
          schemaVersion: 3,
        },
      ];
    if (command === 'local_library_restore_copy')
      return {
        handleId: 'restored',
        libraryId: 'library-recovered',
        accountId: 'account-a',
      };
  });
  const host = createNativeLocalLibrary({ invoke });
  await host.verifyAccount({
    accountId: 'account-a',
    authorization: { authorization: 'Bearer opaque' },
    epoch: 'one',
  });
  const copies = await host.recovery!.listCopies(
    'account-a',
    'library-original',
  );
  const restored = await host.recovery!.restoreCopy(
    'account-a',
    'library-original',
    copies[0]!.copyId,
    'same-attempt',
  );
  expect(restored.libraryId).toBe('library-recovered');
  expect(invoke).toHaveBeenCalledWith('local_library_restore_copy', {
    accountId: 'account-a',
    libraryId: 'library-original',
    copyId: copies[0]!.copyId,
    attemptId: 'same-attempt',
  });
  await restored.close();
});
