vi.mock('@/features/editor/core/hooks/useEditorLinkNavigation', () => ({
  useEditorLinkNavigation: () => vi.fn(),
}));
vi.mock(
  '@/features/editor/core/workspace/CanvasSessionContext',
  async (load) => ({
    ...(await load<
      typeof import('@/features/editor/core/workspace/CanvasSessionContext')
    >()),
    useCanvasSession: () => ({
      document: { id: 'workspace-1' },
      binding: { state: mainCanvasViewState, isCurrent: () => true },
    }),
  }),
);
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { WorkspaceDocumentsProvider } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { signedInProductAuth } from '@test/features/auth/_testProductRuntime';
import { env } from '@/env';
vi.mock('@/features/ai-agent/queries/useAvailableAgentModels', () => ({
  useAvailableAgentModels: () => ({ data: { models: [], diagnostics: [] } }),
}));

// Account chrome is outside these workspace acquisition assertions.
vi.mock('@/features/auth/account-menu/AccountMenu', () => ({
  AccountMenu: () => null,
}));

import type { ComponentProps, ReactNode } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceCatalog, WorkspacePage } from '@repo/workspace';
import type { WorkspacePreviewService } from '@/composition';
import type { WorkspacePreviewRenderer } from '@/features/workspace-preview/generation/types';
import { WorkspaceCatalogProvider } from '@/features/workspace-catalog';
import { WorkspacePreviewRuntimeProvider } from '@/features/workspace-preview';
import type { WorkspacePreviewLifecycle } from '@/features/workspace-preview';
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
 * The document is stubbed and the canvas chrome is mocked away — neither
 * decides this. What decides it is that the editor route commits BEFORE either
 * acquisition lands, which is exactly a cold deep link to `/editor/:id` and an
 * in-editor refresh. A binding that read the acquisition once at its own mount
 * would read `null` and never run again, and every one of these assertions
 * would still pass if it were mounted from the dashboard first.
 */

const bootstrap = vi.hoisted(() => ({
  current: {
    state: 'ready',
    doc: {},
    surface: {},
  } as
    | { state: 'ready'; doc: object; surface: object }
    | { state: 'error'; error: string },
}));

vi.mock('@/features/editor/core/workspace/useBootstrapWorkspace', () => ({
  useBootstrapWorkspace: () => bootstrap.current,
}));
vi.mock('@/features/tokens/canvas/components/CanvasTokensModule', () => ({
  // This file is about where the shell puts its chrome. The Tokens module reads
  // the Token store, which these tests deliberately do not stand up.
  CanvasTokensModule: () => null,
}));
vi.mock('@/features/tokens/shared/hooks', async (importOriginal) => ({
  // The canvas column reads the same store for itself now: a module with
  // nothing to scale offers no rule, and only the Token store knows whether
  // there is anything in it. An empty answer is the honest one for a shell
  // with no document — everything else in the barrel stays real.
  ...(await importOriginal<typeof import('@/features/tokens/shared/hooks')>()),
  useActiveSetApplicableTokens: () => ({
    setName: null,
    tokens: [],
    applicable: false,
    emptyReason: 'no-sets' as const,
  }),
}));
vi.mock(
  '@/features/editor/core/workspace/WorkspaceDocContext',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/workspace/WorkspaceDocContext')
    >()),
    WorkspaceDocProvider: ({ children }: { children: ReactNode }) => children,
    // The shell holds no document here, but chrome inside it reads the open
    // workspace's identity to scope per-document preferences (the canvas
    // column's module heights). Its id is all any of them needs.
    useWorkspaceDoc: () => ({ id: 'workspace-1' }),
    useOptionalWorkspaceDoc: () => null,
  }),
);
vi.mock('@/features/editor/core/workspace/WorkspaceSurfaceProvider', () => ({
  WorkspaceSurfaceProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/features/canvas-autocomplete/CanvasAutocomplete', () => ({
  // Autocomplete requires a live Yjs document and is outside these shell
  // acquisition assertions, just like the canvas itself.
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
  useSceneRootIds: () => [],
  useSelectedIds: () => [],
  useSelectionActions: () => ({ setSelection: vi.fn() }),
  useSceneGraph: () => null,
  useCanvasTokensRequested: () => false,
  useCanvasTokensActions: () => ({ reveal: vi.fn(), dismiss: vi.fn() }),
  useWorkspaceSyncStatus: () => null,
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

type LifecycleWorkspace = ComponentProps<
  typeof WorkspacePreviewLifecycle
>['workspace'];

function fakeDocument() {
  const detachRevision = vi.fn();
  const subscribeRevision = vi.fn(() => detachRevision);
  return {
    subscribeRevision,
    doc: {
      subscribeRevision,
      captureSnapshot: () => ({
        workspaceId,
        update: new Uint8Array([1]),
        revision: 'revision-1',
      }),
      // The lifecycle reads `getPages()[0]?.id` and nothing else; a real
      // `WorkspacePage` would need the live scene graph this stub avoids.
      getPages: () => [
        { id: `${workspaceId}/first` } as unknown as WorkspacePage,
      ],
      getRevision: () => 'revision-1',
    } satisfies LifecycleWorkspace,
  };
}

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
          <PrimaryLayout workspaceId={workspaceId} />
        </WorkspacePreviewRuntimeProvider>
      </WorkspaceDocumentsProvider>
    </WorkspaceCatalogProvider>,
    { queryClient },
  );

  return {
    ...view,
    catalog: fake.catalog,
    landCatalog: () => resolveCatalog(fake.catalog),
    queryClient,
  };
}

afterEach(() => {
  cleanup();
  bootstrap.current = { state: 'ready', doc: {}, surface: {} };
  vi.clearAllMocks();
});

describe('editor workspace bindings', () => {
  it('records the visit and starts baking when the acquisitions land after the editor is open', async () => {
    const document = fakeDocument();
    bootstrap.current = {
      state: 'ready',
      doc: document.doc,
      surface: {},
    };
    const view = await renderEditorAheadOfItsCatalog();

    // The editor is on screen with neither acquisition — it must never wait
    // for storage that its own document does not live in.
    expect(
      await screen.findByRole('region', { name: 'Editor shell' }),
    ).toBeTruthy();
    expect(view.catalog.recordVisit).not.toHaveBeenCalled();
    expect(document.subscribeRevision).not.toHaveBeenCalled();

    view.landCatalog();

    await waitFor(() =>
      expect(view.catalog.recordVisit).toHaveBeenCalledWith(
        workspaceId,
        fakeUserId,
        expect.any(Number),
        { signal: expect.any(AbortSignal) },
      ),
    );
    await waitFor(() =>
      expect(document.subscribeRevision).toHaveBeenCalledOnce(),
    );
  });

  it('records no visit for a document that failed to open', async () => {
    bootstrap.current = { state: 'error', error: 'Unavailable' };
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
