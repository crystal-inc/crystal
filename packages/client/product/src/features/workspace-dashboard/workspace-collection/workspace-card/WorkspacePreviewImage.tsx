import { useState } from 'react';
import type { WorkspaceId } from '@repo/workspace';
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';
import { useWorkspacePreviewVisibility } from './useWorkspacePreviewVisibility';

interface WorkspacePreviewImageProps {
  workspaceId: WorkspaceId;
  className?: string;
  imageClassName?: string;
}

/**
 * What is under a preview before one exists: the canvas's own colour, and
 * nothing else.
 *
 * Never a generated pattern standing in for the workspace. An invented picture
 * reads as content and is wrong about a workspace nobody has seen yet; the bare
 * canvas colour is what an empty one actually looks like.
 */
const EMPTY_PREVIEW = { backgroundColor: DEFAULT_WORK_SURFACE_COLOR } as const;

/**
 * A workspace's baked preview.
 *
 * The image is loaded only once its own surface becomes visible, which is also
 * what asks for a missing or stale preview to be generated. A source that fails
 * to decode falls back to the empty surface rather than leaving a broken image:
 * a preview is cached bytes that can outlive the asset they were written from.
 */
export function WorkspacePreviewImage({
  workspaceId,
  className,
  imageClassName,
}: WorkspacePreviewImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const { preview, targetRef } = useWorkspacePreviewVisibility(workspaceId);
  const src = preview?.src ?? null;
  const displayedSrc = src !== null && failedSrc !== src ? src : null;

  return (
    <div ref={targetRef} className={className} style={EMPTY_PREVIEW}>
      {displayedSrc ? (
        <img
          src={displayedSrc}
          alt=''
          loading='lazy'
          decoding='async'
          onError={() => setFailedSrc(displayedSrc)}
          className={imageClassName}
        />
      ) : null}
    </div>
  );
}
