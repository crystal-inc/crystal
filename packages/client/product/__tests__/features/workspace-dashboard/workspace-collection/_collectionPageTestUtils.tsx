import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import { render, type RenderResult } from '@testing-library/react';
import { vi } from 'vitest';
import type {
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceSummary,
} from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import {
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';
import { signedInProductAuth } from '../../auth/_testProductRuntime';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

export function workspace(
  id: string,
  name: string,
  options: {
    location?: WorkspaceSummary['location'];
    lastOpenedAt?: number | null;
    thumbnail?: string | null;
    updatedAt?: number;
  } = {},
): WorkspaceSummary {
  const updatedAt = options.updatedAt ?? 10;
  return {
    id: id as WorkspaceId,
    name,
    location: options.location ?? {
      kind: 'project',
      teamId: fakeTeamId,
      projectId: fakeProjectId,
    },
    sortKey: id,
    thumbnail: options.thumbnail ?? null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt,
    trashedAt: null,
    lastOpenedAt: options.lastOpenedAt ?? null,
  };
}

// The return type is stated rather than inferred: the inferred one names
// `@testing-library/dom`'s query types through a pnpm-internal path, which is
// not portable across a `.d.ts` boundary.
export function renderCollection(
  path: '/recent' | '/drafts',
  catalog: WorkspaceCatalog,
): RenderResult {
  window.history.replaceState(null, '', path);
  const localServices = createTestProductServices();
  return render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: editorScreen },
        services: {
          auth: signedInProductAuth(),
          agent: localServices.agent,
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      })}
    />,
  );
}
