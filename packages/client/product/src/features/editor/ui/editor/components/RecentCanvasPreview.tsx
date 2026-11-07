import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getPrimaryContent } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { resolveWorkSurfaceColor } from '@/shared/work-surface';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';
import { effectivePageCanvasBackground } from '@/features/editor/core/pages/pageCanvasBackground';
import { usePagePreviews } from '@/features/editor/core/page-previews/usePagePreviews';
import { createPagePreviewFallbackRenderer } from '@/features/editor/core/page-previews/pagePreviewFallbackRenderer';
import { PAGE_PREVIEW_FRAMING } from '@/features/editor/core/page-previews/pagePreviewRendering';
import { PAGE_PREVIEW_QUIET_MS } from '@/features/editor/core/page-previews/localPagePreviewBaker';
import { getWorkspaceDocumentImageReader } from '@/features/workspace-runtime/workspaceDocumentReferences';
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
  const color = resolveWorkSurfaceColor(background.color, theme);
  const stored = hasContent ? previews.get(pageId)?.url : undefined;
  const previewKey = [
    'recent-canvas-preview',
    key,
    pageId,
    format,
    format === 'png' ? 'transparent' : color,
  ] as const;

  // The catalog stores opaque JPEGs. Alpha previews have their own cache entry.
  const { data: picture } = useQuery({
    queryKey: [...previewKey, revision],
    placeholderData: (previous, query) =>
      previewKey.every((value, index) => query?.queryKey[index] === value)
        ? previous
        : undefined,
    enabled: hasContent && !stored,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
    queryFn: async () => {
      if (!page || getPrimaryContent(page.sceneGraph) === null) return null;
      const renderer = createPagePreviewFallbackRenderer();
      const readImage = getWorkspaceDocumentImageReader(doc);
      try {
        const result = await renderer.render({
          ...PAGE_PREVIEW_FRAMING,
          snapshot: doc.captureSnapshot(),
          imageReader: readImage ?? ((image) => doc.loadImage(image)),
          background: color,
          format,
          pageId,
        });
        return new Blob([new Uint8Array(result.bytes)], {
          type: result.mimeType,
        });
      } finally {
        await renderer.destroy();
      }
    },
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
        backgroundColor: format === 'png' ? PANE_TRAY_FILL : color,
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
      const unsubscribe = doc.subscribeRevision((next) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          revision = next;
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
