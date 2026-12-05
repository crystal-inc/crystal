import type { SceneGraphLike } from '@repo/engine/scene';

/** render-core's floor and ceiling for one export's text budget (`render/engine/export/request.rs`). */
const DEFAULT_EXPORT_TEXT_WORKING_BYTES = 32 * 1024 * 1024;
const MAX_EXPORT_TEXT_WORKING_BYTES = 512 * 1024 * 1024;

/**
 * Text-layout working memory render-core's raster export admits for this scene's text, by
 * render-core's own admission rule (`render/text/layout.rs`: a 64 KiB allowance per constructed
 * paragraph plus 256 bytes per input byte, every pass admitted up front — two passes covers a
 * truncation re-fit or a text stroke).
 */
export function sceneTextLayoutBytes(graph: SceneGraphLike): number {
  const PARAGRAPH_BYTES = 64 * 1024;
  const INPUT_BYTES_PER_BYTE = 256;
  const PASSES = 2;
  let bytes = 0;
  for (const node of graph.getAllNodes().values()) {
    if (!node.components.text) continue;
    const stats = textBodyStats(graph, node.id);
    bytes +=
      PASSES *
      (Math.max(stats.blocks, 1) * PARAGRAPH_BYTES +
        stats.characters * 4 * INPUT_BYTES_PER_BYTE);
  }
  return bytes;
}

/**
 * The text budget a raster export drawing this whole scene asks render-core for. The export's
 * default (32 MiB) holds ~500 paragraphs; this is what the scene's text needs with a quarter of
 * headroom, never below that default and never above render-core's ceiling.
 */
export function sceneTextWorkingBytes(graph: SceneGraphLike): number {
  const wanted = Math.ceil(sceneTextLayoutBytes(graph) * 1.25);
  return Math.min(
    MAX_EXPORT_TEXT_WORKING_BYTES,
    Math.max(DEFAULT_EXPORT_TEXT_WORKING_BYTES, wanted),
  );
}

/** Block count and character count of a text node's body. */
export function textBodyStats(
  graph: SceneGraphLike,
  id: string,
): { blocks: number; characters: number } {
  let blocks = 0;
  let characters = 0;
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const { type, text, content } = node as {
      type?: unknown;
      text?: unknown;
      content?: unknown;
    };
    if (type === 'paragraph' || type === 'list_item') blocks += 1;
    if (typeof text === 'string') characters += text.length;
    if (Array.isArray(content)) for (const child of content) visit(child);
  };
  visit(graph.readTextBody(id));
  return { blocks, characters };
}
