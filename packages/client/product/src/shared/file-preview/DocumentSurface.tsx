import { useMountEffect } from '@repo/shared/react';
import type { ReactNode } from 'react';
import {
  FilePreviewToolbar,
  type PreviewZoomControls,
} from './FilePreviewToolbar';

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
  zoom,
  onClose,
  navigation,
}: {
  children: ReactNode;
  onClose(): void;
  zoom?: PreviewZoomControls;
  navigation?: ReactNode;
}) {
  return (
    <div
      className='size-full'
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <FilePreviewToolbar kind='Document' zoom={zoom} onClose={onClose}>
        {navigation}
      </FilePreviewToolbar>
      <div
        role='group'
        aria-label='Document viewport'
        className='absolute inset-x-4 bottom-4 top-14 overflow-hidden rounded-xl border border-border bg-app-surface text-foreground'
      >
        {children}
      </div>
    </div>
  );
}
