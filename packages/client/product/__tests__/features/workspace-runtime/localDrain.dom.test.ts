import { expect, it, vi } from 'vitest';
import { createWorkspacePreviewSource } from '@/features/workspace-preview/generation/workspacePreviewSource';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { localLibraryFixture } from './_library';

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function heldOpening() {
  const library = localLibraryFixture();
  const documents = createWorkspaceDocumentService({
    localLibrary: library.host,
  });
  const reading = deferred();
  const resume = deferred();
  const load = library.journal.load;
  library.journal.load = async (id) => {
    reading.resolve();
    await resume.promise;
    return load(id);
  };
  const page = new AbortController();
  const opening = documents.open(library.ref, page.signal);
  return {
    library,
    documents,
    reading: reading.promise,
    resume,
    opening,
    page,
  };
}

it('reports a failed opening to its caller without treating it as an unsaved edit', async () => {
  const { documents, reading, resume, opening, page, library } = heldOpening();
  await reading;
  page.abort();
  const drained = documents.flush();
  resume.reject(new Error('Cannot read this file'));
  await expect(opening).rejects.toThrow();
  await expect(drained).resolves.toBeUndefined();
  expect(library.journal.append).not.toHaveBeenCalled();
  expect(library.close).toHaveBeenCalledOnce();
});

it('joins the last release if the editor left during a pending load', async () => {
  const { documents, reading, resume, opening, page, library } = heldOpening();
  const released = deferred();
  const closing = deferred();
  library.close.mockImplementation(async () => {
    closing.resolve();
    await released.promise;
  });
  await reading;
  page.abort();
  const done = vi.fn();
  const drained = documents.flush().then(done);
  resume.resolve();
  await closing.promise;
  try {
    expect(done).not.toHaveBeenCalled();
  } finally {
    released.resolve();
    await expect(opening).rejects.toMatchObject({ name: 'AbortError' });
    await drained;
  }
  expect(done).toHaveBeenCalledOnce();
});

it('flushes a document while its card is being drawn without taking the card’s lease', async () => {
  const library = localLibraryFixture();
  const documents = createWorkspaceDocumentService({
    localLibrary: library.host,
  });
  const picture = await createWorkspacePreviewSource(documents).open(
    library.ref,
  );
  const editor = await documents.open(
    library.ref,
    new AbortController().signal,
  );
  await editor.close();
  try {
    const flush = vi.spyOn(editor.doc, 'flushPersistence');
    flush.mockRejectedValueOnce(new Error('Disk full'));
    await expect(documents.flush()).rejects.toThrow('Disk full');
    await documents.flush();
    expect(flush).toHaveBeenCalledTimes(2);
    expect(library.close).not.toHaveBeenCalled();
  } finally {
    await picture.close();
  }
  expect(library.close).toHaveBeenCalledOnce();
});
