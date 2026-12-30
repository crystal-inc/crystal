import { expect, it } from 'vitest';
function expectBytes(actual: Uint8Array | undefined, expected: Uint8Array) {
  expect(actual).toBeInstanceOf(Uint8Array);
  if (!actual) throw Error('Missing stored bytes');
  expect(Buffer.from(actual).equals(Buffer.from(expected))).toBe(true);
}
import { createNativeLocalLibrary } from '../../src/host/local-library/nativeLocalLibrary';
import {
  decodeLibraryFrame,
  encodeLibraryFrame,
  LIBRARY_FRAME_MAX_BODY,
} from '../../src/host/local-library/localLibraryCodec';

function fixture() {
  let sequence = 0;
  const entries = new Map<string, { version: string; bytes: Uint8Array }>();
  const transfers = new Map<
    string,
    {
      key: string;
      expectedVersion: unknown;
      total: number;
      chunks: Uint8Array[];
    }
  >();
  const snapshots = new Map<string, Uint8Array[]>();
  let loseReply = false;
  let interrupted = false;
  const frameSizes: number[] = [];
  function cas(
    key: string,
    expectedVersion: unknown,
    bytes: Uint8Array | undefined,
  ) {
    const previous = entries.get(key);
    if ((previous?.version ?? null) !== expectedVersion)
      return { applied: false, version: previous?.version ?? null };
    const version = String(++sequence);
    if (bytes === undefined) entries.delete(key);
    else entries.set(key, { version, bytes: bytes.slice() });
    return { applied: true, version: bytes === undefined ? null : version };
  }
  const host = createNativeLocalLibrary({
    async invoke(command, input) {
      if (
        command === 'local_library_verify_account' ||
        command === 'local_library_close'
      )
        return;
      if (command === 'local_library_open')
        return {
          handleId: 'native',
          accountId: 'account',
          libraryId: 'library',
        };
      if (command !== 'local_library_io') throw Error(command);
      const { header, body } = decodeLibraryFrame(input);
      frameSizes.push(body.length);
      const ok = (header: Record<string, unknown>, bytes?: Uint8Array) =>
        encodeLibraryFrame(header, bytes);
      const text = (key: string) => String(header[key]);
      switch (header.operation) {
        case 'values_get_start': {
          const keys: string[] = JSON.parse(new TextDecoder().decode(body));
          const values = keys.map((key) => entries.get(key));
          const versions = values.map((entry) => entry?.version ?? null);
          const records = values.flatMap((entry) =>
            entry ? [entry.bytes.slice()] : [],
          );
          const streamed = keys.length > 256;
          if (streamed)
            records.unshift(new TextEncoder().encode(JSON.stringify(versions)));
          const loadId = crypto.randomUUID();
          snapshots.set(loadId, records);
          return ok(
            streamed
              ? { kind: 'values', loadId, recordCount: String(records.length) }
              : { kind: 'values', loadId, versions },
          );
        }
        case 'load_group':
        case 'load_part': {
          const bytes = snapshots.get(text('loadId'))![
            Number(header.recordIndex)
          ]!;
          const offset = Number(header.offset);
          return ok(
            { kind: 'part', totalLength: String(bytes.length) },
            bytes.subarray(offset, offset + LIBRARY_FRAME_MAX_BODY),
          );
        }
        case 'load_end':
          snapshots.delete(text('loadId'));
          return ok({ kind: 'ok' });
        case 'values_cas':
          return ok({
            kind: 'values',
            result: cas(
              text('key'),
              header.expectedVersion,
              header.delete ? undefined : body,
            ),
          });
        case 'values_cas_start': {
          const transferId = crypto.randomUUID();
          transfers.set(transferId, {
            key: text('key'),
            expectedVersion: header.expectedVersion,
            total: Number(header.totalLength),
            chunks: [],
          });
          return ok({ kind: 'transfer', transferId });
        }
        case 'append_part': {
          if (interrupted)
            throw { code: 'DISK_FULL', outcome: 'not-committed' };
          transfers.get(text('transferId'))!.chunks.push(body.slice());
          return ok({ kind: 'ok' });
        }
        case 'append_abort':
          transfers.delete(text('transferId'));
          return ok({ kind: 'ok' });
        case 'append_commit': {
          const id = text('transferId'),
            value = transfers.get(id)!;
          transfers.delete(id);
          const bytes = new Uint8Array(value.total);
          let offset = 0;
          for (const chunk of value.chunks) {
            bytes.set(chunk, offset);
            offset += chunk.length;
          }
          if (offset !== value.total) throw Error('Incomplete transfer');
          const result = cas(value.key, value.expectedVersion, bytes);
          if (loseReply) {
            loseReply = false;
            throw Error('Response lost after commit');
          }
          return ok({ kind: 'values', result });
        }
        default:
          return ok({ kind: 'ok' });
      }
    },
  });
  return {
    host,
    entries,
    transfers,
    frameSizes,
    loseNextReply() {
      loseReply = true;
    },
    failParts(value: boolean) {
      interrupted = value;
    },
  };
}
async function open(f: ReturnType<typeof fixture>) {
  await f.host.verifyAccount({
    accountId: 'account',
    epoch: 'epoch',
    authorization: { authorization: 'Bearer test-access-token-opaque' },
  });
  return f.host.open('account');
}
it('uses owned chunks for admitted image sizes including the encoded frame boundary', async () => {
  const f = fixture(),
    handle = await open(f);
  try {
    for (const size of [
      LIBRARY_FRAME_MAX_BODY - 1,
      LIBRARY_FRAME_MAX_BODY,
      64 * 1024 * 1024,
    ]) {
      const bytes = new Uint8Array(size).fill(31);
      await handle.values.put('large', bytes);
      expectBytes(await handle.values.get<Uint8Array>('large'), bytes);
    }
    expect(Math.max(...f.frameSizes)).toBeLessThanOrEqual(
      LIBRARY_FRAME_MAX_BODY,
    );
    expect(f.transfers.size).toBe(0);
  } finally {
    await handle.close();
  }
});
it('keeps a failed transfer unpublished and permits retry after disk recovery or a lost commit response', async () => {
  const f = fixture(),
    handle = await open(f),
    bytes = new Uint8Array(9 * 1024 * 1024).fill(7);
  try {
    f.failParts(true);
    await expect(handle.values.put('large', bytes)).rejects.toMatchObject({
      message: 'DISK_FULL',
    });
    expect(await handle.values.get('large')).toBeUndefined();
    f.failParts(false);
    f.loseNextReply();
    await expect(handle.values.put('large', bytes)).rejects.toThrow();
    expectBytes(await handle.values.get<Uint8Array>('large'), bytes);
    await handle.values.put('large', bytes);
    expectBytes(await handle.values.get<Uint8Array>('large'), bytes);
  } finally {
    await handle.close();
  }
});
it('decodes streamed versions for large ordered snapshots with missing and duplicate keys', async () => {
  const f = fixture(),
    handle = await open(f);
  const keys = Array.from({ length: 6000 }, (_, i) => `key-${i}`);
  keys.forEach((key, i) =>
    f.entries.set(key, {
      version: String(i + 1),
      bytes: new Uint8Array([
        0,
        ...new TextEncoder().encode(JSON.stringify(i)),
      ]),
    }),
  );
  try {
    expect(await handle.values.getMany([...keys, 'missing', keys[0]!])).toEqual(
      [...keys.map((_, i) => i), undefined, 0],
    );
  } finally {
    await handle.close();
  }
});
