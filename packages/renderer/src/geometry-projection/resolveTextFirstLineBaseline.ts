import { hasComponent, type BaseNode } from "@repo/engine/nodes";
import { firstLineBaselineOffset } from "../shapes/text/baseline";
import { layoutTextDoc } from "../shapes/text/layout";
import type { GeometryProjectionEnvironment } from "./environment";

/**
 * Resolve a text node's first-line baseline through the renderer's canonical
 * text layout while using only the caller-supplied projection environment.
 */
export function resolveTextFirstLineBaseline(
  node: BaseNode,
  environment: GeometryProjectionEnvironment,
): number | null | undefined {
  if (!hasComponent(node, "text")) return undefined;
  const text = node.components.text;
  const layout = layoutTextDoc(text.doc, {
    boxWidth: node.components.transform.width,
    boxHeight: node.components.transform.height,
    autoResize: text.autoResize,
    verticalAlign: text.verticalAlign,
    textTruncation: text.textTruncation,
    maxLines: text.maxLines,
  }, environment);
  return firstLineBaselineOffset(layout) ?? null;
}
