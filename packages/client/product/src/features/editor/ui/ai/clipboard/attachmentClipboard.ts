import { generateId } from '@repo/shared';
import { Fragment, Slice, type Node } from 'prosemirror-model';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { ResolveAttachmentPreview } from '../AiAttachmentTrigger';

/** A sent attachment can be read lazily through the same authorized preview resolver. */
export function clipboardAttachment(
  attachment: AiAttachmentRef,
  resolve?: ResolveAttachmentPreview,
): AiAttachmentRef {
  if (
    attachment.file ||
    attachment.path ||
    attachment.kind === 'link' ||
    (!resolve && !attachment.previewUrl)
  )
    return attachment;
  return {
    ...attachment,
    file: {
      name: attachment.name,
      size: 0,
      async toFile() {
        const source = resolve
          ? await resolve(attachment)
          : { src: attachment.previewUrl! };
        if (!source || ('kind' in source && source.kind === 'external'))
          throw new Error('ATTACHMENT_UPLOAD_UNREADABLE');
        const response = await fetch(source.src);
        if (!response.ok) throw new Error('ATTACHMENT_UPLOAD_UNREADABLE');
        const blob = await response.blob();
        return new File([blob], attachment.name, { type: blob.type });
      },
    },
  };
}

function mapNodes(slice: Slice, map: (node: Node) => Node): Slice {
  const visit = (fragment: Fragment): Fragment => {
    const nodes: Node[] = [];
    fragment.forEach((node) =>
      nodes.push(map(node.isLeaf ? node : node.copy(visit(node.content)))),
    );
    return Fragment.fromArray(nodes);
  };
  return new Slice(visit(slice.content), slice.openStart, slice.openEnd);
}

export function captureAttachmentNodes(
  slice: Slice,
  attachments: readonly AiAttachmentRef[],
): Slice {
  const files = new Map(attachments.map((file) => [file.id, file]));
  return mapNodes(slice, (node) =>
    node.type.name === 'attachment'
      ? node.type.create(
          { ...node.attrs, file: files.get(node.attrs.id) ?? node.attrs.file },
          node.content,
          node.marks,
        )
      : node,
  );
}

/** Each paste gets independent draft identities and draft-owned preview URLs. */
export function restoreAttachmentNodes(slice: Slice): Slice {
  const files = new Map<string, AiAttachmentRef>();
  return mapNodes(slice, (node) => {
    if (node.type.name !== 'attachment') return node;
    const original: AiAttachmentRef | null = node.attrs.file;
    if (!original) return node;
    let file = files.get(original.id);
    if (!file) {
      const { previewUrl, ...rest } = original;
      file = {
        ...rest,
        id: `attachment-${generateId()}`,
        ...(previewUrl && (!original.file || !previewUrl.startsWith('blob:'))
          ? { previewUrl }
          : {}),
      };
      files.set(original.id, file);
    }
    return node.type.create(
      { ...node.attrs, id: file.id, file },
      node.content,
      node.marks,
    );
  });
}
