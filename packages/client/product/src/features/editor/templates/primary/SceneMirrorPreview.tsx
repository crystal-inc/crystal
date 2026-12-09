import type { WorkspaceRef } from '@repo/workspace';
import { useSceneMirrorPreview } from '@/features/editor/core/render-mirror/useSceneMirrorPreview';

/**
 * This device's last picture of the file, shown in the canvas placeholder
 * while the file opens, where the canvas will open it. Empty when there is
 * none, leaving the placeholder.
 */
export function SceneMirrorPreview({
  workspaceId,
  reference,
}: {
  readonly workspaceId: string | undefined;
  readonly reference?: WorkspaceRef;
}) {
  const ref = useSceneMirrorPreview(workspaceId, reference);
  return <div ref={ref} aria-hidden='true' className='absolute inset-0' />;
}
