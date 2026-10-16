import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import { verticalAlignBlockOffset } from '../shapes/text/verticalAlign';
import {
  TextLayoutMetricsError,
  type TextLayoutMetricsProvider,
  type TextMeasurementAdmission,
} from '../text-metrics/types';
import type { FlatTextEmptyParagraphStyle } from '../render-core/readback/flattenTextDoc';
import {
  tryMeasureTextIntrinsic,
  textMetricsResourceVersion,
} from './sceneGeometry/textIntrinsicSize';
import type { GeometryProjectionEnvironment } from '../geometry-projection/environment';

/**
 * Where a text node's FIRST BASELINE sits below the top of its own box —
 * the one number `crossAxisAlign: 'baseline'` positions a row from.
 *
 * It comes from the same current-payload metrics that size the node. The
 * layout-snapshot cache may describe an earlier frame, while the in-thread
 * layout uses a different measurement implementation, so neither is a valid
 * fallback here.
 *
 * `emptyParagraphStyle` must be the SAME one the sizing stage passes for this
 * node, and for the same reason it exists there: a click-created node's
 * document carries no run, so the caret's typing style is what gives it a line
 * box. Passing it also keeps the request byte-identical to the sizing stage's,
 * which is what makes this a cache HIT on the same `revision` rather than a
 * second measurement of the same node in the same frame.
 */
export type AutoLayoutBaselineResult =
  | { readonly status: 'not-text'; readonly offset: undefined }
  | { readonly status: 'unavailable'; readonly offset: null }
  | {
      readonly status: 'available';
      readonly offset: number | null;
      readonly resourceVersion: object;
    };

export function resolveAutoLayoutBaselineOffset(
  node: BaseNode,
  environment?: GeometryProjectionEnvironment,
  textLayoutMetrics: TextLayoutMetricsProvider | null = null,
  emptyParagraphStyle?: FlatTextEmptyParagraphStyle,
  admission?: TextMeasurementAdmission,
): AutoLayoutBaselineResult {
  if (!hasComponent(node, 'text'))
    return { status: 'not-text', offset: undefined };
  const unavailable: AutoLayoutBaselineResult = {
    status: 'unavailable',
    offset: null,
  };
  const text = node.components.text;
  const transform = node.components.transform;
  let metrics;
  try {
    // Explicit environments are immutable reproducible oracle profiles. Their
    // identity is the resource generation; a missing answer remains deferred.
    if (environment) {
      const offset = environment.resolveAutoLayoutBaseline(node, admission!);
      return offset == null
        ? unavailable
        : { status: 'available', offset, resourceVersion: environment };
    }
    if (!textLayoutMetrics) return unavailable;
    metrics = tryMeasureTextIntrinsic(
      textLayoutMetrics,
      node.id,
      text,
      transform,
      emptyParagraphStyle,
      admission,
    );
  } catch (error) {
    if (error instanceof TextLayoutMetricsError) return unavailable;
    throw error;
  }
  if (metrics === undefined) return unavailable;
  const firstLine = metrics.firstLine;
  return {
    status: 'available',
    resourceVersion: textMetricsResourceVersion(textLayoutMetrics!),
    offset: firstLine
      ? verticalAlignBlockOffset({
          autoResize: text.autoResize,
          verticalAlign: text.verticalAlign,
          boxHeight: transform.height,
          contentBlockSize: metrics.logicalSize.height,
        }) + firstLine.baselineFromTop
      : null,
  };
}
