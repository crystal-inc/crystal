import { render } from '@testing-library/react';
import { vi } from 'vitest';
import type {
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceSummary,
} from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import { fakeTeamId, fakeUserId } from '../../workspace-catalog/_fakeCatalog';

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
      kind: 'draft',
      teamId: fakeTeamId,
      ownerId: fakeUserId,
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

export function renderCollection(
  path: '/recent' | '/drafts',
  catalog: WorkspaceCatalog,
) {
  window.history.replaceState(null, '', path);
  catalog.destroy = vi.fn(async () => undefined);
  const localServices = createLocalProductServices();
  return render(
    <ProductApp
      composition={{
        screens: { editor: editorScreen },
        services: {
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      }}
    />,
  );
}
