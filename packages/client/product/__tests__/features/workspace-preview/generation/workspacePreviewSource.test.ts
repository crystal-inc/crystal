import { describe, expect, it, vi } from 'vitest';
import { createWorkspacePreviewSource } from '@/features/workspace-preview/generation/workspacePreviewSource';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { localLibraryFixture } from '../../workspace-runtime/_library';
describe('workspace preview source', () => {
  it('counts the checkpoint and updates on an older shell, releasing the reader', async () => {
    const lib = localLibraryFixture();
    vi.mocked(lib.journal.load).mockResolvedValueOnce({
      checkpoint: new Uint8Array(10),
      updates: [new Uint8Array(2), new Uint8Array(5)],
      sequence: '3',
    });
    const documents = createWorkspaceDocumentService({
      localLibrary: lib.host,
    });
    expect(await documents.storedDocumentBytes!(lib.ref)).toBe(17);
    expect(lib.close).toHaveBeenCalledOnce();
    expect(lib.journal.append).not.toHaveBeenCalled();
  });

  it('checks a large journal without opening an editor or changing its contents', async () => {
    const lib = localLibraryFixture();
    const documents = createWorkspaceDocumentService({
      localLibrary: lib.host,
    });
    const open = vi.spyOn(documents, 'open');
    const size = vi
      .spyOn(documents, 'storedDocumentBytes')
      .mockResolvedValue(153463953);
    const source = createWorkspacePreviewSource(documents);
    expect(await source.canRepair!(lib.ref)).toBe(false);
    size.mockResolvedValue(864335);
    expect(await source.canRepair!(lib.ref)).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(lib.journal.append).not.toHaveBeenCalled();
  });

  it('never seeds a missing document and waits for pending bytes of an existing document', async () => {
    const lib = localLibraryFixture(),
      documents = createWorkspaceDocumentService({ localLibrary: lib.host });
    await expect(
      createWorkspacePreviewSource(documents).open({
        ...lib.ref,
        workspaceId: 'missing',
      }),
    ).rejects.toThrow();
    expect(lib.journal.append).not.toHaveBeenCalled();
    expect(lib.close).toHaveBeenCalledOnce();

    const editor = await documents.open(lib.ref, new AbortController().signal);
    await editor.doc.flushPersistence();
    const original = vi.mocked(lib.journal.append).getMockImplementation();
    if (!original) throw new Error('Fixture append is missing');
    let release!: () => void;
    lib.journal.append = vi.fn(async (input) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return original(input);
    });
    editor.doc.renamePage(editor.doc.getPages()[0]!.id, 'Ready for preview');
    const source = createWorkspacePreviewSource(documents);
    let settled = false;
    const pending = source.open(lib.ref).then((value) => {
      settled = true;
      return value;
    });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(settled).toBe(false);
    release();
    const opened = await pending;
    expect(opened.doc.getUserPages()[0]?.name).toBe('Ready for preview');
    await opened.close();
    expect(lib.close).toHaveBeenCalledOnce();
    lib.journal.append = original;
    await editor.close();
    expect(lib.close).toHaveBeenCalledTimes(2);
  });
});
