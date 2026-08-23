import { generateId } from '@repo/shared';
import type { LocalFileReference } from '@repo/product/platform';
import type { AiAttachmentRef } from '@/features/editor/templates/primary/WorkSpaceContext';

const IMAGE_EXTENSION = /\.(?:avif|gif|jpe?g|png|svg|webp)$/i;

export function attachmentFromLocalFile(
  reference: LocalFileReference,
): AiAttachmentRef {
  return {
    id: `attachment-${generateId()}`,
    path: reference.path,
    name: reference.name,
    kind: IMAGE_EXTENSION.test(reference.name) ? 'image' : 'file',
    ...(reference.previewUrl ? { previewUrl: reference.previewUrl } : {}),
  };
}

export function mergeAttachments(
  current: readonly AiAttachmentRef[],
  selected: readonly AiAttachmentRef[],
): readonly AiAttachmentRef[] {
  const paths = new Set(current.map((item) => item.path));

  return [
    ...current,
    ...selected.filter((item) => {
      if (paths.has(item.path)) return false;
      paths.add(item.path);
      return true;
    }),
  ];
}
