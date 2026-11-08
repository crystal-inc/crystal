import { expect, it } from 'vitest';
import { createNativeLocalLibrary } from '../../src/host/local-library/nativeLocalLibrary';
import {
  decodeLibraryFrame,
  encodeLibraryFrame,
  LIBRARY_FRAME_MAX_BODY,
} from '../../src/host/local-library/localLibraryCodec';

async function library() {
  const requests: ReturnType<typeof decodeLibraryFrame>[] = [];
  let failure: { code: string; outcome: string } | Error | undefined;
  const host = createNativeLocalLibrary({
    async invoke(command, input) {
      if (command === 'local_library_open')
        return {
          handleId: 'handle',
          libraryId: 'library',
          accountId: 'account',
        };
      if (command !== 'local_library_io') return;
      const request = decodeLibraryFrame(input);
      requests.push(request);
      if (failure instanceof Error) throw failure;
      if (failure) return encodeLibraryFrame({ kind: 'error', ...failure });
      if (request.header.operation === 'publish_migration_start')
        return encodeLibraryFrame({ kind: 'transfer', transferId: 'transfer' });
      if (
        request.header.operation === 'publish_migration' ||
        request.header.operation === 'append_commit'
      )
        return encodeLibraryFrame({
          kind: 'receipt',
          receipt: {
            libraryId: 'library',
            workspaceId: 'document',
            operationId: 'migration-one',
            sequence: '8',
          },
        });
      return encodeLibraryFrame({ kind: 'ok' });
    },
  });
  await host.verifyAccount({
    accountId: 'account',
    epoch: 'epoch',
    authorization: { authorization: 'Bearer opaque' },
  });
  const handle = await host.open('account');
  return {
    handle,
    requests,
    fail(value: typeof failure) {
      failure = value;
    },
  };
}

it('publishes a small migration with its exact source sequence and receipt identity', async () => {
  const { handle, requests } = await library();
  const receipt = await handle.journal.publishMigration({
    streamId: 'document',
    operationId: 'migration-one',
    expectedSequence: '7',
    update: new Uint8Array([0, 128, 255]),
  });
  expect(receipt).toEqual({
    libraryId: 'library',
    workspaceId: 'document',
    operationId: 'migration-one',
    sequence: '8',
  });
  expect(requests[0]).toEqual({
    header: {
      handleId: 'handle',
      operation: 'publish_migration',
      streamId: 'document',
      operationId: 'migration-one',
      expectedSequence: '7',
    },
    body: new Uint8Array([0, 128, 255]),
  });
  await handle.close();
});

it('chunks a large migration without losing its original publication sequence', async () => {
  const { handle, requests } = await library();
  const update = new Uint8Array(LIBRARY_FRAME_MAX_BODY + 17).fill(137);
  await handle.journal.publishMigration({
    streamId: 'document',
    operationId: 'migration-one',
    expectedSequence: '7',
    update,
  });
  expect(requests.slice(0, 4).map(({ header }) => header.operation)).toEqual([
    'publish_migration_start',
    'append_part',
    'append_part',
    'append_commit',
  ]);
  expect(requests[0]!.header).toMatchObject({
    expectedSequence: '7',
    streamId: 'document',
    operationId: 'migration-one',
    totalLength: String(update.byteLength),
  });
  expect(requests[1]!.body.byteLength).toBe(LIBRARY_FRAME_MAX_BODY);
  expect(requests[1]!.body.every((byte) => byte === 137)).toBe(true);
  expect(requests[2]!.body).toEqual(update.subarray(LIBRARY_FRAME_MAX_BODY));
  expect(requests[2]!.header).toMatchObject({
    transferId: 'transfer',
    offset: String(LIBRARY_FRAME_MAX_BODY),
  });
  await handle.close();
});

it('retains a typed not-committed migration conflict and retires the borrowed journal', async () => {
  const { handle, requests, fail } = await library();
  fail({ code: 'MIGRATION_CONFLICT', outcome: 'not-committed' });
  const input = {
    streamId: 'document',
    operationId: 'migration-one',
    expectedSequence: '7',
    update: new Uint8Array([2]),
  };
  await expect(handle.journal.publishMigration(input)).rejects.toMatchObject({
    message: 'MIGRATION_CONFLICT',
    outcome: 'not-committed',
  });
  await handle.close();
  const count = requests.length;
  await expect(handle.journal.publishMigration(input)).rejects.toMatchObject({
    message: 'LOCAL_LIBRARY_HANDLE_RETIRED',
  });
  expect(requests).toHaveLength(count);
});

it('keeps a lost migration publication response unknown for receipt reconciliation', async () => {
  const { handle, fail } = await library();
  fail(new Error('publication response lost'));
  await expect(
    handle.journal.publishMigration({
      streamId: 'document',
      operationId: 'migration-one',
      expectedSequence: '7',
      update: new Uint8Array([2]),
    }),
  ).rejects.toMatchObject({
    outcome: 'unknown',
    cause: { message: 'publication response lost' },
  });
  await handle.close();
});
