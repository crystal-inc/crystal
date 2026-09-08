import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import { verticalAlignBlockOffset } from '../shapes/text/verticalAlign';
import { getActiveTextLayoutMetricsProvider } from '../text-metrics/activeTextLayoutMetricsProvider';
import {
  TextLayoutMetricsError,
  type TextMeasurementAdmission,
} from '../text-metrics/types';
import type { FlatTextEmptyParagraphStyle } from '../render-core/readback/flattenTextDoc';
import { measureTextIntrinsic } from './sceneGeometry/textIntrinsicSize';
import type { GeometryProjectionEnvironment } from '../geometry-projection/environment';

/**
 * Where a text node's FIRST BASELINE sits below the top of its own box —
 * the one number `crossAxisAlign: 'baseline'` positions a row from.
 *
 * It comes from the SAME measurement that sizes the node and paints its
 * glyphs: `TextLayoutMetrics.firstLine.baselineFromTop` is the first line
 * box's own baseline, reported by the SkParagraph layout, and the offset of
 * that line box inside the node's box is the vertical-align slack the metrics'
 * content height already determines. Nothing here measures a font.
 *
 * Two things this deliberately no longer does, both of which it did before
 * CRY-165 and both of which were the defect rather than a safety net:
 *
 * - **It does not read the layout-snapshot read-back.** That seam answers from
 *   render-core's last RENDERED frame, so a node whose text changed this frame
 *   would be baseline-aligned from its previous content — the one-frame-late
 *   sizing this issue removed for the box itself.
 * - **It does not fall back to an in-thread `layoutTextDoc`.** That path
 *   measures with Canvas 2D (or, with no canvas at all, an estimate), which is
 *   a different authority from the one painting the glyphs. With no canonical
 *   provider the answer is `null` — auto-layout then aligns the row without a
 *   baseline, which is visibly a fallback, rather than aligning it to a
 *   baseline no font agreed to.
 *
 * `emptyParagraphStyle` must be the SAME one the sizing stage passes for this
 * node, and for the same reason it exists there: a click-created node's
 * document carries no run, so the caret's typing style is what gives it a line
 * box. Passing it also keeps the request byte-identical to the sizing stage's,
 * which is what makes this a cache HIT on the same `revision` rather than a
 * second measurement of the same node in the same frame.
 */
export function resolveAutoLayoutBaselineOffset(
  node: BaseNode,
  environment?: GeometryProjectionEnvironment,
  emptyParagraphStyle?: FlatTextEmptyParagraphStyle,
  admission?: TextMeasurementAdmission,
): number | null | undefined {
  if (!hasComponent(node, 'text')) return undefined;

  const text = node.components.text;
  const transform = node.components.transform;
  let metrics;
  try {
    // An explicit projection environment owns the oracle, but not a separate
    // synchronous budget: candidate sizing and baseline resolution share the
    // pass ledger supplied by Scene Geometry.
    if (environment) {
      return environment.resolveAutoLayoutBaseline(node, admission!);
    }

    const provider = getActiveTextLayoutMetricsProvider();
    if (!provider) return null;
    ({ metrics } = measureTextIntrinsic(
      provider,
      node.id,
      text,
      transform,
      emptyParagraphStyle,
      admission,
    ));
  } catch (error) {
    // The same one failure the sizing stage absorbs, absorbed the same way:
    // the authority could not answer for this payload, so there is no baseline
    // this frame. Anything else escapes.
    if (error instanceof TextLayoutMetricsError) return null;
    throw error;
  }

  const firstLine = metrics.firstLine;
  if (!firstLine) return null;
  return (
    verticalAlignBlockOffset({
      autoResize: text.autoResize,
      verticalAlign: text.verticalAlign,
      boxHeight: transform.height,
      contentBlockSize: metrics.logicalSize.height,
    }) + firstLine.baselineFromTop
  );
}
