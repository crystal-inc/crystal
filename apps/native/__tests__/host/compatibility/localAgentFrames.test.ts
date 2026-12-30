import { LocalAiHelperEnvelopeSchema } from '@repo/api-contracts/local-ai/helper';
import { bytesToBase64 } from '@repo/shared';
import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createNativeLocalAgentHost } from '../../../src/host/localAgent';
import { readDocumentRecords } from '../_documentRecords';

type Helper = 'today' | 'before updates' | 'before unused';

/** The fields a helper released before each addition accepts; it rejects a frame with any other. */
const RELEASED = {
  'before updates': {
    'document-open': [
      'kind',
      'documentId',
      'libraryId',
      'snapshot',
      'hosted',
      'unused',
    ],
    'document-sync': [
      'kind',
      'documentId',
      'libraryId',
      'stateVector',
      'unused',
    ],
  },
  'before unused': {
    'document-open': ['kind', 'documentId', 'libraryId', 'snapshot', 'hosted'],
    'document-sync': ['kind', 'documentId', 'libraryId', 'stateVector'],
  },
} as const satisfies Record<
  Exclude<Helper, 'today'>,
  Record<string, readonly string[]>
>;

/** The frame the shell writes to the helper for either command. */
function frameOf(command: string, args: unknown): Record<string, unknown> {
  if (command === 'local_agent_document')
    return (args as { frame: Record<string, unknown> }).frame;
  const { records, ...head } = readDocumentRecords(args as Uint8Array);
  const [snapshot, ...updates] = records.map((record) => bytesToBase64(record));
  return {
    kind: 'document-open',
    ...head,
    snapshot,
    ...(updates.length ? { updates } : {}),
  };
}

function helper(version: Helper) {
  const served: Record<string, unknown>[] = [];
  const invoke = vi.fn(async (command: string, args?: unknown) => {
    const frame = frameOf(command, args);
    const accepted =
      version === 'today'
        ? LocalAiHelperEnvelopeSchema.safeParse({
            version: 1,
            requestId: 'request',
            sequence: 0,
            payload: frame,
          }).success
        : Object.keys(frame).every((field) =>
            (
              RELEASED[version] as Record<string, readonly string[]>
            )[frame.kind as string]!.includes(field),
          );
    if (!accepted) return { kind: 'error', code: 'INVALID_PROTOCOL' };
    served.push(frame);
    return frame.kind === 'document-sync'
      ? { kind: 'document-sync-result', stateVector: 'AA==' }
      : { kind: 'ok' };
  });
  const host = createNativeLocalAgentHost(invoke as never, (onmessage) => ({
    onmessage,
  }));
  return { host, invoke, served };
}

it.each([
  ['today', 2],
  ['before updates', 2],
  ['before unused', 4],
] as const)(
  'opens and catches up a copy nobody uses (helper: %s)',
  async (version, calls) => {
    const { host, invoke, served } = helper(version);
    await host.syncDocument('file', new Uint8Array([0]), 'library', {
      unused: true,
    });
    await host.openDocument('file', new Uint8Array([1]), 'library', {
      unused: true,
    });
    const mark = version === 'before unused' ? {} : { unused: true };
    expect(served).toEqual([
      {
        kind: 'document-sync',
        documentId: 'file',
        libraryId: 'library',
        stateVector: 'AA==',
        ...mark,
      },
      {
        kind: 'document-open',
        documentId: 'file',
        libraryId: 'library',
        snapshot: 'AQ==',
        ...mark,
      },
    ]);
    expect(invoke).toHaveBeenCalledTimes(calls);
  },
);

it.each([
  ['today', 1, true],
  ['before updates', 2, true],
  ['before unused', 3, false],
] as const)(
  'opens a copy of the whole document from its records (helper: %s)',
  async (version, calls, marked) => {
    const source = new Y.Doc();
    source.getMap('items').set('first', 1);
    const checkpoint = Y.encodeStateAsUpdate(source);
    const updates: Uint8Array[] = [];
    source.on('update', (update: Uint8Array) => updates.push(update));
    source.getMap('items').set('second', 2);
    source.getMap('items').delete('first');
    const { host, invoke, served } = helper(version);
    await host.openDocument('file', checkpoint, 'library', {
      unused: true,
      updates,
    });
    expect(served).toHaveLength(1);
    expect(served[0]!.unused).toBe(marked ? true : undefined);
    const replica = new Y.Doc();
    for (const record of [
      served[0]!.snapshot,
      ...((served[0]!.updates as string[] | undefined) ?? []),
    ])
      Y.applyUpdate(
        replica,
        new Uint8Array(Buffer.from(record as string, 'base64')),
      );
    expect(replica.getMap('items').toJSON()).toEqual({ second: 2 });
    expect(invoke).toHaveBeenCalledTimes(calls);
  },
);

it('sends a copy in use exactly as released apps do', async () => {
  const { host, invoke } = helper('before unused');
  await host.syncDocument('file', new Uint8Array([0]), 'library');
  await host.openDocument('file', new Uint8Array(), 'library', {
    hosted: true,
  });
  expect(invoke).toHaveBeenCalledTimes(2);
});

it('does not repeat a frame refused for another reason', async () => {
  const invoke = vi.fn(async () => ({ kind: 'error', code: 'UNAVAILABLE' }));
  const host = createNativeLocalAgentHost(invoke as never, (onmessage) => ({
    onmessage,
  }));
  await expect(
    host.openDocument('file', new Uint8Array([1]), 'library', {
      unused: true,
      updates: [new Uint8Array([2])],
    }),
  ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  expect(invoke).toHaveBeenCalledOnce();
});
