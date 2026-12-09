import { expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createLocalDocumentRecovery,
  decodeLocalDocumentRecovery,
} from '@/features/local-library/localDocumentRecovery';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { localLibraryFixture } from '../workspace-runtime/_library';
it('captures every canonical root and exact resource bytes even while the disk is unavailable', async () => {
  const lib = localLibraryFixture();
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  const opened = await service.open(lib.ref, new AbortController().signal);
  opened.doc.addFont({
    id: 'font',
    family: 'Typeface',
    weight: 400,
    italic: false,
    bytes: new Uint8Array([0, 255, 3]),
  });
  opened.doc.addImage('image', new Uint8Array([9, 0, 255]));
  opened.doc.ydoc
    .getMap('future-plugin-root')
    .set('private', new Uint8Array([8, 0, 7]));
  const before = Y.encodeStateAsUpdate(opened.doc.ydoc);
  const { bytes: container } = await createLocalDocumentRecovery(
    opened.doc,
    lib.ref,
  );
  const decoded = await decodeLocalDocumentRecovery(container);
  expect(decoded.update).toEqual(before);
  expect(decoded.reference).toEqual(lib.ref);
  const corrupt = container.slice();
  corrupt[corrupt.length - 1] ^= 255;
  await expect(decodeLocalDocumentRecovery(corrupt)).rejects.toThrow();
  await opened.close();
  await service.flush();
});
