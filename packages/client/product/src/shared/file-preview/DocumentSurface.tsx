import { useMountEffect } from '@repo/shared/react';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPreviewStage, type PreviewFlow } from './previewStage';
import { FilePreviewToolbar } from './FilePreviewToolbar';

export interface DocumentRendererProps {
  src: string;
  name: string;
  onClose(): void;
  onError?(error?: unknown): void;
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

export function DocumentSurface({
  children,
  onClose,
  navigation,
  flow = 'viewport',
  scrollport,
  contentSelector,
}: {
  children: ReactNode;
  onClose(): void;
  navigation?: ReactNode;
  flow?: PreviewFlow;
  scrollport?: RefObject<HTMLElement | null>;
  /** The renderer's actual page/widget surfaces; its surrounding layout is background. */
  contentSelector?: string;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const extent = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stage = useRef<ReturnType<typeof createPreviewStage> | null>(null);
  const [fitted, setFitted] = useState(true);
  const backgroundPressed = useRef(false);
  const isBackground = (target: EventTarget | null) =>
    target instanceof Element &&
    !!target
      .closest(
        `[data-preview-background], [data-preview-content]${contentSelector ? `, ${contentSelector}` : ''}`,
      )
      ?.hasAttribute('data-preview-background');
  useMountEffect(() => {
    const controller = createPreviewStage(
      viewport.current!,
      extent.current!,
      content.current!,
      flow,
      setFitted,
      () => scrollport?.current ?? null,
    );
    stage.current = controller;
    return () => {
      controller.dispose();
      stage.current = null;
    };
  });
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
        zoom={{
          fitted,
          fit: () => stage.current?.fit(),
          zoomIn: () => stage.current?.zoomBy(1.25),
          zoomOut: () => stage.current?.zoomBy(1 / 1.25),
        }}
        onClose={onClose}
      >
        {navigation}
      </FilePreviewToolbar>
      <div
        ref={viewport}
        data-preview-background
        role='group'
        aria-label='Document viewport'
        style={{ scrollbarGutter: 'stable' }}
        className='absolute inset-x-4 bottom-4 top-14 overflow-auto overscroll-contain rounded-xl text-white'
      >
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
      </div>
    </div>
  );
}
