import { useRef } from 'react';
import './FileViewer.css';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { MediaViewport } from './MediaViewport';
import type { FilePreviewKind } from './filePreviewKind';
import DocumentViewport from './DocumentViewport';

/** One modal and platform-neutral source boundary for every chat file preview. */
export function FileViewer({
  src,
  kind,
  posterUrl,
  alt,
  onClose,
  onError,
}: {
  kind: FilePreviewKind;
  src: string;
  posterUrl?: string;
  alt: string;
  onClose(): void;
  onError?(error?: unknown): void;
}) {
  const initialFocusRef = useRef<HTMLDivElement>(null);
  const media = kind === 'image' || kind === 'video';
  return (
    <Dialog
      open
      onClose={onClose}
      ariaLabel={alt || `${kind} preview`}
      surface='bare'
      closeOnOutsideClick
      initialFocus={kind === 'video' ? initialFocusRef : undefined}
      backdropClassName='bg-black/80 cursor-default'
      className={`file-viewer${media ? '' : ' file-viewer--document'}`}
    >
      {kind === 'image' || kind === 'video' ? (
        <MediaViewport
          kind={kind}
          initialFocusRef={initialFocusRef}
          src={src}
          posterUrl={posterUrl}
          alt={alt}
          onClose={onClose}
          onError={onError}
        />
      ) : (
        <DocumentViewport
          kind={kind}
          src={src}
          name={alt}
          onClose={onClose}
          onError={onError}
        />
      )}
    </Dialog>
  );
}
