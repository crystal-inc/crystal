import { hasComponent, type BaseNode } from "@repo/engine/nodes";
import { firstLineBaselineOffset } from "../shapes/text/baseline";
import { layoutTextDoc } from "../shapes/text/layout";
import type { GeometryProjectionEnvironment } from "./environment";

/**
 * Resolve a text node's first-line baseline through the IN-THREAD text layout,
 * using only the caller-supplied projection environment.
 *
 * **This is the baseline oracle an EXPLICIT `GeometryProjectionEnvironment` may
 * name, and it is not the one the editor canvas uses.** The canvas resolves a
 * baseline from `TextLayoutMetrics.firstLine.baselineFromTop` — the real
 * baseline of the real line box, from the layout that also paints the glyphs
 * (see `systems/autoLayoutBaseline.ts`). This function measures with whatever
 * `environment.createMeasureContext()` returns and places the baseline at
 * `APPROXIMATE_BASELINE_RATIO` of the line box, which is an approximation.
 *
 * It stays because an offline, headless projection (the frontier candidate
 * scorer, which has font tables but no render-core) needs a baseline oracle it
 * can name and HASH into its environment profile — its geometry is only
 * reproducible against the profile that produced it, so swapping the oracle
 * under it would silently invalidate stored results. An environment that has a
 * canonical provider should name a baseline oracle built on it instead.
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
