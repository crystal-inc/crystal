import { afterEach, describe, expect, it, vi } from 'vitest';
import { unpack } from '@repo/crystal-format';
import { save as hostSave } from '../../_setup/clientHost';
import { exportCrystalWorkspace } from '@/features/crystal-file/exportCrystal';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { localLibraryFixture } from '../workspace-runtime/_library';
afterEach(() => {
  hostSave.mockClear();
  vi.restoreAllMocks();
});
describe('exportCrystalWorkspace', () => {
  it('never seeds or substitutes another store for a missing local document', async () => {
    const lib = localLibraryFixture();
    const documents = createWorkspaceDocumentService({
      localLibrary: lib.host,
    });
    await expect(
      exportCrystalWorkspace(
        { ...lib.ref, workspaceId: 'missing' },
        'Missing',
        documents,
      ),
    ).rejects.toThrow();
    expect(lib.journal.append).not.toHaveBeenCalled();
    expect(hostSave).not.toHaveBeenCalled();
  });
  it('exports reopened native content after the durable barrier', async () => {
    const lib = localLibraryFixture();
    const documents = createWorkspaceDocumentService({
      localLibrary: lib.host,
    });
    const seed = await documents.open(lib.ref, new AbortController().signal);
    seed.doc.renamePage(seed.doc.getPages()[0]!.id, 'Persisted page');
    await seed.close();
    let text = '';
    hostSave.mockImplementationOnce(async (bytes) => {
      if (!(bytes instanceof Uint8Array)) throw new Error('Expected bytes');
      const parsed = unpack(bytes);
      if (!parsed.ok) throw new Error('Invalid export');
      text = parsed.bundle.text;
      return 'saved';
    });
    expect(await exportCrystalWorkspace(lib.ref, 'Local', documents)).toBe(
      'saved',
    );
    expect(text).toContain('Persisted page');
    expect(hostSave).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      'Local.crystal',
      'application/zip',
    );
  });
});
