import { useState } from 'react';
import { FileViewer } from './FileViewer';
import type { FilePreviewKind } from './filePreviewKind';
import { Play } from '@repo/ui-kit/icons';

/** One original-source media preview shared by every chat surface. */
export function FilePreview({
  src,
  alt,
  className,
  onError,
  kind = 'image',
  posterUrl,
  onPosterError,
}: {
  kind?: FilePreviewKind;
  posterUrl?: string;
  onPosterError?(): void;
  src: string;
  alt: string;
  className?: string;
  onError?(): void;
}) {
  const [failedPoster, setFailedPoster] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type='button'
        aria-label={`Open ${kind}: ${alt || kind}`}
        aria-haspopup='dialog'
        aria-expanded={open}
        className='relative inline-flex max-w-full shrink-0 cursor-zoom-in rounded-[inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground'
        onClick={() => setOpen(true)}
      >
        {kind !== 'image' && kind !== 'video' ? (
          <span
            className={`inline-flex items-center rounded-[8px] border border-border bg-app-surface px-3 py-2 text-label text-foreground-secondary ${className ?? ''}`}
          >
            {alt}
          </span>
        ) : kind === 'image' ? (
          <img src={src} alt={alt} className={className} onError={onError} />
        ) : (
          <>
            {posterUrl && failedPoster !== posterUrl ? (
              <img
                src={posterUrl}
                loading='lazy'
                decoding='async'
                alt={alt}
                className={className}
                onError={() => {
                  setFailedPoster(posterUrl);
                  onPosterError?.();
                }}
              />
            ) : (
              <span
                aria-hidden='true'
                className={`aspect-video bg-app-surface ${className ?? ''}`}
              />
            )}
            <span className='pointer-events-none absolute inset-0 flex items-center justify-center'>
              <span className='flex size-8 items-center justify-center rounded-full bg-app-surface/80 text-foreground'>
                <Play aria-hidden='true' size={18} />
              </span>
            </span>
          </>
        )}
      </button>
      {open ? (
        <FileViewer
          key={`${kind}:${src}`}
          kind={kind}
          posterUrl={failedPoster === posterUrl ? undefined : posterUrl}
          src={src}
          alt={alt}
          onClose={() => setOpen(false)}
          onError={onError}
        />
      ) : null}
    </>
  );
}
