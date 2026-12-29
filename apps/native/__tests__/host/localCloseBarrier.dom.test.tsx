import 'fake-indexeddb/auto';
import '../../../../packages/client/product/__tests__/_setup/clientHost';
import '../../../../packages/client/product/__tests__/_setup/localStorage';
import '../../../../packages/client/product/__tests__/_setup/resizeObserver';
import '../../../../packages/client/product/__tests__/features/onboarding/_existingAccountRpc';
import { createElement, StrictMode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ProductApp } from '@repo/product/ProductApp';
import { WorkspaceDoc } from '@repo/workspace';
import * as platform from '@repo/product/platform';
import { createProductServices } from '../../../../packages/client/product/src/createProductServices';
import { useWorkspaceDoc } from '../../../../packages/client/product/src/features/editor/core/workspace/WorkspaceDocContext';
import { signedInProductAuth } from '../../../../packages/client/product/__tests__/features/auth/_testProductRuntime';
import { localLibraryFixture } from '../../../../packages/client/product/__tests__/features/workspace-runtime/_library';
import { registerLocalCloseBarrier } from '../../src/host/localCloseBarrier';

vi.mock('@/features/workspace-preview/generation/previewRenderer', () => ({
  createWorkspacePreviewRenderer: () => null,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

function LocalEditor() {
  const doc = useWorkspaceDoc();
  return createElement(
    'button',
    {
      onClick: () => {
        const page = doc.getPages()[0]!;
        doc.renamePage(
          page.id,
          page.name === 'Edited locally' ? 'Last edit' : 'Edited locally',
        );
      },
    },
    'Edit local file',
  );
}

async function openLocalFile() {
  const library = localLibraryFixture();
  const host = platform.getClientHost();
  let owner = 0;
  const listeners = new Set<(value: unknown) => void>();
  const complete = vi.fn(async () => {});
  const invoke = vi.fn(async (command: string) => {
    if (command === 'local_close_arm')
      return { owner: String(++owner), pending: null };
    if (command === 'local_close_complete') await complete();
  });
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localLibrary: library.host,
    registerCloseBarrier: (handlers) =>
      registerLocalCloseBarrier(
        {
          invoke,
          listen: async (listener) => {
            listeners.add(listener);
            return () => {
              listeners.delete(listener);
            };
          },
        },
        handlers,
      ),
  });
  const base = signedInProductAuth();
  const auth = {
    ...base,
    access: {
      read: async () => ({
        schemaVersion: 1 as const,
        userId: 'test-user',
        edition: 'free' as const,
        revision: '1',
      }),
    },
  };
  window.history.replaceState(
    null,
    '',
    `/local/libraries/${library.ref.origin.libraryId}/workspaces/same-id`,
  );
  render(
    createElement(
      StrictMode,
      null,
      createElement(ProductApp, {
        composition: {
          screens: { editor: LocalEditor },
          auth,
          createServices: (context) =>
            createProductServices({
              context,
              session: auth.session,
              localLibraryHost: library.host,
            }),
        },
      }),
    ),
  );
  expect(
    await screen.findByRole('button', { name: 'Edit local file' }),
  ).toBeTruthy();
  expect(screen.queryByText('Finishing local changes…')).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith(
    'local_close_complete',
    expect.anything(),
  );
  return {
    library,
    invoke,
    complete,
    requestClose() {
      for (const listener of listeners)
        listener({ owner: String(owner), ticket: 'close' });
    },
  };
}

it('saves an edit queued behind an earlier receipt before allowing quit', async () => {
  const { library, complete, requestClose } = await openLocalFile();
  const workspaceId = library.ref.workspaceId;
  const reopen = async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId,
      // A fresh reader must not borrow the editor's live pooled document.
      storage: {
        ...library.storage.forDocument(workspaceId),
        poolKey: crypto.randomUUID(),
      },
    });
    try {
      return doc.getPages()[0]!.name;
    } finally {
      await doc.destroy();
    }
  };
  const append = library.journal.append.bind(library.journal);
  let releaseReceipt!: () => void;
  let committed = 0;
  const receipt = new Promise<void>((resolve) => {
    releaseReceipt = resolve;
  });
  library.journal.append = async (input) => {
    const result = await append(input);
    if (input.streamId === workspaceId) {
      committed++;
      if (committed === 1) await receipt;
    }
    return result;
  };
  const button = screen.getByRole('button', { name: 'Edit local file' });
  try {
    await userEvent.click(button);
    await waitFor(() => expect(committed).toBe(1));
    await userEvent.click(button);
    // Native has committed everything it has seen, yet the page still owns an edit.
    expect(committed).toBe(1);
    await act(async () => requestClose());
    expect(await screen.findByText('Finishing local changes…')).toBeTruthy();
    expect(complete).not.toHaveBeenCalled();
  } finally {
    await act(async () => releaseReceipt());
  }
  await waitFor(() => expect(complete).toHaveBeenCalledOnce());
  expect(committed).toBeGreaterThan(1);
  expect(await reopen()).toBe('Last edit');
});

it('waits for local storage to finish before completing a real close request', async () => {
  const { library, complete, requestClose } = await openLocalFile();
  let finishWriting!: () => void;
  const writing = new Promise<void>((resolve) => {
    finishWriting = resolve;
  });
  library.close.mockImplementationOnce(() => writing);
  await userEvent.click(
    screen.getByRole('button', { name: 'Edit local file' }),
  );
  await act(async () => {
    requestClose();
  });
  expect(await screen.findByText('Finishing local changes…')).toBeTruthy();
  await waitFor(() => expect(library.close).toHaveBeenCalled());
  expect(complete).not.toHaveBeenCalled();
  await act(async () => {
    finishWriting();
  });
  await waitFor(() => expect(complete).toHaveBeenCalledOnce());
});

it.each(['storage', 'native close'] as const)(
  'keeps the window usable after %s fails and storage is retried',
  async (failure) => {
    const { library, complete, invoke, requestClose } = await openLocalFile();
    const append = vi.spyOn(library.journal, 'append');
    if (failure === 'storage') {
      append.mockRejectedValue(new Error('DISK_FULL'));
      await userEvent.click(
        screen.getByRole('button', { name: 'Edit local file' }),
      );
    } else
      complete.mockRejectedValueOnce(new Error('Local files are still open'));
    await act(async () => {
      requestClose();
    });
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'local_close_cancel',
        expect.anything(),
      ),
    );
    append.mockRestore();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Keep open' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith(
      'local_close_abandon',
      expect.anything(),
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByText('Finishing local changes…')).toBeNull();
    if (failure === 'storage') {
      expect(screen.getByText('Your disk is full.')).toBeTruthy();
      expect(complete).not.toHaveBeenCalled();
    }
    await userEvent.click(
      screen.getByRole('button', { name: 'Retry storage' }),
    );
    expect(
      await screen.findByRole('button', { name: 'Edit local file' }),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  },
);

it('lets a person quit without saving once a refused quit has said why', async () => {
  const { library, complete, invoke, requestClose } = await openLocalFile();
  vi.spyOn(library.journal, 'append').mockRejectedValue(new Error('DISK_FULL'));
  await userEvent.click(
    screen.getByRole('button', { name: 'Edit local file' }),
  );
  // Nobody asked to leave yet, so a failed save alone asks nothing.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(screen.queryByRole('dialog')).toBeNull();

  const refusals = () =>
    invoke.mock.calls.filter(([command]) => command === 'local_close_cancel')
      .length;
  await act(async () => requestClose());
  expect(
    await screen.findByRole('dialog', { name: 'Quit without saving?' }),
  ).toBeTruthy();
  await waitFor(() => expect(refusals()).toBe(1));
  // Asking to quit again tries to save again and never stacks a second question.
  await act(async () => requestClose());
  await waitFor(() => expect(refusals()).toBe(2));
  expect(
    screen.getAllByRole('dialog', { name: 'Quit without saving?' }),
  ).toHaveLength(1);
  expect(invoke).not.toHaveBeenCalledWith(
    'local_close_abandon',
    expect.anything(),
  );

  await userEvent.click(
    screen.getByRole('button', { name: 'Quit without saving' }),
  );
  await waitFor(() =>
    expect(
      invoke.mock.calls.filter(
        ([command]) => command === 'local_close_abandon',
      ),
    ).toHaveLength(1),
  );
  expect(complete).not.toHaveBeenCalled();
});

it('asks nothing when a repeated quit can save after all', async () => {
  const { library, complete, requestClose } = await openLocalFile();
  const append = vi
    .spyOn(library.journal, 'append')
    .mockRejectedValue(new Error('DISK_FULL'));
  await userEvent.click(
    screen.getByRole('button', { name: 'Edit local file' }),
  );
  await act(async () => requestClose());
  await userEvent.click(
    await screen.findByRole('button', { name: 'Keep open' }),
  );
  append.mockRestore();
  await act(async () => requestClose());
  await waitFor(() => expect(complete).toHaveBeenCalledOnce());
  expect(screen.queryByRole('dialog')).toBeNull();
});
