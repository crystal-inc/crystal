import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import { layoutTextDoc } from '../shapes/text/layout';
import { firstLineBaselineOffset } from '../shapes/text/baseline';
import { getActiveTextLayoutSource } from '../render-core/readback/activeTextLayoutSource';
import type { LayoutResult } from '../shapes/text/types';

/** Shared baseline oracle for committed and projected auto-layout passes. */
export function resolveAutoLayoutBaselineOffset(node: BaseNode): number | null | undefined {
  if (!hasComponent(node, 'text')) return undefined;
  const source = getActiveTextLayoutSource();
  let layout: LayoutResult | null;
  if (source) {
    layout = source.getLayoutSnapshot(node.id);
  } else {
    const text = node.components.text;
    layout = layoutTextDoc(text.doc, {
      boxWidth: node.components.transform.width,
      boxHeight: node.components.transform.height,
      autoResize: text.autoResize,
      verticalAlign: text.verticalAlign,
      textTruncation: text.textTruncation,
      maxLines: text.maxLines,
    });
  }
  if (!layout) return null;
  return firstLineBaselineOffset(layout) ?? null;
}
