import { workspaceCardTarget } from '../generation/workspacePreviewCheckpoint';
import { workspaceRefKey } from '@repo/workspace';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useLayoutEffect } from 'react';
import { useWorkspacePreviewRuntime } from '../context/WorkspacePreviewRuntimeContext';
import type { WorkspacePreviewGenerator } from '../generation/types';
import {
  connectWorkspacePreviewLifecycle,
  type ConnectWorkspacePreviewLifecycleOptions,
} from './connectWorkspacePreviewLifecycle';
import { WorkspacePreviewCheckpointScheduler } from './WorkspacePreviewCheckpointScheduler';

type LifecycleWorkspace = ConnectWorkspacePreviewLifecycleOptions['workspace'];

/**
 * Bakes previews of one OPEN document for as long as it is mounted.
 *
 * It is rendered under `RequireWorkspacePreviewRuntime` rather than reading an
 * optional runtime itself, so the runtime arriving is what mounts it. On a cold
 * deep link to the editor the runtime lands well after the document is open,
 * and an editor that had captured the runtime at its own mount would have
 * captured nothing and never scheduled a bake.
 */
export function WorkspacePreviewLifecycle({
  workspace,
}: {
  workspace: LifecycleWorkspace;
}) {
  const { generator, origin } = useWorkspacePreviewRuntime();
  const binding = useOptionalWorkspaceDocumentBinding();
  if (
    binding &&
    origin &&
    workspaceRefKey(binding.ref) !==
      workspaceRefKey({ workspaceId: binding.ref.workspaceId, origin })
  )
    return null;

  // A host without a preview renderer observes nothing: there is no point
  // paying for revision plumbing that can never produce a capture.
  return generator ? (
    <WorkspacePreviewCheckpoints workspace={workspace} generator={generator} />
  ) : null;
}

function WorkspacePreviewCheckpoints({
  workspace,
  generator,
}: {
  workspace: LifecycleWorkspace;
  generator: WorkspacePreviewGenerator;
}) {
  // This cleanup must run in React's layout phase. The editor bootstrap owns
  // the document and destroys it in a passive cleanup; waiting for another
  // passive cleanup would make the final checkpoint unreadable.
  useLayoutEffect(
    () =>
      connectWorkspacePreviewLifecycle({
        workspace,
        scheduler: new WorkspacePreviewCheckpointScheduler({
          generator,
          captureCheckpoint: () => workspaceCardTarget(workspace),
        }),
      }),
    [generator, workspace],
  );

  return null;
}
