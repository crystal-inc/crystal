import { generateId } from '@repo/shared';
import { Fragment, Slice, type Node } from 'prosemirror-model';
import type { CanvasReference } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import { readCanvasReferenceLabel } from '@/features/agent/application/canvasReferenceLabel';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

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

export function captureComposerClipboard(
  slice: Slice,
  attachments: readonly AiAttachmentRef[],
  workspace: WorkspaceDoc | null,
  documentKey: string,
): Slice {
  const files = new Map(attachments.map((file) => [file.id, file]));
  return mapNodes(slice, (node) => {
    switch (node.type.name) {
      case 'attachment':
        return node.type.create({
          ...node.attrs,
          file: files.get(node.attrs.id) ?? node.attrs.file,
        });
      case 'canvasReference': {
        const reference: CanvasReference = node.attrs.reference;
        return node.type.create({
          documentKey,
          reference: {
            ...reference,
            label: readCanvasReferenceLabel(workspace, reference),
          },
        });
      }
      default:
        return node;
    }
  });
}

/** Each paste gets independent draft identities and draft-owned preview URLs. */
export function restoreComposerClipboard(
  slice: Slice,
  attachmentsEnabled: boolean,
  documentKey: string,
): Slice {
  const files = new Map<string, AiAttachmentRef>();
  return mapNodes(slice, (node) => {
    if (
      node.type.name === 'canvasReference' &&
      node.attrs.documentKey !== documentKey
    )
      return node.type.schema.text(`[${node.attrs.reference.label}]`);
    if (node.type.name !== 'attachment') return node;
    const original: AiAttachmentRef | null = node.attrs.file;
    if (!original) return node;
    if (!attachmentsEnabled)
      return node.type.schema.text(original.name || 'Attachment');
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
