import { useState, type CSSProperties } from 'react';
import type { WorkspaceId } from '@repo/workspace';
import { useWorkspacePreviewVisibility } from './useWorkspacePreviewVisibility';

interface WorkspacePreviewImageProps {
  workspaceId: WorkspaceId;
  /** Shown until a preview resolves, and again if the resolved one cannot load. */
  placeholder: CSSProperties;
  className?: string;
  imageClassName?: string;
}

/**
 * A workspace's baked preview, or its placeholder.
 *
 * The image is loaded only once its own surface becomes visible, and a source
 * that fails to decode falls back rather than leaving a broken image: a preview
 * is cached bytes that can outlive the asset they were written from.
 */
export function WorkspacePreviewImage({
  workspaceId,
  placeholder,
  className,
  imageClassName,
}: WorkspacePreviewImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const { preview, targetRef } = useWorkspacePreviewVisibility(workspaceId);
  const src = preview?.src ?? null;
  const displayedSrc = src !== null && failedSrc !== src ? src : null;

  return (
    <div ref={targetRef} className={className} style={placeholder}>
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
