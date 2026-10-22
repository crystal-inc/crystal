import { expect, it } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';
import {
  createPendingLocalRecovery,
  decodePendingLocalRecovery,
} from '@/features/local-library/pendingLocalRecovery';
it('round-trips canonical pending sections and rejects any damaged resource body', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uint8Array({ minLength: 1, maxLength: 4096 }),
      async (body) => {
        const source = new Y.Doc();
        source.getMap('images').set('exact', body);
        source.getMap('plugins').set('private', 'kept');
        const update = Y.encodeStateAsUpdate(source);
        const bytes = await createPendingLocalRecovery([
          {
            kind: 'document',
            accountId: 'account',
            libraryId: 'library',
            workspaceId: 'document',
            update,
          },
        ]);
        const [decoded] = await decodePendingLocalRecovery(bytes);
        expect(decoded!.update).toEqual(update);
        const reopened = new Y.Doc();
        Y.applyUpdate(reopened, decoded!.update);
        expect(reopened.getMap('images').get('exact')).toEqual(body);
        expect(reopened.getMap('plugins').get('private')).toBe('kept');
        const corrupt = bytes.slice();
        corrupt[corrupt.length - 1] ^= 1;
        await expect(decodePendingLocalRecovery(corrupt)).rejects.toThrow();
        await expect(
          decodePendingLocalRecovery(bytes.slice(0, -1)),
        ).rejects.toThrow();
        source.destroy();
        reopened.destroy();
      },
    ),
    { numRuns: 30 },
  );
});
