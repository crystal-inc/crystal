import { describe, expect, it, vi } from 'vitest';
import { createWorkspacePreviewSource } from '@/features/workspace-preview/generation/workspacePreviewSource';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { localLibraryFixture } from '../../workspace-runtime/_library';
describe('workspace preview source', () => {
  it('never seeds a missing native document', async () => {
    const lib = localLibraryFixture(),
      documents = createWorkspaceDocumentService({ localLibrary: lib.host });
    await expect(
      createWorkspacePreviewSource(documents).open({
        ...lib.ref,
        workspaceId: 'missing',
      }),
    ).rejects.toThrow();
    expect(lib.journal.append).not.toHaveBeenCalled();
  });
  it('waits for pending document bytes and closes its service borrower', async () => {
    const lib = localLibraryFixture(),
      documents = createWorkspaceDocumentService({ localLibrary: lib.host });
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
    lib.journal.append = original;
    await editor.close();
    expect(lib.close).toHaveBeenCalledOnce();
  });
});
