import { useRef, useState, type ReactNode } from 'react';
import {
  FloatingPortal,
  safePolygon,
  useHover,
  useInteractions,
  useOverlay,
} from '@repo/ui-kit/overlays';
import { File, ImageIcon, VideoIcon } from '@repo/ui-kit/icons';
import { FileViewer } from '@/shared/file-preview/FileViewer';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

import {
  filePreviewKind,
  type FilePreviewKind,
} from '@/shared/file-preview/filePreviewKind';

export type AttachmentPreviewSource =
  | {
      kind: FilePreviewKind;
      src: string;
      posterUrl?: string;
      openExternal?(): Promise<void>;
    }
  | { kind: 'external'; open(): Promise<void> };
export type ResolveAttachmentPreview = (
  attachment: AiAttachmentRef,
) => Promise<AttachmentPreviewSource | null>;

export function AiAttachmentIcon({
  attachment,
  size = 12,
  className,
}: {
  attachment: AiAttachmentRef;
  size?: number;
  className?: string;
}) {
  const props = { 'aria-hidden': true as const, size, className };
  if (attachment.kind === 'image') return <ImageIcon {...props} />;
  if (/\.(?:mp4|mov|m4v|webm|mkv)$/i.test(attachment.name))
    return <VideoIcon {...props} />;
  return <File {...props} />;
}

/** The same floating preview serves inline references and the attachment tray. */
export function AiAttachmentTrigger({
  attachment,
  children,
  className,
  resolvePreview,
  mode = 'tray',
}: {
  attachment: AiAttachmentRef;
  children: ReactNode;
  className?: string;
  resolvePreview?: ResolveAttachmentPreview;
  mode?: 'inline' | 'tray';
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const [resolved, setResolved] = useState<AttachmentPreviewSource | null>(
    null,
  );
  const resolving = useRef<Promise<AttachmentPreviewSource | null> | null>(
    null,
  );
  const [failedOriginal, setFailedOriginal] = useState<string | null>(null);
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const candidate: AttachmentPreviewSource | null =
    resolved ??
    (attachment.previewUrl && filePreviewKind(attachment.name)
      ? { kind: filePreviewKind(attachment.name)!, src: attachment.previewUrl }
      : null);
  const source =
    candidate &&
    candidate.kind !== 'external' &&
    candidate.src === failedOriginal
      ? candidate.openExternal
        ? { kind: 'external' as const, open: candidate.openExternal }
        : null
      : candidate;
  const media = source?.kind === 'external' ? null : source;
  const thumbnail = media?.kind === 'image' ? media.src : media?.posterUrl;
  const showThumbnail = thumbnail && thumbnail !== failedSource;
  const resolveSource = () => {
    if (resolving.current) return resolving.current;
    if (!resolvePreview) return Promise.resolve(source);
    const request = resolvePreview(attachment);
    resolving.current = request;
    void request.then(
      (source) => {
        resolving.current = null;
        setResolved(source);
      },
      () => {
        resolving.current = null;
      },
    );
    return request;
  };
  const preview = () => {
    // A failed attempt must not retire a file that can load on the next open.
    setFailedOriginal(null);
    setFailedSource(null);
    void resolveSource().catch(() => undefined);
  };
  const {
    context,
    setFloating,
    getReferenceProps,
    getFloatingProps,
    floatingStyles,
  } = useOverlay({
    open: previewOpen && !open,
    onOpenChange: (visible) => {
      setPreviewOpen(visible);
      if (visible) preview();
    },
    anchor,
    placement: 'top-start',
    gap: 8,
    dismiss: { outsidePress: true },
  });
  const hover = useHover(context, {
    enabled: mode === 'tray' && !open,
    handleClose: safePolygon(),
  });
  const {
    getReferenceProps: getHoverReferenceProps,
    getFloatingProps: getHoverFloatingProps,
  } = useInteractions([hover]);
  const openViewer = async (requestedSource = source) => {
    setPreviewOpen(false);
    setFailedOriginal(null);
    setFailedSource(null);
    // A direct tray click may precede hover/focus resolution. Never open the
    // picked-file fallback before its host supplies the original and poster.
    let ready = requestedSource;
    try {
      if (
        ready?.kind !== 'external' &&
        (resolving.current || (resolvePreview && !resolved))
      )
        ready = await resolveSource();
      if (ready?.kind === 'external') await ready.open();
      else if (ready) setOpen(true);
    } catch {
      setResolved(null);
    }
  };
  const width = 173;
  const height = 130;
  return (
    <>
      <button
        ref={setAnchor}
        {...getReferenceProps(getHoverReferenceProps())}
        type='button'
        aria-label={`Preview ${attachment.name}`}
        className={className}
        onFocus={() => {
          if (mode === 'tray') {
            setPreviewOpen(true);
            preview();
          }
        }}
        onBlur={(event) => {
          if (
            mode === 'tray' &&
            !(
              event.relatedTarget instanceof Element &&
              event.relatedTarget.closest('[data-attachment-preview]')
            )
          )
            setPreviewOpen(false);
        }}
        onMouseDown={(event) => event.preventDefault()}
        aria-expanded={previewOpen || open}
        aria-haspopup='dialog'
        onClick={() => {
          if (mode === 'inline') {
            setPreviewOpen(!previewOpen);
            preview();
          } else void openViewer(candidate);
        }}
      >
        {children}
      </button>
      {previewOpen && !open ? (
        <FloatingPortal>
          <div
            ref={setFloating}
            {...getFloatingProps(getHoverFloatingProps())}
            data-attachment-preview
            aria-label={`Attachment preview: ${attachment.name}`}
            className='max-w-[calc(100vw-24px)] rounded-xl border border-border/60 bg-app-surface p-2 shadow-lg'
            style={{ ...floatingStyles, zIndex: 50 }}
          >
            {showThumbnail ? (
              <button
                type='button'
                aria-label={`Open ${source?.kind ?? 'image'}: ${attachment.name}`}
                className='block cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-foreground'
                onClick={() => void openViewer()}
              >
                <img
                  src={thumbnail}
                  alt={attachment.name}
                  decoding='async'
                  onError={() => setFailedSource(thumbnail)}
                  className='block rounded-lg object-cover'
                  style={{
                    minWidth: 40,
                    minHeight: 40,
                    maxWidth: `min(${width}px, calc(100vw - 40px))`,
                    maxHeight: `min(${height}px, calc(100vh - 40px))`,
                  }}
                />
              </button>
            ) : (
              <button
                type='button'
                disabled={!source}
                onClick={() => void openViewer()}
                aria-label={
                  source?.kind === 'external'
                    ? `Open in default app: ${attachment.name}`
                    : `Open document: ${attachment.name}`
                }
                className='flex max-w-full flex-col items-center justify-center gap-1.5 px-2 text-app-label-faint enabled:cursor-pointer'
                style={{ width: 88, height: 64 }}
              >
                <AiAttachmentIcon attachment={attachment} size={20} />
                <span className='max-w-full truncate text-label'>
                  {attachment.name}
                </span>
              </button>
            )}
          </div>
        </FloatingPortal>
      ) : null}
      {open && media ? (
        <FileViewer
          kind={media.kind}
          src={media.src}
          posterUrl={media.posterUrl}
          alt={attachment.name}
          onClose={() => setOpen(false)}
          onError={() => {
            setFailedOriginal(media.src);
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
