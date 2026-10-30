import type { TextComponent } from '@repo/engine/nodes';
import {
  encodeText,
  measureText as measureEncodedTextByteLength,
} from '../render-core/delta/encodeSections';
import {
  flattenTextDoc,
  type FlatTextEmptyParagraphStyle,
} from '../render-core/readback/flattenTextDoc';
import {
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
  MAX_SYNC_TEXT_MEASUREMENT_DEPTH,
  MAX_SYNC_TEXT_MEASUREMENT_NODES,
  TextLayoutMetricsError,
  type TextMeasurementAdmission,
  type TextLayoutMetricsRequest,
} from './types';

/**
 * Everything {@link createTextLayoutMetricsRequest} reads: the node's
 * `TextComponent` (document + container config), its current transform box
 * (the width/height constraint), the active empty-document style, and a
 * request identity (`nodeId` + `revision`).
 *
 * `internFont` maps a run's resolved `(family, weight, italic)` to the
 * compact `fontId` the wire records carry. This builder does not invent its
 * own numbering, because it has no opinion on whose numbering is correct —
 * per {@link TextLayoutMetricsProvider}'s contract, `fontId` is meaningful
 * ONLY to the specific provider that assigned it. **Always pass the exact
 * provider's own `internFont`** (`provider.internFont`) here — the provider
 * that will later call `measureText` on the request this produces. Passing
 * any other function (a fresh per-call counter, a different provider's
 * `internFont`) builds a request that provider cannot resolve.
 */
export interface CreateTextLayoutMetricsRequestInput {
  readonly nodeId: string;
  readonly revision: number;
  readonly text: Pick<
    TextComponent,
    'autoResize' | 'verticalAlign' | 'textTruncation' | 'maxLines' | 'doc'
  >;
  /** Transform box width — becomes {@link TextLayoutMetricsRequest.boxWidth}. */
  readonly boxWidth: number;
  /** Transform box height — becomes {@link TextLayoutMetricsRequest.boxHeight}. */
  readonly boxHeight: number;
  /**
   * The caret's resolved typing style, for the ONE node currently being
   * edited. It is not a request field — it travels INSIDE `document`, as the
   * style of the zero-length run `flattenTextDoc` synthesizes for a paragraph
   * with no text. There is deliberately no second channel for it: the same
   * flattening feeds paint, and a style that reached measurement by a route
   * paint cannot take is a style the two would disagree about.
   */
  readonly emptyParagraphStyle?: FlatTextEmptyParagraphStyle;
  readonly internFont: (
    family: string,
    weight: number,
    italic: boolean,
  ) => number;
}

/**
 * Build a {@link TextLayoutMetricsRequest} — a pure description of what to
 * measure, carrying no measurement of its own. The document is serialized
 * through the existing TEXT delta section encoder (`encodeText` /
 * `FlatTextDoc`) rather than a second text schema, so the bytes a provider
 * receives are exactly the bytes the render-core mirror already knows how to
 * read.
 *
 * This function never measures anything: no font advance, no resolved
 * fallback family, no computed line height. It only flattens and encodes.
 */
export function createTextLayoutMetricsRequest(
  input: CreateTextLayoutMetricsRequestInput,
  admission?: TextMeasurementAdmission,
): TextLayoutMetricsRequest {
  const rejectEncodedBytes = (byteLength: number): never => {
    admission?.admit(input.nodeId, byteLength);
    throw new TextLayoutMetricsError(
      `${byteLength} document bytes exceeds the synchronous ${MAX_SYNC_TEXT_MEASUREMENT_BYTES}-byte limit for node ${input.nodeId}`,
      'measurement-limit-exceeded',
    );
  };
  const flat = flattenTextDoc(
    input.text,
    input.internFont,
    input.emptyParagraphStyle,
    {
      maxEncodedBytes: MAX_SYNC_TEXT_MEASUREMENT_BYTES,
      maxNodes: MAX_SYNC_TEXT_MEASUREMENT_NODES,
      maxDepth: MAX_SYNC_TEXT_MEASUREMENT_DEPTH,
      onExceeded: (failure) => {
        if (failure.kind === 'encoded-bytes') {
          return rejectEncodedBytes(failure.observedMinimumBytes);
        }

        // Structural failures must exhaust the shared geometry-pass ledger as
        // well. It is byte-shaped today, so one byte beyond its ceiling is the
        // deterministic sentinel for "this request was not admitted".
        admission?.admit(
          input.nodeId,
          MAX_SYNC_TEXT_MEASUREMENT_BYTES + 1,
        );
        const observed =
          failure.kind === 'node-count'
            ? failure.observedNodes
            : failure.observedDepth;
        const maximum =
          failure.kind === 'node-count'
            ? MAX_SYNC_TEXT_MEASUREMENT_NODES
            : MAX_SYNC_TEXT_MEASUREMENT_DEPTH;
        const unit = failure.kind === 'node-count' ? 'nodes' : 'depth';
        const limitUnit = failure.kind === 'node-count' ? 'node' : 'level';
        throw new TextLayoutMetricsError(
          `${observed} document ${unit} exceeds the synchronous ${maximum}-${limitUnit} limit for node ${input.nodeId}`,
          'measurement-limit-exceeded',
        );
      },
    },
  );
  const byteLength = measureEncodedTextByteLength(flat);
  if (byteLength > MAX_SYNC_TEXT_MEASUREMENT_BYTES) rejectEncodedBytes(byteLength);
  admission?.admit(input.nodeId, byteLength);
  const buffer = new ArrayBuffer(byteLength);
  encodeText(new DataView(buffer), 0, flat);

  return {
    nodeId: input.nodeId,
    revision: input.revision,
    document: new Uint8Array(buffer),
    boxWidth: input.boxWidth,
    boxHeight: input.boxHeight,
  };
}
