import { CommittedWorkspaceError } from '@/features/workspace-catalog/application/registerImportedWorkspace';
import { CommittedWorkspaceRecovery } from '@/features/workspace-catalog/ui/CommittedWorkspaceRecovery';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { useMountEffect } from '@repo/shared/react';
import { readHostedWorkspace } from './readHostedWorkspace';
import { importCrystalFile } from '@/features/crystal-file/importCrystalFile';
import { saveFile } from '@/platform/saveFile';
import { crystalFileName } from '@/features/crystal-file/exportCrystal';
import { createElement, Fragment, useRef, useState } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceSummary } from '@repo/workspace';
import {
  CrystalExportError,
  exportCrystalWorkspace,
} from '@/features/crystal-file/exportCrystal';
import { useTrashWorkspaceMutation } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import type {
  OpenWorkspaceDialog,
  WorkspaceActionItemsModel,
  WorkspaceActionSurface,
} from '../types';

export function useWorkspaceActions(
  workspace: WorkspaceSummary,
  surface: WorkspaceActionSurface,
) {
  const { hosted, catalog, identity, queryOptions, mutationOptions } =
    useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const client = useQueryClient();
  const details = useQuery({
    ...queryOptions,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'workspace-actions',
      hosted?.scope.key,
      workspace.id,
    ],
    enabled: active,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Workspace unavailable');
      const value = await hosted.api.catalog.workspaces.get(
        { workspaceId: workspace.id },
        { signal },
      );
      hosted.scope.assertActive();
      return value;
    },
  });
  const favorites = useQuery({
    ...queryOptions,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'action-favorites',
      hosted?.scope.key ?? identity.userId,
    ],
    queryFn: () =>
      catalog.listWorkspaces({ kind: 'favorites', userId: identity.userId }),
  });
  const favorite =
    favorites.data?.some((item) => item.id === workspace.id) ?? false;
  const favoriteMutation = useMutation({
    ...mutationOptions,
    mutationFn: async () => {
      if (!hosted) throw new Error('Favorites unavailable');
      const api = createHostedCatalogApi(
        hosted.scope,
        hosted.links.capture({ kind: 'workspace', id: workspace.id }),
      );
      await api.catalog.favorites.set({
        workspaceId: workspace.id,
        favorite: !favorite,
      });
      hosted.scope.assertActive();
      await client.invalidateQueries({
        queryKey: workspaceCatalogQueryKeys.all,
      });
    },
  });
  const caps =
    active && !details.isFetching && !details.isError
      ? details.data?.capabilities
      : undefined;
  const local = hosted?.version !== 2;
  const [openDialog, setOpenDialog] = useState<OpenWorkspaceDialog>(null);
  const { navigate, captureNavigation } = useNavigation();
  const alive = useRef(true);
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  });
  const [copyPending, setCopyPending] = useState(false);
  const copying = useRef(false);
  const [incomplete, setIncomplete] = useState<CommittedWorkspaceError | null>(
    null,
  );
  const copy = async (kind: 'duplicate' | 'export') => {
    if (
      !hosted ||
      !caps?.canExport ||
      copying.current ||
      (kind === 'duplicate' && incomplete)
    )
      return;
    const navigateResult = captureNavigation();
    const source = hosted.links.capture({
      kind: 'workspace',
      id: workspace.id,
    });
    const target = { runtime: hosted };
    copying.current = true;
    setCopyPending(true);
    let completed: Awaited<ReturnType<typeof importCrystalFile>> | undefined;
    try {
      const { bytes, name } = await readHostedWorkspace(hosted, source);
      hosted.scope.assertActive();
      if (!alive.current) return;
      const permission = await createHostedCatalogApi(
        hosted.scope,
        source,
      ).catalog.workspaces.get({ workspaceId: workspace.id });
      hosted.scope.assertActive();
      if (!alive.current || !permission.capabilities.canExport) return;
      if (kind === 'export') {
        await saveFile(bytes, crystalFileName(name), 'application/zip');
        return;
      }
      const result = await importCrystalFile(
        new File([new Uint8Array(bytes)], `${name} copy.crystal`),
        {
          catalog,
          location: { kind: 'draft', userId: identity.userId },
          hosted: target,
          beforeRegister: async () => {
            hosted.scope.assertActive();
            if (!alive.current) throw new Error('Copy ended');
            const access = await createHostedCatalogApi(
              hosted.scope,
              source,
            ).catalog.workspaces.get({ workspaceId: workspace.id });
            hosted.scope.assertActive();
            if (!alive.current || !access.capabilities.canExport)
              throw new Error('Copy no longer permitted');
          },
        },
      );
      completed = result;
      hosted.scope.assertActive();
      const finalSource = await createHostedCatalogApi(
        hosted.scope,
        source,
      ).catalog.workspaces.get({ workspaceId: workspace.id });
      hosted.scope.assertActive();
      if (!alive.current) return;
      if (!finalSource.capabilities.canExport)
        throw new Error('Copy completion is no longer permitted.');
      await client.invalidateQueries({
        queryKey: workspaceCatalogQueryKeys.all,
      });
      hosted.scope.assertActive();
      if (!alive.current) {
        result.dispose();
        return;
      }
      navigateResult({ screen: 'editor', workspaceId: result.workspaceId });
      completed = undefined;
    } catch (error) {
      if (alive.current && !hosted.scope.signal.aborted) {
        const partial =
          error instanceof CommittedWorkspaceError
            ? error
            : completed?.committed
              ? new CommittedWorkspaceError(
                  { ...completed.committed, phase: 'completion' },
                  error,
                )
              : null;
        if (partial) setIncomplete(partial);
        else
          notify(
            kind === 'duplicate'
              ? 'Could not duplicate file. Try again.'
              : 'Could not export file. Try again.',
            { error: true },
          );
      }
    } finally {
      completed?.dispose();
      copying.current = false;
      if (alive.current) setCopyPending(false);
    }
  };
  const { confirm, element: confirmation } = useConfirmDialog();
  const trashMutation = useTrashWorkspaceMutation();
  const canShowProject =
    surface.kind === 'recent' &&
    workspace.location.kind === 'project' &&
    (local || !!caps?.canView);

  const handleShowProject = () => {
    if (workspace.location.kind !== 'project') return;
    navigate({
      screen: 'project',
      projectId: workspace.location.projectId,
    });
  };
  // `saveFile` already reports a failed save and a cancelled one needs no
  // word, so only an export that throws before reaching it is surfaced here.
  // A workspace this device never opened has no local copy to export yet.
  const handleExport = () => {
    if (hosted?.version === 2) {
      void copy('export');
      return;
    }
    void exportCrystalWorkspace(workspace.id, workspace.name).catch(
      (error: unknown) => {
        if (error instanceof CrystalExportError && error.code === 'not-local') {
          notify('Open this workspace once before exporting it.', {
            error: true,
          });
          return;
        }
        console.error('.crystal export error:', error);
        notify("Couldn't export workspace. Try again.", { error: true });
      },
    );
  };
  const handleTrash = () => {
    if (!local && !caps?.canTrash) return;
    const api =
      hosted?.version === 2
        ? createHostedCatalogApi(
            hosted.scope,
            hosted.links.capture({ kind: 'workspace', id: workspace.id }),
          )
        : null;
    void confirm({
      title: 'Move workspace to trash?',
      message: `Move “${workspace.name}” to trash? Its document content will be preserved.`,
      confirmLabel: 'Move to trash',
      destructive: true,
    }).then((confirmed) => {
      if (!confirmed || !alive.current || hosted?.scope.signal.aborted) return;
      if (api) {
        void api.catalog.trash
          .move({ resource: { kind: 'workspace', id: workspace.id } })
          .then(async () => {
            hosted?.scope.assertActive();
            await client.invalidateQueries({
              queryKey: workspaceCatalogQueryKeys.all,
            });
          })
          .catch(() => {
            if (alive.current && !hosted?.scope.signal.aborted)
              notify('Could not move workspace to trash.', { error: true });
          });
        return;
      }
      void trashMutation.mutateAsync(workspace.id).then(
        () => notify(`Moved ${workspace.name} to trash.`),
        () =>
          notify("Couldn't move workspace to trash. Try again.", {
            error: true,
          }),
      );
    });
  };
  const actionItems: WorkspaceActionItemsModel = {
    canShowProject,
    canRename: local || !!caps?.canEdit,
    canMove: local || !!caps?.canTransfer,
    canTrash: local || !!caps?.canTrash,
    canExport: local || (!!caps?.canExport && !copyPending),
    canDuplicate: !!caps?.canExport && !copyPending && !incomplete,
    onDuplicate: () => void copy('duplicate'),
    canShare: !!caps?.canView,
    canFavorite:
      !!caps?.canView && !favorites.isFetching && !favoriteMutation.isPending,
    favorite,
    onShare: () => setOpenDialog('share'),
    onFavorite: () =>
      void favoriteMutation
        .mutateAsync()
        .catch(() => notify('Could not change favorite.', { error: true })),
    trashPending: trashMutation.isPending,
    onRename: () => setOpenDialog('rename'),
    onMove: () => setOpenDialog('move'),
    onShowProject: handleShowProject,
    onExport: handleExport,
    onTrash: handleTrash,
  };

  return {
    actionItems,
    closeDialog: () => setOpenDialog(null),
    confirmation: createElement(
      Fragment,
      null,
      confirmation,
      incomplete
        ? createElement(CommittedWorkspaceRecovery, {
            error: incomplete,
            anotherLabel: 'Duplicate another file',
            onAnother: () => setIncomplete(null),
          })
        : null,
    ),
    openDialog,
  };
}
