import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceWriteError } from '@repo/workspace/persistence';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getWorkspaceEditAuthority } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { LocalWorkspaceRuntime } from '@/features/workspace-runtime/LocalWorkspaceRuntime';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { localLibraryFixture } from '../workspace-runtime/_library';

let current: WorkspaceDoc | undefined;
async function mountedDocument(): Promise<WorkspaceDoc> {
  return waitFor(() => {
    if (!current) throw Error('The editor document observer is not mounted');
    return current;
  });
}
const cleanups: (() => Promise<void>)[] = [];
function Editor() {
  const doc = useWorkspaceDoc();
  useMountEffect(() => {
    current = doc;
  });
  return (
    <button
      onClick={() => doc.renamePage(doc.getPages()[0]!.id, 'Retained edit')}
    >
      Edit file
    </button>
  );
}
afterEach(async () => {
  cleanup();
  clearAllToasts();
  vi.restoreAllMocks();
  current = undefined;
  for (const release of cleanups.splice(0)) await release();
});
it('disk_full_pauses_authoring and offers retry while keeping coherent pending state', async () => {
  const lib = localLibraryFixture();
  let full = false;
  const append = lib.journal.append;
  lib.journal.append = async (input) => {
    if (full) throw new WorkspaceWriteError('not-committed', 'DISK_FULL');
    return append(input);
  };
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  cleanups.push(async () => {
    full = false;
    await service.flush();
  });
  render(
    <LocalWorkspaceRuntime reference={lib.ref} service={service}>
      <Editor />
    </LocalWorkspaceRuntime>,
  );
  await screen.findByRole('button', { name: 'Edit file' });
  const doc = await mountedDocument();
  await doc.flushPersistence();
  full = true;
  fireEvent.click(screen.getByRole('button', { name: 'Edit file' }));
  await screen.findByText('Your disk is full.');
  expect(getWorkspaceEditAuthority(doc)!.getSnapshot().status).toBe('view');
  expect(doc.getPages()[0]!.name).toBe('Retained edit');
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  full = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry storage' }));
  await waitFor(() =>
    expect(screen.queryByText('Your disk is full.')).toBeNull(),
  );
  expect(getWorkspaceEditAuthority(doc)!.getSnapshot().status).toBe('edit');
});
it('ordinary_edit_has_no_save_control or saving status', async () => {
  const lib = localLibraryFixture();
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  cleanups.push(() => service.flush());
  render(
    <LocalWorkspaceRuntime reference={lib.ref} service={service}>
      <Editor />
    </LocalWorkspaceRuntime>,
  );
  await screen.findByRole('button', { name: 'Edit file' });
  const doc = await mountedDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Edit file' }));
  await doc.flushPersistence();
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  expect(screen.queryByText(/saving|saved/i)).toBeNull();
});
