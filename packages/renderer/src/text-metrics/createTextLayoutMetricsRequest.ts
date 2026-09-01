import type { TextComponent } from "@repo/engine/nodes";
import {
  encodeText,
  measureText as measureEncodedTextByteLength,
} from "../render-core/delta/encodeSections";
import { flattenTextDoc } from "../render-core/readback/flattenTextDoc";
import type { LineHeightValue } from "../shapes/text/types";
import type { TextLayoutMetricsRequest } from "./types";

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
    "autoResize" | "verticalAlign" | "textTruncation" | "maxLines" | "doc"
  >;
  /** Transform box width — becomes {@link TextLayoutMetricsRequest.boxWidth}. */
  readonly boxWidth: number;
  /** Transform box height — becomes {@link TextLayoutMetricsRequest.boxHeight}. */
  readonly boxHeight: number;
  readonly emptyDocumentStyle?: {
    readonly fontSize: number;
    readonly lineHeight: LineHeightValue;
  };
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
): TextLayoutMetricsRequest {
  const flat = flattenTextDoc(input.text, input.internFont);
  const byteLength = measureEncodedTextByteLength(flat);
  const buffer = new ArrayBuffer(byteLength);
  encodeText(new DataView(buffer), 0, flat);

  return {
    nodeId: input.nodeId,
    revision: input.revision,
    document: new Uint8Array(buffer),
    autoResize: input.text.autoResize,
    boxWidth: input.boxWidth,
    boxHeight: input.boxHeight,
    ...(input.emptyDocumentStyle
      ? { emptyDocumentStyle: input.emptyDocumentStyle }
      : {}),
  };
}
