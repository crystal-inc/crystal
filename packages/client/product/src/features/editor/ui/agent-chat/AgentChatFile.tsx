import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { filePreviewKind } from '@/shared/file-preview/filePreviewKind';
import { ChatClipboardAttachment } from '../ai/clipboard/ChatClipboardAttachment';
import { FilePreview } from '@/shared/file-preview/FilePreview';
import { useState } from 'react';
import type { AgentLocalFile } from '@repo/api-contracts';

export type AgentPreviewFile = AgentLocalFile &
  Readonly<{
    previewUrl: string;
    posterUrl?: string;
    canOpenExternally?: boolean;
  }>;

/** Media shares the chat viewer; other formats open through the platform. */
export function AgentChatFile({
  file,
  alt,
  open,
  refresh,
}: Readonly<{
  file: AgentPreviewFile;
  alt?: string;
  open(): Promise<void>;
  refresh(): Promise<AgentPreviewFile | null>;
}>) {
  const [failed, setFailed] = useState(false);
  const [missing, setMissing] = useState(false);
  const [externalFailed, setExternalFailed] = useState(false);
  const failedPreview = async (source: 'media' | 'poster' = 'media') => {
    const current = await refresh().catch(() => null);
    if (!current) setMissing(true);
    else if (source === 'media') setFailed(true);
  };
  if (missing) return null;
  const className =
    'inline-block h-24 max-w-full rounded-[8px] border border-[var(--panel-separator)] object-contain';
  const kind = filePreviewKind(file.name, file.mediaType, file.byteLength);
  if (!failed && kind)
    return (
      <ChatClipboardAttachment
        attachment={{
          id: `${file.deviceId}:${file.path}`,
          name: file.name,
          kind: kind === 'image' ? 'image' : 'file',
          previewUrl: file.previewUrl,
        }}
        resolvePreview={async () => {
          const current = await refresh();
          return current ? { kind, src: current.previewUrl } : null;
        }}
      >
        <FilePreview
          kind={kind}
          src={file.previewUrl}
          posterUrl={file.posterUrl}
          alt={alt ?? file.name}
          className={
            kind === 'image' || kind === 'video' ? className : undefined
          }
          onError={() => void failedPreview()}
          onPosterError={() => void failedPreview('poster')}
        />
      </ChatClipboardAttachment>
    );
  if (!failed && file.mediaType.startsWith('audio/'))
    return (
      <audio
        src={file.previewUrl}
        aria-label={alt ?? file.name}
        controls
        preload='metadata'
        className='max-w-full'
        onError={() => void failedPreview()}
      />
    );
  const caption = alt || file.name;
  return file.canOpenExternally === true && !externalFailed ? (
    <button
      type='button'
      className={`inline-flex max-w-full cursor-pointer rounded-lg px-3 py-2 text-label text-foreground-secondary hover:bg-app-control-hover ${FIELD_SURFACE_CLASS}`}
      onClick={() => void open().catch(() => setExternalFailed(true))}
    >
      {caption}
    </button>
  ) : (
    <span className='text-label text-foreground-secondary'>{caption}</span>
  );
}
