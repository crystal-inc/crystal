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
    { onClick: () => doc.renamePage(doc.getPages()[0]!.id, 'Edited locally') },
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

it('opens an editable local file through the real close barrier in StrictMode without entering shutdown', async () => {
  const { invoke } = await openLocalFile();
  expect(screen.queryByText('Finishing local changes…')).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith(
    'local_close_complete',
    expect.anything(),
  );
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
    expect(await screen.findByRole('alert')).toBeTruthy();
    if (failure === 'storage') {
      expect(screen.getByText('Your disk is full.')).toBeTruthy();
      expect(complete).not.toHaveBeenCalled();
    }
    expect(screen.queryByText('Finishing local changes…')).toBeNull();
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(
        'local_close_cancel',
        expect.anything(),
      ),
    );
    append.mockRestore();
    await userEvent.click(
      screen.getByRole('button', { name: 'Retry storage' }),
    );
    expect(
      await screen.findByRole('button', { name: 'Edit local file' }),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  },
);
