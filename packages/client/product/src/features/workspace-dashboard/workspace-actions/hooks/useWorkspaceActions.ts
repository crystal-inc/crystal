import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { useWorkspaceActionData } from '../queries/useWorkspaceActionData';
import { useWorkspaceFavorite } from '../mutations/useWorkspaceFavorite';
import {
  useWorkspaceCatalogResourceCache,
  CommittedWorkspaceError,
  CommittedWorkspaceRecovery,
  useWorkspaceCatalog,
  workspaceReferenceForCatalog,
  createHostedCatalogApi,
  useTrashWorkspaceMutation,
} from '@/features/workspace-catalog';

import { useMountEffect } from '@repo/shared/react';
import { readHostedWorkspace } from './readHostedWorkspace';
import { createWorkspaceFromCrystalFile } from '@/features/crystal-file/importCrystalFile';
import { saveFile } from '@/platform/saveFile';
import {
  crystalFileName,
  exportCrystalWorkspace,
} from '@/features/crystal-file/exportCrystal';
import { createElement, Fragment, useRef, useState } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { type WorkspaceSummary } from '@repo/workspace';

import { useNavigation } from '@/navigation/RouterProvider';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import {
  type OpenWorkspaceDialog,
  type WorkspaceActionItemsModel,
  type WorkspaceActionSurface,
} from '../types';

export function useWorkspaceActions(
  workspace: WorkspaceSummary,
  surface: WorkspaceActionSurface,
) {
  const context = useWorkspaceCatalog();
  const { hosted, catalog, identity } = context;
  const documents = useOptionalWorkspaceDocumentService();
  const client = useWorkspaceCatalogResourceCache();
  const { details, favorites, favorite, active } = useWorkspaceActionData(
    workspace.id,
  );

  const favoriteMutation = useWorkspaceFavorite(workspace.id, favorite);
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
    let completed:
      | Awaited<ReturnType<typeof createWorkspaceFromCrystalFile>>
      | undefined;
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
      const result = await createWorkspaceFromCrystalFile(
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
      await client.invalidate();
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
            { severity: 'error' },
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
      ...(context.origin?.kind === 'local'
        ? { libraryId: context.origin.libraryId }
        : {}),
    });
  };
  // `saveFile` already reports a failed save and a cancelled one needs no
  // word, so only an export that throws before reaching it is surfaced here.
  const handleExport = () => {
    if (!documents) {
      notify('File services are unavailable.', { severity: 'error' });
      return;
    }
    if (hosted?.version === 2) {
      void copy('export');
      return;
    }
    void exportCrystalWorkspace(
      workspaceReferenceForCatalog(context, workspace.id, documents),
      workspace.name,
      documents,
    ).catch((error: unknown) => {
      console.error('.crystal export error:', error);
      notify("Couldn't export workspace. Try again.", { severity: 'error' });
    });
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
      title: 'Move file to trash?',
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
            await client.invalidate();
          })
          .catch(() => {
            if (alive.current && !hosted?.scope.signal.aborted)
              notify('Could not move file to trash.', { severity: 'error' });
          });
        return;
      }
      void trashMutation.mutateAsync(workspace.id).then(
        () => notify(`Moved ${workspace.name} to trash.`),
        () =>
          notify("Couldn't move file to trash. Try again.", {
            severity: 'error',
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
        .catch(() =>
          notify('Could not change favorite.', { severity: 'error' }),
        ),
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
