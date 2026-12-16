import { useMountEffect } from '@repo/shared/react';
import { createContext, use, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { createPreviewStage, type PreviewFlow } from './previewStage';
import { bindPreviewViewportInput } from './previewViewportInput';
import { FilePreviewToolbar } from './FilePreviewToolbar';

export interface DocumentRendererProps {
  src: string;
  name: string;
  onClose(): void;
  onError?(error?: unknown): void;
}

/**
 * Zoom a renderer lays out itself, such as a PDF viewer that scrolls and zooms its own pages.
 * The preview's toolbar and pinch input drive it; `anchor` is relative to the viewport's centre.
 */
export interface RendererZoom {
  readonly fitted: boolean;
  fit(): void;
  zoomBy(factor: number, anchor?: Readonly<{ x: number; y: number }>): void;
}

export function FailedPreview({
  onClose,
  onError,
  error,
}: { error?: unknown } & Pick<DocumentRendererProps, 'onClose' | 'onError'>) {
  useMountEffect(() => {
    onClose();
    onError?.(error);
  });
  return null;
}

/** The box the document viewport, and the status layer over it, occupy in the preview. */
const VIEWPORT_BOX = 'absolute inset-x-4 bottom-4 top-14';

/** The surface's layer over its viewport, outside the zoomed and scrolled stage. */
const PreviewStatusLayer = createContext<HTMLElement | null>(null);

/**
 * What a document preview says while it loads, centred in the visible viewport wherever it is
 * rendered: a renderer's own loading slot may sit inside a tall, still hidden document.
 */
export function PreviewLoadingStatus() {
  const layer = use(PreviewStatusLayer);
  return layer
    ? createPortal(
        <p role='status' className='text-label text-white/70'>
          Loading preview…
        </p>,
        layer,
      )
    : null;
}

/** A document preview whose renderer or bytes are not ready yet. */
export function LoadingPreview({
  onClose,
}: Pick<DocumentRendererProps, 'onClose'>) {
  return (
    <DocumentSurface onClose={onClose}>
      <PreviewLoadingStatus />
    </DocumentSurface>
  );
}

export function DocumentSurface({
  children,
  onClose,
  navigation,
  flow = 'viewport',
  zoom,
  contentSelector,
}: {
  children: ReactNode;
  onClose(): void;
  navigation?: ReactNode;
  flow?: PreviewFlow;
  /** The renderer owns layout, scrolling and zoom; the surface only forwards its controls. */
  zoom?: RendererZoom;
  /** The renderer's actual page/widget surfaces; its surrounding layout is background. */
  contentSelector?: string;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const extent = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stage = useRef<ReturnType<typeof createPreviewStage> | null>(null);
  const [stageFitted, setFitted] = useState(true);
  /** Whether the renderer owns zoom, and its `zoomBy`, are read once, at mount. */
  const [rendererZoom] = useState(zoom);
  const backgroundPressed = useRef(false);
  const isBackground = (target: EventTarget | null) =>
    target instanceof Element &&
    !!target
      .closest(
        `[data-preview-background], [data-preview-content]${contentSelector ? `, ${contentSelector}` : ''}`,
      )
      ?.hasAttribute('data-preview-background');
  useMountEffect(() => {
    if (rendererZoom)
      return bindPreviewViewportInput(viewport.current!, {
        zoomBy: (factor, anchor) => rendererZoom.zoomBy(factor, anchor),
      });
    const controller = createPreviewStage(
      viewport.current!,
      extent.current!,
      content.current!,
      flow,
      setFitted,
    );
    stage.current = controller;
    return () => {
      controller.dispose();
      stage.current = null;
    };
  });
  const [statusLayer, setStatusLayer] = useState<HTMLElement | null>(null);
  return (
    <div
      className='size-full'
      data-preview-background
      onPointerDownCapture={(event) => {
        backgroundPressed.current = isBackground(event.target);
      }}
      onClick={(event) => {
        if (backgroundPressed.current && isBackground(event.target)) onClose();
        backgroundPressed.current = false;
      }}
    >
      <FilePreviewToolbar
        kind='Document'
        zoom={
          zoom
            ? {
                fitted: zoom.fitted,
                fit: () => zoom.fit(),
                zoomIn: () => zoom.zoomBy(1.25),
                zoomOut: () => zoom.zoomBy(1 / 1.25),
              }
            : {
                fitted: stageFitted,
                fit: () => stage.current?.fit(),
                zoomIn: () => stage.current?.zoomBy(1.25),
                zoomOut: () => stage.current?.zoomBy(1 / 1.25),
              }
        }
        onClose={onClose}
      >
        {navigation}
      </FilePreviewToolbar>
      <div
        ref={viewport}
        data-preview-background
        role='group'
        aria-label='Document viewport'
        style={rendererZoom ? undefined : { scrollbarGutter: 'stable' }}
        className={`${VIEWPORT_BOX} overscroll-contain rounded-xl text-white ${rendererZoom ? 'overflow-hidden' : 'overflow-auto'}`}
      >
        <PreviewStatusLayer value={statusLayer}>
          {rendererZoom ? (
            children
          ) : (
            <div
              ref={extent}
              data-preview-background
              style={{ position: 'relative', overflow: 'clip' }}
            >
              <div
                ref={content}
                data-preview-content={contentSelector ? undefined : true}
                data-preview-background={contentSelector ? true : undefined}
                style={{
                  position: 'absolute',
                  transformOrigin: '0 0',
                }}
              >
                {children}
              </div>
            </div>
          )}
        </PreviewStatusLayer>
      </div>
      <div
        ref={setStatusLayer}
        className={`${VIEWPORT_BOX} pointer-events-none flex items-center justify-center`}
      />
    </div>
  );
}
