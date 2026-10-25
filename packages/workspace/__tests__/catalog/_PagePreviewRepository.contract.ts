import { WORKSPACE_PREVIEW_MAX_ASSET_BYTES } from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import type {
  PagePreviewReader,
  PagePreviewRecord,
  PagePreviewWriter,
  WorkspaceId,
  WorkspacePreviewAsset,
} from '../../src';

/**
 * Page preview contracts, split by role: every catalog READS page previews,
 * while only one that renders its own pages (local) also WRITES them. A hosted
 * catalog runs the reader half against a fake server, whose `seed` stores a
 * record the way the server would.
 */
export interface PagePreviewSeed {
  workspaceId: WorkspaceId;
  pageId: string;
  fingerprint: string;
  incomplete: boolean;
  asset: WorkspacePreviewAsset;
  at: number;
}

export interface PagePreviewReaderSession {
  reader: PagePreviewReader;
  /** Stores (or replaces) the page's record through this reader's storage. */
  seed(input: PagePreviewSeed): Promise<PagePreviewRecord>;
  close(): Promise<void>;
}

export interface PagePreviewWriterSession {
  repository: PagePreviewReader & PagePreviewWriter;
  close(): Promise<void>;
}

const workspaceId = (value: string) => value as WorkspaceId;
const asset = (...bytes: number[]): WorkspacePreviewAsset => ({
  bytes: new Uint8Array(bytes),
  mimeType: 'image/jpeg',
});

function seedInput(
  overrides: Partial<PagePreviewSeed> & { workspaceId: WorkspaceId },
): PagePreviewSeed {
  return {
    pageId: 'page-1',
    fingerprint: 'fp-1',
    incomplete: false,
    asset: asset(1, 2, 3),
    at: 10,
    ...overrides,
  };
}

async function within<Session extends { close(): Promise<void> }>(
  open: (scope: string) => Promise<Session>,
  scope: string,
  run: (session: Session) => Promise<void>,
): Promise<void> {
  const session = await open(scope);
  try {
    await run(session);
  } finally {
    await session.close();
  }
}

export function definePagePreviewReaderContract(
  open: (scope: string) => Promise<PagePreviewReaderSession>,
): void {
  describe('PagePreviewReader contract', () => {
    it('lists nothing for a file without page previews', async () => {
      await within(open, 'reader-empty', async ({ reader }) => {
        expect(await reader.list(workspaceId('reader-empty'))).toEqual([]);
      });
    });

    it('lists a stored record with its fixed preset and size', async () => {
      await within(open, 'reader-list', async ({ reader, seed }) => {
        const id = workspaceId('reader-list');
        const stored = await seed(seedInput({ workspaceId: id, incomplete: true }));
        expect(stored).toMatchObject({
          workspaceId: id,
          pageId: 'page-1',
          preset: 'page-card-v1',
          fingerprint: 'fp-1',
          width: 720,
          height: 450,
          incomplete: true,
          renderedAt: 10,
        });
        expect(await reader.list(id)).toEqual([stored]);
        expect(await reader.list(workspaceId('reader-list-other'))).toEqual([]);
      });
    });

    it('reads back the stored bytes by reference', async () => {
      await within(open, 'reader-asset', async ({ reader, seed }) => {
        const id = workspaceId('reader-asset');
        const stored = await seed(seedInput({ workspaceId: id, asset: asset(9, 8, 7) }));
        const read = await reader.readAsset(stored.reference);
        expect(read?.mimeType).toBe('image/jpeg');
        expect(Array.from(read?.bytes ?? [])).toEqual([9, 8, 7]);
        expect(await reader.readAsset('unknown-reference')).toBeNull();
      });
    });

    it('reports the file whose page records changed', async () => {
      await within(open, 'reader-subscribe', async ({ reader, seed }) => {
        const id = workspaceId('reader-subscribe');
        const seen: WorkspaceId[] = [];
        const stop = reader.subscribe((changed) => seen.push(changed));
        await seed(seedInput({ workspaceId: id }));
        stop();
        expect(seen).toContain(id);
        const before = seen.length;
        await seed(seedInput({ workspaceId: id, fingerprint: 'fp-2' }));
        expect(seen).toHaveLength(before);
      });
    });
  });
}

export function definePagePreviewWriterContract(
  open: (scope: string) => Promise<PagePreviewWriterSession>,
): void {
  describe('PagePreviewWriter contract', () => {
    it('replaces a record only when its fingerprint is still the expected one', async () => {
      await within(open, 'writer-cas', async ({ repository }) => {
        const id = workspaceId('writer-cas');
        const first = await repository.commit({
          ...seedInput({ workspaceId: id }),
          expected: null,
        });
        expect(first?.fingerprint).toBe('fp-1');

        const stale = await repository.commit({
          ...seedInput({ workspaceId: id, fingerprint: 'fp-x', asset: asset(5) }),
          expected: null,
        });
        expect(stale).toBeNull();
        expect(await repository.list(id)).toEqual([first]);

        const second = await repository.commit({
          ...seedInput({ workspaceId: id, fingerprint: 'fp-2', asset: asset(4), at: 20 }),
          expected: 'fp-1',
        });
        expect(second).toMatchObject({ fingerprint: 'fp-2', renderedAt: 20 });
        expect(await repository.list(id)).toEqual([second]);
        expect(await repository.readAsset(first!.reference)).toBeNull();
        expect(Array.from((await repository.readAsset(second!.reference))?.bytes ?? [])).toEqual([4]);
      });
    });

    it('keeps the winner\'s bytes when two commits of one fingerprint race', async () => {
      await within(open, 'writer-race', async ({ repository }) => {
        const id = workspaceId('writer-race');
        const [left, right] = await Promise.all([
          repository.commit({
            ...seedInput({ workspaceId: id, asset: asset(1), incomplete: false }),
            expected: null,
          }),
          repository.commit({
            ...seedInput({ workspaceId: id, asset: asset(2), incomplete: true }),
            expected: null,
          }),
        ]);
        const winner = left ?? right;
        expect([left, right].filter(Boolean)).toHaveLength(1);
        expect(await repository.list(id)).toEqual([winner]);
        const bytes = Array.from((await repository.readAsset(winner!.reference))?.bytes ?? []);
        expect(bytes).toEqual(winner!.incomplete ? [2] : [1]);
      });
    });

    it('keeps records of different pages side by side', async () => {
      await within(open, 'writer-pages', async ({ repository }) => {
        const id = workspaceId('writer-pages');
        const a = await repository.commit({ ...seedInput({ workspaceId: id }), expected: null });
        const b = await repository.commit({
          ...seedInput({ workspaceId: id, pageId: 'page-2', fingerprint: 'fp-b' }),
          expected: null,
        });
        const listed = [...(await repository.list(id))].sort((l, r) =>
          l.pageId.localeCompare(r.pageId),
        );
        expect(listed).toEqual([a, b]);
      });
    });

    it('retain deletes the records and pictures of every page not listed', async () => {
      await within(open, 'writer-retain', async ({ repository }) => {
        const id = workspaceId('writer-retain');
        const kept = await repository.commit({ ...seedInput({ workspaceId: id }), expected: null });
        const gone = await repository.commit({
          ...seedInput({ workspaceId: id, pageId: 'page-2', fingerprint: 'fp-b' }),
          expected: null,
        });
        await repository.retain(id, ['page-1']);
        expect(await repository.list(id)).toEqual([kept]);
        expect(await repository.readAsset(gone!.reference)).toBeNull();
        expect(await repository.readAsset(kept!.reference)).not.toBeNull();
      });
    });

    it('remove deletes one page\'s record and picture and keeps the others', async () => {
      await within(open, 'writer-remove', async ({ repository }) => {
        const id = workspaceId('writer-remove');
        const kept = await repository.commit({ ...seedInput({ workspaceId: id }), expected: null });
        const gone = await repository.commit({
          ...seedInput({ workspaceId: id, pageId: 'page-2', fingerprint: 'fp-b' }),
          expected: null,
        });
        await repository.remove(id, 'page-2');
        expect(await repository.list(id)).toEqual([kept]);
        expect(await repository.readAsset(gone!.reference)).toBeNull();
        expect(await repository.readAsset(kept!.reference)).not.toBeNull();
        // A page without a record is left as it is.
        await repository.remove(id, 'page-3');
        expect(await repository.list(id)).toEqual([kept]);
      });
    });

    it('refuses an asset that is not JPEG bytes', async () => {
      await within(open, 'writer-invalid', async ({ repository }) => {
        await expect(
          repository.commit({
            ...seedInput({ workspaceId: workspaceId('writer-invalid') }),
            asset: { bytes: 'nope', mimeType: 'image/jpeg' } as never,
            expected: null,
          }),
        ).rejects.toThrow(TypeError);
        await expect(
          repository.commit({
            ...seedInput({ workspaceId: workspaceId('writer-invalid') }),
            asset: { bytes: new Uint8Array(WORKSPACE_PREVIEW_MAX_ASSET_BYTES + 1), mimeType: 'image/jpeg' },
            expected: null,
          }),
        ).rejects.toThrow(RangeError);
        expect(await repository.list(workspaceId('writer-invalid'))).toEqual([]);
      });
    });
  });
}
