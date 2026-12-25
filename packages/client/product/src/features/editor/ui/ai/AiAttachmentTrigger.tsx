import { useRef, useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  capHeightOnly,
  MENU_LAYER_CLASS_NAME,
  MenuCard,
  OverlayPortal,
  Tooltip,
  useOverlay,
} from '@repo/ui-kit/overlays';
import { File, Folder, ImageIcon, VideoIcon } from '@repo/ui-kit/icons';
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
  if (attachment.kind === 'folder') return <Folder {...props} />;
  if (attachment.kind === 'image') return <ImageIcon {...props} />;
  if (/\.(?:mp4|mov|m4v|webm|mkv)$/i.test(attachment.name))
    return <VideoIcon {...props} />;
  return <File {...props} />;
}

/**
 * A still picture of `attachment` to show at rest: its own picked preview
 * when it is an image, else the image or video poster the host resolves for
 * it. `null` while unknown, for a document, or once the picture fails to load
 * (`onError`).
 */
export function useAttachmentThumbnail(
  attachment: AiAttachmentRef,
  resolvePreview?: ResolveAttachmentPreview,
): { src: string | null; onError(): void } {
  const own =
    attachment.kind === 'image' && attachment.previewUrl
      ? attachment.previewUrl
      : null;
  const [resolved, setResolved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useMountEffect(() => {
    if (own || !resolvePreview || attachment.kind === 'folder') return;
    let live = true;
    resolvePreview(attachment).then(
      (source) => {
        if (!live || !source || source.kind === 'external') return;
        setResolved(
          source.kind === 'image' ? source.src : (source.posterUrl ?? null),
        );
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  });
  const src = own ?? resolved;
  return {
    src: src !== null && src !== failed ? src : null,
    onError: () => setFailed(src),
  };
}

/** Folders are context references, never previewable media. */
export function AiAttachmentTrigger(props: {
  attachment: AiAttachmentRef;
  children: ReactNode;
  className?: string;
  resolvePreview?: ResolveAttachmentPreview;
}) {
  if (props.attachment.kind === 'folder')
    return (
      <Tooltip description={props.attachment.path ?? ''}>
        <span className={props.className} style={{ cursor: 'default' }}>
          {props.children}
        </span>
      </Tooltip>
    );
  return <FileAttachmentTrigger {...props} />;
}

/** The same floating preview serves inline references and the attachment tray. */
function FileAttachmentTrigger({
  attachment,
  children,
  className,
  resolvePreview,
}: {
  attachment: AiAttachmentRef;
  children: ReactNode;
  className?: string;
  resolvePreview?: ResolveAttachmentPreview;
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
    nodeId,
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
    applySize: capHeightOnly,
    dismiss: { outsidePress: true },
  });
  const openViewer = async (requestedSource = source) => {
    setPreviewOpen(false);
    setFailedOriginal(null);
    setFailedSource(null);
    // The preview can be clicked while its source is still resolving. Wait
    // for the host's original and poster instead of opening the picked fallback.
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
  const sourceHint = attachment.path ?? attachment.url;
  const tooltip = previewOpen || open ? '' : (sourceHint ?? attachment.name);
  const hint = sourceHint ? { description: tooltip } : { text: tooltip };
  return (
    <>
      <Tooltip {...hint}>
        <button
          ref={setAnchor}
          {...getReferenceProps()}
          type='button'
          aria-label={`Preview ${attachment.name}`}
          className={className}
          onMouseDown={(event) => event.preventDefault()}
          aria-expanded={previewOpen || open}
          aria-haspopup='dialog'
          onClick={() => {
            setPreviewOpen(!previewOpen);
            if (!previewOpen) preview();
          }}
        >
          {children}
        </button>
      </Tooltip>
      {previewOpen && !open ? (
        <OverlayPortal nodeId={nodeId}>
          <div
            ref={setFloating}
            {...getFloatingProps()}
            data-attachment-preview
            aria-label={`Attachment preview: ${attachment.name}`}
            className={MENU_LAYER_CLASS_NAME}
            style={floatingStyles}
          >
            <MenuCard className='max-w-[calc(100vw-24px)]'>
              {showThumbnail ? (
                <button
                  type='button'
                  aria-label={`Open ${source?.kind ?? 'image'}: ${attachment.name}`}
                  className='block cursor-zoom-in rounded-[8px] focus-visible:outline-2 focus-visible:outline-foreground'
                  onClick={() => void openViewer()}
                >
                  <img
                    src={thumbnail}
                    alt={attachment.name}
                    decoding='async'
                    onError={() => setFailedSource(thumbnail)}
                    className='block rounded-[8px] object-cover'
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
            </MenuCard>
          </div>
        </OverlayPortal>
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
