import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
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
function renderButton(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const fake = createFakeWorkspaceCatalog();
  const context: WorkspaceCatalogContextValue = {
    catalog: fake.catalog,
    identity: { userId: fakeUserId },
    queryOptions: {
      networkMode: 'always',
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      retry: false,
    },
    mutationOptions: { networkMode: 'always', retry: false },
  };
  return render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceCatalogContext value={{ status: 'ready', value: context }}>
        {ui}
      </WorkspaceCatalogContext>
    </QueryClientProvider>,
  );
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
    // No warning summary, no manual "Open workspace" gate.
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows a warning summary and waits for the user before navigating', async () => {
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

    // The summary appears with the count + the warning list...
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Imported with 1 warning');
    expect(status.textContent).toContain('Page was truncated.');
    // ...and navigation has NOT happened yet — the user must see the warnings.
    expect(onImported).not.toHaveBeenCalled();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open workspace' }));
    expect(onImported).toHaveBeenCalledWith(expect.any(String));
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
    const title = within(dialog).getByText('Import from website', {
      selector: 'span',
    });
    const surface = title.closest('.relative');
    if (!surface) throw new Error('Import dialog did not render its surface');

    expect(surface.classList.contains('w-[440px]')).toBe(true);
    expect(surface.classList.contains('max-w-[calc(100vw-2rem)]')).toBe(true);
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });
});
