import { LocalAiHelperEnvelopeSchema } from '@repo/api-contracts/local-ai/helper';
import { expect, it, vi } from 'vitest';
import { createNativeLocalAgentHost } from '../../../src/host/localAgent';

/** The fields a helper released before `unused` accepts; it rejects a frame with any other. */
const RELEASED: Record<string, readonly string[]> = {
  'document-open': ['kind', 'documentId', 'libraryId', 'snapshot', 'hosted'],
  'document-sync': ['kind', 'documentId', 'libraryId', 'stateVector'],
};

function helper(released: boolean) {
  const served: Record<string, unknown>[] = [];
  const invoke = vi.fn(async (_command: string, args?: unknown) => {
    const { frame } = args as { frame: { kind: string } };
    const accepted = released
      ? Object.keys(frame).every((field) =>
          RELEASED[frame.kind]!.includes(field),
        )
      : LocalAiHelperEnvelopeSchema.safeParse({
          version: 1,
          requestId: 'request',
          sequence: 0,
          payload: frame,
        }).success;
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

it.each([true, false])(
  'opens and catches up a copy nobody uses (released helper: %s)',
  async (released) => {
    const { host, invoke, served } = helper(released);
    await host.syncDocument('file', new Uint8Array([0]), 'library', {
      unused: true,
    });
    await host.openDocument('file', new Uint8Array([1]), 'library', {
      unused: true,
    });
    const mark = released ? {} : { unused: true };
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
    expect(invoke).toHaveBeenCalledTimes(released ? 4 : 2);
  },
);

it('sends a copy in use exactly as released apps do', async () => {
  const { host, invoke } = helper(true);
  await host.syncDocument('file', new Uint8Array([0]), 'library');
  await host.openDocument('file', new Uint8Array([1]), 'library', {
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
    host.openDocument('file', new Uint8Array([1]), 'library', { unused: true }),
  ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  expect(invoke).toHaveBeenCalledOnce();
});
