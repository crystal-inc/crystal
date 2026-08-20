import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import type {
  Project,
  WorkspaceId,
  WorkspacePreviewManifest,
  WorkspacePreviewRepository,
  WorkspaceSummary,
} from '@repo/workspace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WorkspacePreviewRuntimeContext,
  type WorkspacePreviewRuntime,
} from '@/features/workspace-preview/context/WorkspacePreviewRuntimeContext';
import { WorkspacePreviewUrlRegistry } from '@/features/workspace-preview/storage/WorkspacePreviewUrlRegistry';
import { ProjectPreview } from '@/features/workspace-dashboard/projects/components/project-card/ProjectPreview';

const observers: FakeIntersectionObserver[] = [];
const firstId = 'workspace-1' as WorkspaceId;
const secondId = 'workspace-2' as WorkspaceId;

class FakeIntersectionObserver {
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
  readonly callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    observers.push(this);
  }
}

function project(): Project {
  return { id: 'project-1' as never, teamId: 'team-1' as never, name: 'Atlas', sortKey: 'atlas', createdBy: 'user' as never, updatedBy: 'user' as never, createdAt: 1, updatedAt: 1, trashedAt: null };
}

function workspace(id: WorkspaceId): WorkspaceSummary {
  return { id, name: id === firstId ? 'First' : 'Second', location: { kind: 'project', teamId: 'team-1' as never, projectId: 'project-1' as never }, sortKey: id, thumbnail: null, createdBy: 'user' as never, updatedBy: 'user' as never, createdAt: 1, updatedAt: 1, trashedAt: null, lastOpenedAt: null };
}

/** The tile's navigation is exercised by ProjectsPage; here it only has to exist. */
function tileActions() {
  return {
    projectHref: '/projects/project-1',
    onOpenProject: vi.fn(),
    workspaceHref: (workspaceId: string) => `/editor/${workspaceId}`,
    onOpenWorkspace: vi.fn(),
    onCreate: vi.fn(),
    createPending: false,
  };
}

function manifest(workspaceId: WorkspaceId): WorkspacePreviewManifest {
  return { workspaceId, preset: 'workspace-card-v1', rendererVersion: '1', width: 960, height: 600, targetRevision: 'revision', renderedRevision: 'revision', firstPageId: 'page-1', reference: 'preview-1', status: 'fresh', generatedAt: 1, lastFailureAt: null, lease: null };
}

afterEach(() => {
  cleanup();
  observers.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ProjectPreview', () => {
  it('uses the shared visible-first policy independently for every stacked workspace', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const repository = {
      getManifest: vi.fn(async (id: WorkspaceId) => id === firstId ? manifest(id) : null),
      readAsset: vi.fn(async () => ({ bytes: new Uint8Array([1]), mimeType: 'image/jpeg' as const })),
    } as unknown as WorkspacePreviewRepository;
    const generator = {
      markSnapshotStale: vi.fn(async () => undefined),
      generateSnapshot: vi.fn(async () => ({ status: 'committed' as const })),
      repair: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    };
    const value: WorkspacePreviewRuntime = {
      repository,
      generator,
      urlRegistry: new WorkspacePreviewUrlRegistry({ createObjectUrl: vi.fn(() => 'blob:project-preview'), revokeObjectUrl: vi.fn() }),
      queryOptions: { networkMode: 'always', staleTime: Infinity, refetchOnWindowFocus: false, retry: false },
      mutationOptions: { networkMode: 'always', retry: false },
    };
    const view = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
        <WorkspacePreviewRuntimeContext value={{ status: 'ready', value }}>
          <ProjectPreview error={false} loading={false} project={project()} workspaces={[workspace(firstId), workspace(secondId)]} actions={tileActions()} />
        </WorkspacePreviewRuntimeContext>
      </QueryClientProvider>,
    );

    expect(repository.getManifest).not.toHaveBeenCalled();
    observers[0]?.callback([{ isIntersecting: true } as IntersectionObserverEntry], observers[0] as never);
    await waitFor(() => expect(view.container.querySelector('img')?.getAttribute('src')).toBe('blob:project-preview'));
    expect(generator.repair).not.toHaveBeenCalled();

    observers[1]?.callback([{ isIntersecting: true } as IntersectionObserverEntry], observers[1] as never);
    await waitFor(() => expect(generator.repair).toHaveBeenCalledWith(secondId));
    expect(repository.getManifest).toHaveBeenCalledWith(firstId, expect.any(Number));
    expect(repository.getManifest).toHaveBeenCalledWith(secondId, expect.any(Number));
  });
});
