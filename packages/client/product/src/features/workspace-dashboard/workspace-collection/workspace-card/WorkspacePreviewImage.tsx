import { useState } from 'react';
import type { CSSProperties } from 'react';
import type { WorkspaceId } from '@repo/workspace';
import { RequireWorkspacePreviewRuntime } from '@/features/workspace-preview';
import { useWorkspacePreviewVisibility } from './useWorkspacePreviewVisibility';

interface WorkspacePreviewImageProps {
  workspaceId: WorkspaceId;
  className?: string;
  imageClassName?: string;
  style?: CSSProperties;
}

/**
 * A workspace's baked preview.
 *
 * What is under it before one exists is the CALLER's surface and nothing else
 * — never a generated pattern standing in for the workspace, which would read
 * as content and be wrong about a workspace nobody has seen yet.
 *
 * The image is loaded only once its own surface becomes visible, which is also
 * what asks for a missing or stale preview to be generated. A source that fails
 * to decode falls back to the empty surface rather than leaving a broken image:
 * a preview is cached bytes that can outlive the asset they were written from.
 */
export function WorkspacePreviewImage(props: WorkspacePreviewImageProps) {
  const empty = <div className={props.className} style={props.style} />;
  return (
    <RequireWorkspacePreviewRuntime pending={empty} failed={() => empty}>
      <WorkspacePreviewImageWithRuntime {...props} />
    </RequireWorkspacePreviewRuntime>
  );
}

function WorkspacePreviewImageWithRuntime({
  workspaceId,
  className,
  imageClassName,
  style,
}: WorkspacePreviewImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const { preview, targetRef } = useWorkspacePreviewVisibility(workspaceId);
  const src = preview?.src ?? null;
  const displayedSrc = src !== null && failedSrc !== src ? src : null;

  return (
    <div ref={targetRef} className={className} style={style}>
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
