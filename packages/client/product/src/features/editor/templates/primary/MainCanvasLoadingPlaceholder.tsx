import { useState } from 'react';
import { EditorCanvasPlaceholder } from '@/features/editor/ui/status/EditorCanvasPlaceholder';
import { useCanvasLoadingPlaceholderLifted } from '@/features/editor/core/hooks/useRendererStatus';
import { getOpeningProgress } from '@/features/editor/core/opening/openingProgress';
import { SceneMirrorPreview } from './SceneMirrorPreview';
import type { WorkspaceRef } from '@repo/workspace';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';
import { useAppThemeStore } from '@/shared/stores/theme';
import { resolveWorkSurfaceColor } from '@/shared/work-surface';

/**
 * The loading surface's canvas placeholder, kept over the mounted editor's
 * canvas until the renderer has painted the document — so the canvas goes
 * from the placeholder to the file, never through an empty canvas. While it
 * waits it shows this device's last picture of `workspaceId`, when there is
 * one.
 */
export function MainCanvasLoadingPlaceholder({
  workspaceId,
  reference,
}: {
  readonly workspaceId?: string;
  readonly reference?: WorkspaceRef;
}) {
  const lifted = useCanvasLoadingPlaceholderLifted();
  // The reader's default canvas: the placeholder stands in before any page is known.
  const { background } = useCanvasPreferences();
  const theme = useAppThemeStore((state) => state.theme);
  const openingKey =
    workspaceId === undefined
      ? undefined
      : workspaceViewIdentity(workspaceId, reference).key;
  const [openingFile] = useState(
    () => openingKey === undefined || getOpeningProgress(openingKey) !== null,
  );
  // Returning from a split mounts a canvas within the already-open file.
  if (!openingFile) return null;
  return (
    <EditorCanvasPlaceholder
      lifted={lifted}
      workspaceId={openingKey}
      canvasColor={resolveWorkSurfaceColor(background.color, theme)}
    >
      <SceneMirrorPreview workspaceId={workspaceId} reference={reference} />
    </EditorCanvasPlaceholder>
  );
}
