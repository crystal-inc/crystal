import type { BaseNode } from '@repo/engine/nodes';
import { stageImageNodeAssets } from '@repo/engine/import';
import { computeImageHash, decodeDataUrl } from '@repo/shared';
import type { WorkspaceImageResource } from '@repo/workspace';

/** Lower self-contained captured inline bytes through the existing import protocol. */
export function materializeClipboardImages(nodes: readonly BaseNode[]): {
  nodes: readonly BaseNode[];
  images: readonly WorkspaceImageResource[];
} {
  const inline = new Map<string, string>();
  const images = new Map<string, Uint8Array>();
  // Deduplicate immutable URL payloads before invoking the existing image-node pass.
  const representatives = new Map<string, BaseNode>();
  for (const node of nodes) {
    const src = node.components.image?.src;
    if (src?.startsWith('data:') && !representatives.has(src))
      representatives.set(src, node);
  }
  const staged = stageImageNodeAssets([...representatives.values()]);
  if (staged.failures.length > 0)
    throw new Error('Cannot transfer malformed inline image bytes');
  for (const [src, node] of representatives)
    inline.set(src, staged.imageNodeAssets.get(node.id)!);
  for (const [id, bytes] of staged.assets) images.set(id, bytes);

  // Image paints use the same decoder/hash protocol but live in collections.
  for (const node of nodes)
    for (const item of [
      ...(node.components.fills?.fills ?? []),
      ...(node.components.strokes?.strokes ?? []),
    ]) {
      if (
        item.paint.type !== 'image' ||
        !item.paint.imageHash.startsWith('data:') ||
        inline.has(item.paint.imageHash)
      )
        continue;
      const decoded = decodeDataUrl(item.paint.imageHash);
      if (!decoded.ok)
        throw new Error('Cannot transfer malformed inline image paint bytes');
      const id = computeImageHash(decoded.bytes);
      inline.set(item.paint.imageHash, id);
      images.set(id, decoded.bytes);
    }
  if (inline.size === 0) return { nodes, images: [] };
  return {
    nodes: nodes.map((node) => {
      const c = node.components;
      const imageId = c.image ? inline.get(c.image.src) : undefined;
      const fills = c.fills?.fills.map((fill) => {
        if (fill.paint.type !== 'image') return fill;
        const id = inline.get(fill.paint.imageHash);
        return id ? { ...fill, paint: { ...fill.paint, imageHash: id } } : fill;
      });
      const strokes = c.strokes?.strokes.map((stroke) => {
        if (stroke.paint.type !== 'image') return stroke;
        const id = inline.get(stroke.paint.imageHash);
        return id
          ? { ...stroke, paint: { ...stroke.paint, imageHash: id } }
          : stroke;
      });
      if (
        !imageId &&
        !fills?.some((fill, index) => fill !== c.fills!.fills[index]) &&
        !strokes?.some((stroke, index) => stroke !== c.strokes!.strokes[index])
      )
        return node;
      return {
        ...node,
        components: {
          ...c,
          ...(imageId && c.image
            ? { image: { ...c.image, src: imageId } }
            : {}),
          ...(fills && c.fills ? { fills: { ...c.fills, fills } } : {}),
          ...(strokes && c.strokes
            ? { strokes: { ...c.strokes, strokes } }
            : {}),
        },
      };
    }),
    images: [...images].map(([id, bytes]) => ({ id, bytes })),
  };
}
