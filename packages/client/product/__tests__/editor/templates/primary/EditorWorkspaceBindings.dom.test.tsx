import { WorkspaceDocumentsProvider } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { EditorTabsProvider } from '@/features/editor/core/hooks/useEditorTabs';
import { signedInProductAuth } from '@test/features/auth/_testProductRuntime';
import { env } from '@/env';
vi.mock('@/features/ai-agent/queries/useAvailableAgentModels', () => ({
  useAvailableAgentModels: () => ({ data: { models: [], diagnostics: [] } }),
}));

// Account chrome is outside these workspace acquisition assertions.
vi.mock('@/features/auth/account-menu/AccountMenu', () => ({
  AccountMenu: () => null,
}));

import type { ReactNode } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceCatalog, WorkspaceDoc } from '@repo/workspace';
import type { WorkspacePreviewService } from '@/composition';
import { DefaultWorkspacePreviewGenerator } from '@/features/workspace-preview/generation/DefaultWorkspacePreviewGenerator';
import type { WorkspacePreviewRenderer } from '@/features/workspace-preview/generation/types';
import { WorkspaceCatalogProvider } from '@/features/workspace-catalog';
import { WorkspacePreviewRuntimeProvider } from '@/features/workspace-preview';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import {
  createFakeWorkspaceCatalog,
  fakeUserId,
} from '../../../features/workspace-catalog/_fakeCatalog';
import { renderWithProductData } from '../../../_test-utils';

/**
 * What the editor does with the two product-wide acquisitions it feeds, wired
 * the way `ProductApp` wires them.
 *
 * The editor uses a real in-memory document while canvas chrome is stubbed.
 * What matters is that the editor route commits BEFORE either
 * acquisition lands, which is exactly a cold deep link to `/editor/:id` and an
 * in-editor refresh. A binding that read the acquisition once at its own mount
 * would read `null` and never run again, and every one of these assertions
 * would still pass if it were mounted from the dashboard first.
 */

const bootstrap = vi.hoisted(() => ({ error: null as string | null }));

vi.mock('@/features/editor/core/workspace/useBootstrapWorkspace', async () => {
  const { useWorkspaceDoc } =
    await import('@/features/editor/core/workspace/WorkspaceDocContext');
  const { useWorkspaceSurface } =
    await import('@/features/editor/core/workspace/useWorkspaceSurface');
  return {
    useBootstrapWorkspace: () => {
      const doc = useWorkspaceDoc();
      const surface = useWorkspaceSurface();
      return bootstrap.error === null
        ? { state: 'ready', doc, surface }
        : { state: 'error', error: bootstrap.error };
    },
  };
});
vi.mock('@/features/tokens/canvas/components/CanvasTokensModule', () => ({
  // Canvas token presentation is outside the acquisition lifecycle.
  CanvasTokensModule: () => null,
}));
vi.mock('@/features/tokens/panel', () => ({
  TokensTitlebarActions: () => null,
  TokensView: () => null,
}));
vi.mock('@/features/tokens/shared/hooks', async (importOriginal) => ({
  // This fixture opens an empty document without showing the canvas module.
  ...(await importOriginal<typeof import('@/features/tokens/shared/hooks')>()),
  useActiveSetApplicableTokens: () => ({
    setName: null,
    tokens: [],
    applicable: false,
    emptyReason: 'no-sets' as const,
  }),
}));
vi.mock('@/features/canvas-autocomplete/CanvasAutocomplete', () => ({
  // Autocomplete is separate from the shell acquisition lifecycle.
  CanvasAutocomplete: () => null,
}));
vi.mock('@/features/editor/core/hooks', () => ({
  useDisableBrowserZoom: () => undefined,
  useZoomKeyboard: () => undefined,
  useInspectorVisible: () => false,
  useInspectorContent: () => 'selection',
  usePages: () => ({ pages: [], activePageId: null }),
  // No page is open, so the canvas shows the reader's default background.
  usePageCanvasBackground: () => ({
    background: { pattern: 'plain', color: '#ffffff' },
    own: false,
    setBackground: vi.fn(),
  }),
  useSceneHasRootNodes: () => false,
  useSelectedIds: () => [],
  useSelectionActions: () => ({ setSelection: vi.fn() }),
  useSceneGraph: () => null,
  useCanvasTokensRequested: () => false,
  useCanvasTokensActions: () => ({ reveal: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('@/navigation/RouterProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/navigation/RouterProvider')>()),
  useNavigation: () => ({
    route: { screen: 'editor', workspaceId: 'workspace-1' },
    navigate: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
  }),
}));
vi.mock('@/features/editor/ui/editor', () => ({
  Editor: {
    Provider: ({ children }: { children: ReactNode }) => children,
    Content: ({ children }: { children: ReactNode }) => children,
    Canvas: () => null,
  },
}));
vi.mock('@/features/editor/templates/primary/Sidebar', () => ({
  Sidebar: () => null,
}));
vi.mock('@/features/editor/templates/primary/Toolbar', () => ({
  PrimaryToolbar: () => null,
}));
vi.mock('@/features/editor/templates/primary/PropertiesPanel', () => ({
  PrimaryPropertiesPanel: () => null,
}));
vi.mock('@/features/editor/templates/primary/TopBarPages', () => ({
  TopBarPages: () => null,
}));
vi.mock('@/features/editor/templates/primary/TopBarResources', () => ({
  TopBarResources: () => null,
}));
vi.mock('@/features/editor/templates/primary/TopBarWorkspace', () => ({
  TopBarWorkspace: () => null,
}));
import { PrimaryLayout } from '@/features/editor/templates/primary/Layout';

const workspaceId = 'workspace-1';

let openedDocument: WorkspaceDoc | undefined;

function previewService(): WorkspacePreviewService {
  const renderer: WorkspacePreviewRenderer = {
    render: vi.fn(),
    destroy: vi.fn(async () => undefined),
  } as unknown as WorkspacePreviewRenderer;
  return {
    ...createTestProductServices().workspacePreview,
    createRenderer: () => renderer,
    createSource: () => ({ open: vi.fn() }) as never,
  };
}

/** Opens the editor first and lets the catalog land whenever `resolve` says. */
async function renderEditorAheadOfItsCatalog() {
  const fake = createFakeWorkspaceCatalog();
  let resolveCatalog!: (catalog: WorkspaceCatalog) => void;
  const catalogLanding = new Promise<WorkspaceCatalog>((resolve) => {
    resolveCatalog = resolve;
  });
  const localCatalogService = createTestProductServices().workspaceCatalog;
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  const view = await renderWithProductData(
    <WorkspaceCatalogProvider
      service={{
        ...localCatalogService,
        createWorkspaceCatalog: () => catalogLanding,
      }}
    >
      <WorkspaceDocumentsProvider
        service={createWorkspaceDocumentService({
          session: signedInProductAuth().session,
          apiUrl: env.VITE_API_URL,
        })}
      >
        <WorkspacePreviewRuntimeProvider service={previewService()}>
          <EditorTabsProvider
            ownerId='workspace-bindings-test'
            createCanvas={() => null}
            createBrowser={() => null}
          >
            <PrimaryLayout workspaceId={workspaceId} />
          </EditorTabsProvider>
        </WorkspacePreviewRuntimeProvider>
      </WorkspaceDocumentsProvider>
    </WorkspaceCatalogProvider>,
    {
      queryClient,
      workspaceId,
      setup: (doc) => {
        openedDocument = doc;
        vi.spyOn(doc, 'subscribeRevision');
      },
    },
  );

  return {
    ...view,
    catalog: fake.catalog,
    landCatalog: () => resolveCatalog(fake.catalog),
    queryClient,
  };
}

afterEach(async () => {
  cleanup();
  await openedDocument?.destroy();
  openedDocument = undefined;
  bootstrap.error = null;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('editor workspace bindings', () => {
  it('records the visit when the catalog lands and requests a preview when the editor is left', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const generate = vi
      .spyOn(DefaultWorkspacePreviewGenerator.prototype, 'generateSnapshot')
      .mockResolvedValue({ status: 'committed' });
    const view = await renderEditorAheadOfItsCatalog();
    const subscribeRevision = vi.mocked(view.doc.subscribeRevision);

    // The editor is on screen with neither acquisition — it must never wait
    // for storage that its own document does not live in.
    expect(
      await screen.findByRole('region', { name: 'Editor shell' }),
    ).toBeTruthy();
    expect(view.catalog.recordVisit).not.toHaveBeenCalled();
    expect(subscribeRevision).not.toHaveBeenCalled();

    view.landCatalog();

    await waitFor(() =>
      expect(view.catalog.recordVisit).toHaveBeenCalledWith(
        workspaceId,
        fakeUserId,
        expect.any(Number),
        { signal: expect.any(AbortSignal) },
      ),
    );
    await waitFor(() => expect(subscribeRevision).toHaveBeenCalledOnce());
    expect(generate).not.toHaveBeenCalled();

    fireEvent(window, new Event('pagehide'));
    expect(generate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        snapshot: expect.objectContaining({
          workspaceId,
          revision: view.doc.getRevision(),
        }),
      }),
      { bypassMinInterval: true },
    );
  });

  it('records no visit for a document that failed to open', async () => {
    bootstrap.error = 'Unavailable';
    const view = await renderEditorAheadOfItsCatalog();

    view.landCatalog();

    // An unknown deep link must not create catalog metadata as a side effect
    // of trying to open it.
    await waitFor(() =>
      expect(view.catalog.getLocalIdentity).toHaveBeenCalled(),
    );
    expect(view.catalog.recordVisit).not.toHaveBeenCalled();
  });
});
