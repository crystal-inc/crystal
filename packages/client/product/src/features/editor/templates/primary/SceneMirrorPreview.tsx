import { useSceneMirrorPreview } from '@/features/editor/core/render-mirror/useSceneMirrorPreview';

/**
 * This device's last picture of the file, shown in the canvas placeholder
 * while the file opens. Empty when there is none, leaving the placeholder.
 */
export function SceneMirrorPreview({
  workspaceId,
}: {
  readonly workspaceId: string | undefined;
}) {
  const ref = useSceneMirrorPreview(workspaceId);
  return <div ref={ref} aria-hidden='true' className='absolute inset-0' />;
}
