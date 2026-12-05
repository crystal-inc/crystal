import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';
import { effectivePageCanvasBackground } from '@/features/editor/core/pages/pageCanvasBackground';
import { usePagePreviews } from '@/features/editor/core/page-previews/usePagePreviews';
import { useRecentCanvasPreviewImage } from '@/features/editor/core/page-previews/queries/useRecentCanvasPreviewImage';
import { PAGE_PREVIEW_QUIET_MS } from '@/features/editor/core/page-previews/localPagePreviewBaker';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';

export function RecentCanvasPreview({
  pageId,
  format = 'jpg',
}: {
  pageId: string;
  format?: 'jpg' | 'png';
}) {
  const doc = useWorkspaceDoc();
  const { key } = useWorkspaceViewIdentity();
  const { theme } = useTheme();
  const { background: defaultBackground } = useCanvasPreferences();
  const previews = usePagePreviews(format === 'jpg');
  const revisionSource = useMemo(
    () =>
      previewRevisionSource(doc, format === 'png' ? PAGE_PREVIEW_QUIET_MS : 0),
    [doc, format],
  );
  const revision = useSyncExternalStore(
    revisionSource.subscribe,
    revisionSource.getSnapshot,
  );
  const page = doc.getPage(pageId);
  const hasContent = !!page?.sceneGraph.getRootIds().length;
  const background = effectivePageCanvasBackground(page, defaultBackground);
  const color = resolveWorkSurfaceColor(
    format === 'png' ? DEFAULT_WORK_SURFACE_COLOR : background.color,
    theme,
  );
  const stored = hasContent ? previews.get(pageId)?.url : undefined;
  const { data: picture } = useRecentCanvasPreviewImage({
    doc,
    page,
    pageId,
    viewKey: key,
    revision,
    color,
    format,
    enabled: hasContent && !stored,
  });
  const pictureRef = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image || !picture) return;
      const url = URL.createObjectURL(picture);
      image.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [picture],
  );

  return (
    <span
      role='img'
      aria-label='Canvas preview'
      className='absolute inset-0'
      style={{
        backgroundColor: color,
        ...(format === 'png'
          ? {
              backgroundImage:
                'radial-gradient(circle, color-mix(in srgb, currentColor 16%, transparent) 0.8px, transparent 1px)',
              backgroundSize: '17px 17px',
              backgroundPosition: 'center',
            }
          : background.pattern === 'dots' && {
              backgroundImage:
                'radial-gradient(circle, color-mix(in srgb, currentColor 16%, transparent) 0.7px, transparent 1px)',
              backgroundSize: '9px 9px',
            }),
      }}
    >
      {stored ? (
        <img alt='' src={stored} className='size-full object-contain' />
      ) : hasContent && picture ? (
        <img alt='' ref={pictureRef} className='size-full object-contain' />
      ) : null}
    </span>
  );
}

/** Wait for edits to settle before regenerating an already visible thumbnail. */
function previewRevisionSource(doc: WorkspaceDoc, quietMs: number) {
  let revision = doc.getRevision();
  return {
    getSnapshot: () => (quietMs ? revision : doc.getRevision()),
    subscribe(listener: () => void) {
      if (!quietMs) return doc.subscribeRevision(listener);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const unsubscribe = doc.subscribeRevision(() => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          revision = doc.getRevision();
          listener();
        }, quietMs);
      });
      revision = doc.getRevision();
      return () => {
        clearTimeout(timer);
        unsubscribe();
      };
    },
  };
}
