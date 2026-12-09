import { generateId } from '@repo/shared';
import type { PickedFile } from '@/platform';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

const IMAGE_EXTENSION = /\.(?:jpe?g|png|webp|gif|avif|heic|heif|bmp|tiff?)$/i;

export function attachmentFromPickedFile(file: PickedFile): AiAttachmentRef {
  const reference = file.localReference;
  if (file.kind === 'directory' || file.mediaType === 'inode/directory') {
    return {
      id: `attachment-${generateId()}`,
      name: file.name,
      kind: 'folder',
      ...(reference ? { path: reference.path } : {}),
    };
  }
  return {
    id: `attachment-${generateId()}`,
    name: file.name,
    kind:
      IMAGE_EXTENSION.test(file.name) ||
      (file.mediaType?.startsWith('image/') &&
        file.mediaType !== 'image/svg+xml')
        ? 'image'
        : 'file',
    file,
    ...(reference ? { path: reference.path } : {}),
    ...(reference?.previewUrl ? { previewUrl: reference.previewUrl } : {}),
  };
}

export function normalizeLinkInput(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const url = new URL(
      /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`,
    );
    return (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function attachmentFromLink(url: string): AiAttachmentRef {
  const parsed = new URL(url);
  return {
    id: `attachment-${generateId()}`,
    name: `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`,
    kind: 'link',
    url: parsed.href,
  };
}

const identity = (item: AiAttachmentRef): string =>
  item.path ?? item.url ?? item.id;

export function mergeAttachments(
  current: readonly AiAttachmentRef[],
  selected: readonly AiAttachmentRef[],
): readonly AiAttachmentRef[] {
  const seen = new Set(current.map(identity));
  return [
    ...current,
    ...selected.filter((item) => {
      if (seen.has(identity(item))) return false;
      seen.add(identity(item));
      return true;
    }),
  ];
}
