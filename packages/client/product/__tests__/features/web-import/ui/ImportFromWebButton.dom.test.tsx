import { FullProductAccess } from '@test/features/product-access/_fullProductAccess';
import { hostedCreatedWorkspaceFixture } from '../../workspace-catalog/_hostedCreatedWorkspace';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { RouterProvider } from '@/navigation/RouterProvider';
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  cleanup,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ORPCError } from '@orpc/client';
import type { CaptureResult, WebImportLayerTree } from '@repo/api-contracts';
import { ImportFromWebButton } from '@/features/web-import/ui/ImportFromWebButton';
import { sampleTree } from '@repo/workspace/web-import/testing';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';

/** Imports land in a project like any other workspace. */
const importLocation = {
  kind: 'project',
  teamId: fakeTeamId,
  projectId: fakeProjectId,
} as const;

// Mock ONLY the network I/O boundary (`renderWebLayers`). The real
// `importWebPage` orchestration (convert → open WorkspaceDoc via
// fake-indexeddb → insert) runs end-to-end, and the real `captureErrorMessage`
// keeps mapping coded errors to friendly text.
const renderWebLayers = vi.fn();
vi.mock('@/features/web-import/api/captureClient', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/features/web-import/api/captureClient')
    >();
  return {
    ...actual,
    renderWebLayers: (url: string, width?: number) =>
      renderWebLayers(url, width),
  };
});

function captureResult(
  layerTree: WebImportLayerTree,
  warnings: CaptureResult['warnings'] = [],
): CaptureResult {
  return {
    layerTree,
    warnings,
    metrics: { captureMs: 10, viewportWidth: 1440 },
  };
}

async function openModal() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Import from website' }));
  return user;
}

async function typeAndImport(url: string) {
  const user = await openModal();
  await user.type(screen.getByLabelText('Website URL'), url);
  await user.click(screen.getByRole('button', { name: 'Import' }));
  return user;
}

/** Render the button inside a fresh QueryClient (mutations don't retry, so an error surfaces at once). */
function renderButton(
  ui: React.ReactElement,
  hosted?: ReturnType<typeof hostedCreatedWorkspaceFixture>['runtime'],
  retry: number | false = false,
) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const fake = createFakeWorkspaceCatalog();
  const context: WorkspaceCatalogContextValue = {
    catalog: fake.catalog,
    hosted,
    identity: { userId: fakeUserId },
    queryOptions: {
      networkMode: 'always',
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      retry: false,
    },
    mutationOptions: { networkMode: 'always', retry },
  };
  const view = render(
    <FullProductAccess>
      <RouterProvider>
        <QueryClientProvider client={queryClient}>
          <WorkspaceCatalogContext value={{ status: 'ready', value: context }}>
            {ui}
          </WorkspaceCatalogContext>
        </QueryClientProvider>
      </RouterProvider>
    </FullProductAccess>,
  );
  return { ...view, queryClient };
}

describe('ImportFromWebButton', () => {
  beforeEach(() => {
    renderWebLayers.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
  });

  it('navigates immediately on a clean import (no warnings)', async () => {
    renderWebLayers.mockResolvedValue(captureResult(sampleTree));
    const onImported = vi.fn();

    renderButton(
      <ImportFromWebButton onImported={onImported} location={importLocation} />,
    );
    await typeAndImport('https://example.com');

    await waitFor(() =>
      expect(onImported).toHaveBeenCalledWith(expect.any(String)),
    );
    expect(renderWebLayers).toHaveBeenCalledWith(
      'https://example.com',
      undefined,
    );
    // No warning summary, no manual "Open file" gate.
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says details may differ, without the warnings, and waits before navigating', async () => {
    renderWebLayers.mockResolvedValue(
      captureResult(sampleTree, [
        {
          code: 'PAGE_TRUNCATED',
          severity: 'warning',
          message: 'Page was truncated.',
        },
      ]),
    );
    const onImported = vi.fn();

    renderButton(
      <ImportFromWebButton onImported={onImported} location={importLocation} />,
    );
    await typeAndImport('https://example.com');

    const status = await screen.findByRole('status');
    expect(status.textContent).toBe(
      'Imported. A few details may look a little different from the original.',
    );
    expect(onImported).not.toHaveBeenCalled();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open file' }));
    expect(onImported).toHaveBeenCalledWith(expect.any(String));
  });

  it('lets the user cancel an import in flight, which then never opens', async () => {
    let finish!: (capture: ReturnType<typeof captureResult>) => void;
    renderWebLayers.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const onImported = vi.fn();
    renderButton(
      <ImportFromWebButton onImported={onImported} location={importLocation} />,
    );
    await typeAndImport('https://example.com');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    finish(captureResult(sampleTree));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onImported).not.toHaveBeenCalled();
  });

  it('shows a friendly message for a coded oRPC error', async () => {
    renderWebLayers.mockRejectedValue(new ORPCError('UNSAFE_URL'));
    const onImported = vi.fn();

    renderButton(
      <ImportFromWebButton onImported={onImported} location={importLocation} />,
    );
    await typeAndImport('https://blocked.example');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      "That URL can't be imported (blocked for safety).",
    );
    expect(onImported).not.toHaveBeenCalled();
  });

  it('disables the Import button until a URL is entered', async () => {
    renderButton(
      <ImportFromWebButton onImported={vi.fn()} location={importLocation} />,
    );
    await openModal();
    const button = screen.getByRole('button', { name: 'Import' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps the modal and its dismissal controls within a narrow viewport gutter', async () => {
    renderButton(
      <ImportFromWebButton onImported={vi.fn()} location={importLocation} />,
    );
    await openModal();

    const dialog = screen.getByRole('dialog', {
      name: 'Import from website',
    });
    const surface =
      dialog.closest('.dashboard-surface') ??
      dialog.querySelector('.dashboard-surface');
    if (!surface) throw new Error('Import dialog did not render its surface');

    expect(surface.classList.contains('max-w-[calc(100vw-32px)]')).toBe(true);
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });
});

it.each([
  'current',
  'retired during render',
  'unmounted during render',
] as const)(
  'V2 web capture stays on its original scoped API and producer: %s',
  async (state) => {
    const fixture = hostedCreatedWorkspaceFixture(
      signedInProductAuth().session,
      importLocation,
    );
    let finish!: (result: CaptureResult) => void;
    fixture.respondToCapture(
      'https://example.com',
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const calls = vi.fn();
    const view = renderButton(
      <ImportFromWebButton location={importLocation} onImported={calls} />,
      fixture.runtime,
    );
    try {
      await typeAndImport('https://example.com');
      await waitFor(() =>
        expect(
          fixture.requests.filter(
            (r) => new URL(r.url).pathname === '/rpc/capture/renderWebLayers',
          ),
        ).toHaveLength(1),
      );
      expect(renderWebLayers).not.toHaveBeenCalled();
      const capture = fixture.requests.find(
        (r) => new URL(r.url).pathname === '/rpc/capture/renderWebLayers',
      );
      expect(capture?.headers.get('x-crystal-csrf')).toBe('test-csrf-proof');
      expect(capture?.credentials).toBe('include');
      if (state === 'retired during render') fixture.runtime.scope.destroy();
      if (state === 'unmounted during render') view.unmount();
      finish(captureResult(sampleTree));
      await waitFor(() =>
        expect(
          view.queryClient.getMutationCache().getAll().at(-1)?.state.status,
        ).toBe('error'),
      );
      if (state === 'current') {
        // This fixture deliberately denies an unannounced child ID: reaching actual scoped metadata creation
        // proves capture completion stayed on the original producer, without fabricating a successful receipt.
        await screen.findByRole('alert');
        expect(
          fixture.requests.filter(
            (r) => new URL(r.url).pathname === '/rpc/catalog/workspaces/create',
          ),
        ).toHaveLength(1);
      } else {
        expect(
          fixture.requests.filter(
            (r) => new URL(r.url).pathname === '/rpc/catalog/workspaces/create',
          ),
        ).toHaveLength(0);
      }
      expect(calls).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      view.queryClient.clear();
      fixture.destroy();
      vi.unstubAllGlobals();
    }
  },
);

it('held hosted web capture cannot register after the committed external permission/refetch gate disables its owner', async () => {
  const fixture = hostedCreatedWorkspaceFixture(
    signedInProductAuth().session,
    importLocation,
  );
  let finish!: (result: CaptureResult) => void;
  fixture.respondToCapture(
    'https://example.com',
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  function Owner() {
    const [disabled, setDisabled] = useState(false);
    return (
      <>
        <button onClick={() => setDisabled((value) => !value)}>
          {disabled ? 'Resume parent authority' : 'Pause parent authority'}
        </button>
        <ImportFromWebButton
          location={importLocation}
          onImported={vi.fn()}
          disabled={disabled}
        />
      </>
    );
  }
  const view = renderButton(<Owner />, fixture.runtime, 3);
  try {
    await typeAndImport('https://example.com');
    await waitFor(() =>
      expect(
        fixture.requests.filter(
          (r) => new URL(r.url).pathname === '/rpc/capture/renderWebLayers',
        ),
      ).toHaveLength(1),
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Pause parent authority',
        hidden: true,
      }),
    );
    expect(
      screen
        .getByRole('button', { name: 'Import from website', hidden: true })
        .hasAttribute('disabled'),
    ).toBe(true);
    finish(captureResult(sampleTree));
    await waitFor(() =>
      expect(
        view.queryClient.getMutationCache().getAll().at(-1)?.state.status,
      ).toBe('error'),
    );
    expect(
      fixture.requests.filter(
        (r) => new URL(r.url).pathname === '/rpc/catalog/workspaces/create',
      ),
    ).toHaveLength(0);
    expect(
      fixture.requests.filter(
        (r) => new URL(r.url).pathname === '/rpc/capture/renderWebLayers',
      ),
    ).toHaveLength(1);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Resume parent authority',
        hidden: true,
      }),
    );
    expect(
      screen
        .getByRole('button', { name: 'Import from website', hidden: true })
        .hasAttribute('disabled'),
    ).toBe(false);
    expect(
      view.queryClient.getMutationCache().getAll().at(-1)?.state.status,
    ).toBe('error');
    expect(
      fixture.requests.filter(
        (r) => new URL(r.url).pathname === '/rpc/catalog/workspaces/create',
      ),
    ).toHaveLength(0);
  } finally {
    view.unmount();
    view.queryClient.clear();
    fixture.destroy();
    vi.unstubAllGlobals();
  }
});
