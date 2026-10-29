import { useMountEffect } from '@repo/shared/react';
import { useRef, useState, type ReactNode } from 'react';
import { createPreviewStage } from './previewStage';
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
}: {
  children: ReactNode;
  onClose(): void;
  navigation?: ReactNode;
  flow?: 'pages' | 'viewport';
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const extent = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stage = useRef<ReturnType<typeof createPreviewStage> | null>(null);
  const [fitted, setFitted] = useState(true);
  useMountEffect(() => {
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
  return (
    <div
      className='size-full'
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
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
        role='group'
        aria-label='Document viewport'
        style={{ scrollbarGutter: 'stable' }}
        className='absolute inset-x-4 bottom-4 top-14 overflow-auto overscroll-contain rounded-xl text-white'
      >
        <div ref={extent} style={{ position: 'relative', overflow: 'clip' }}>
          <div
            ref={content}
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
