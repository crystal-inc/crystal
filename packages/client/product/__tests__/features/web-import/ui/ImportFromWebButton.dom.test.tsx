import { FullProductAccess } from '@test/features/product-access/_fullProductAccess';
import { hostedCreatedWorkspaceFixture } from '../../workspace-catalog/_hostedCreatedWorkspace';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { RouterProvider } from '@/navigation/RouterProvider';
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
import {
  ImportFromWebButton,
  type WebImportTriggerProps,
} from '@/features/web-import/ui/ImportFromWebButton';
import { sampleTree } from '@repo/workspace/web-import/testing';
import * as platform from '@/platform';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocumentsProvider } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { fakeDocuments } from '../../import-jobs/_fakeDocuments';
import { importJob } from '@/features/import-jobs/core/importJobs';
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
const tracked = vi.hoisted(() => [] as { type?: string; status?: string }[]);
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  canCollectProduct: () => true,
  trackProduct: (data: { type?: string }) => tracked.push(data),
}));
const succeeded = () =>
  tracked.filter(
    (data) => data.type === 'output' && data.status === 'succeeded',
  );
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

function Trigger(props: WebImportTriggerProps) {
  return (
    <button type='button' {...props}>
      Import from website
    </button>
  );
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
            <WorkspaceDocumentsProvider service={fakeDocuments}>
              {ui}
            </WorkspaceDocumentsProvider>
          </WorkspaceCatalogContext>
        </QueryClientProvider>
      </RouterProvider>
    </FullProductAccess>,
  );
  return { ...view, queryClient };
}

beforeEach(() => {
  tracked.length = 0;
  renderWebLayers.mockReset();
});

describe('ImportFromWebButton', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
  });

  it('opens the new file at once and fills it once the page is captured', async () => {
    let finish!: (capture: CaptureResult) => void;
    renderWebLayers.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const onImported = vi.fn();
    renderButton(
      <ImportFromWebButton
        onImported={onImported}
        location={importLocation}
        Trigger={Trigger}
      />,
    );
    const user = await openModal();
    const dialog = screen.getByRole('dialog', { name: 'Import from website' });
    const importButton = within(dialog).getByRole<HTMLButtonElement>('button', {
      name: 'Import',
    });
    const surface =
      dialog.closest('.dashboard-surface') ??
      dialog.querySelector('.dashboard-surface');
    expect(surface?.classList.contains('max-w-[calc(100vw-32px)]')).toBe(true);
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(importButton.disabled).toBe(true);
    await user.type(
      within(dialog).getByLabelText('Website URL'),
      'https://example.com',
    );
    expect(importButton.disabled).toBe(false);
    await user.click(importButton);

    // The file opens before the page is captured.
    await waitFor(() =>
      expect(onImported).toHaveBeenCalledWith(expect.any(String)),
    );
    const workspaceId = onImported.mock.calls[0]![0] as string;
    expect(importJob(workspaceId)?.status).toBe('importing');
    // An open file is not yet an import that succeeded.
    expect(succeeded()).toEqual([]);

    finish(
      captureResult(sampleTree, [
        {
          code: 'PAGE_TRUNCATED',
          severity: 'warning',
          message: 'Page was truncated.',
        },
      ]),
    );
    await waitFor(() => expect(importJob(workspaceId)).toBeUndefined());
    expect(succeeded()).toHaveLength(1);
    // Warnings are never shown for a web import.
    expect(screen.queryByText('Page was truncated.')).toBeNull();
    const doc = await WorkspaceDoc.open({ workspaceId });
    try {
      expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBeGreaterThan(
        1,
      );
    } finally {
      await doc.destroy();
    }
  });

  it('captures on the device when it can, even where the server captures too', async () => {
    const capturePage = vi.fn(async () => ({
      ok: true as const,
      layerTree: sampleTree,
      warnings: [],
    }));
    const host = platform.getClientHost();
    const hostSpy = vi.spyOn(platform, 'getClientHost').mockReturnValue({
      ...host,
      browser: { ...host.browser, capturePage } as never,
    });
    const onImported = vi.fn();
    renderButton(
      <ImportFromWebButton
        onImported={onImported}
        location={importLocation}
        Trigger={Trigger}
      />,
    );
    await typeAndImport('https://example.com');

    await waitFor(() =>
      expect(onImported).toHaveBeenCalledWith(expect.any(String)),
    );
    const workspaceId = onImported.mock.calls[0]![0] as string;
    await waitFor(() => expect(importJob(workspaceId)).toBeUndefined());
    expect(capturePage).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://example.com' }),
    );
    expect(renderWebLayers).not.toHaveBeenCalled();
    hostSpy.mockRestore();
  });

  it('keeps the opened file when the capture fails, ready to retry', async () => {
    renderWebLayers.mockRejectedValue(new ORPCError('UNSAFE_URL'));
    const onImported = vi.fn();
    renderButton(
      <ImportFromWebButton
        onImported={onImported}
        location={importLocation}
        Trigger={Trigger}
      />,
    );
    await typeAndImport('https://blocked.example');

    await waitFor(() =>
      expect(onImported).toHaveBeenCalledWith(expect.any(String)),
    );
    const workspaceId = onImported.mock.calls[0]![0] as string;
    await waitFor(() => expect(importJob(workspaceId)?.status).toBe('failed'));
  });
});

it('V2 web import creates its file on the original scoped API before any capture', async () => {
  const fixture = hostedCreatedWorkspaceFixture(
    signedInProductAuth().session,
    importLocation,
  );
  const calls = vi.fn();
  const view = renderButton(
    <ImportFromWebButton
      location={importLocation}
      onImported={calls}
      Trigger={Trigger}
    />,
    fixture.runtime,
  );
  try {
    await typeAndImport('https://example.com');
    // This fixture deliberately denies an unannounced child ID: the refused
    // create surfaces in the dialog, and nothing is captured without a file.
    await screen.findByRole('alert');
    const create = fixture.requests.filter(
      (r) => new URL(r.url).pathname === '/rpc/catalog/workspaces/create',
    );
    expect(create).toHaveLength(1);
    expect(create[0]?.headers.get('x-crystal-csrf')).toBe('test-csrf-proof');
    expect(create[0]?.credentials).toBe('include');
    expect(
      fixture.requests.filter(
        (r) => new URL(r.url).pathname === '/rpc/capture/renderWebLayers',
      ),
    ).toHaveLength(0);
    expect(renderWebLayers).not.toHaveBeenCalled();
    expect(calls).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    view.queryClient.clear();
    fixture.destroy();
    vi.unstubAllGlobals();
  }
});
