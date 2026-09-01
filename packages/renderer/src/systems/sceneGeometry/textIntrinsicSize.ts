/**
 * How big a text node's box is, according to the ONE authority that also
 * paints it (CRY-165).
 *
 * Scene Geometry owns exactly two things here and nothing else: the RESIZE-MODE
 * policy (which of the measured numbers a mode is allowed to take) and the
 * logical→physical mapping. The measurement itself belongs to the
 * {@link TextLayoutMetricsProvider} — render-core's SkParagraph layout in
 * production, a deterministic fixture in tests. There is no second measurement
 * path and no estimate: a stage with no provider skips the node.
 */
import type { TextComponent, TransformComponent } from "@repo/engine/nodes";
import { logicalToPhysical } from "../../shapes/text/logicalToPhysical";
import type { WritingMode } from "../../shapes/text/types";
import {
  createTextLayoutMetricsRequest,
  type FlatTextEmptyParagraphStyle,
} from "../../text-metrics";
import type {
  TextLayoutMetrics,
  TextLayoutMetricsProvider,
  TextLayoutMetricsRequest,
} from "../../text-metrics/types";

/**
 * The only writing mode the text pipeline implements today (see
 * `logicalToPhysical`, and `ReadbackChannel`'s identical constant). Named
 * rather than inlined so the future vertical/RTL work has one place to change
 * here as well.
 */
const WRITING_MODE: WritingMode = "horizontal-tb";

/**
 * Mirror of render-core's `render::text::layout::layout_width` — the ONLY use
 * the measurement makes of the box's width.
 *
 * It is restated here for one purpose: deciding whether a change to the box
 * width can change the answer. `auto-width` and `auto-both` lay out unbounded,
 * so a box that is growing toward its content through the projection's
 * fixpoint must not force a re-measurement on every pass. `fixed` and
 * `auto-height` wrap inside the box, so for them it must.
 *
 * The REQUEST still carries the raw box either way — render-core takes the raw
 * box and the mode and computes this itself, and it stays the authority on it.
 */
function layoutConstraintWidth(
  autoResize: TextComponent["autoResize"],
  boxWidth: number,
): number {
  return autoResize === "auto-width" || autoResize === "auto-both"
    ? Number.POSITIVE_INFINITY
    : boxWidth;
}

/**
 * The box HEIGHT's counterpart, and the same kind of claim: render-core's
 * `layout_text` passes `box_h` to exactly one place, `apply_truncation`, and
 * only when the node truncates. A node that does not truncate is laid out
 * identically at any box height — which matters because the fixpoint is
 * usually MOVING the height toward the content, and treating each step as a
 * new question would measure every auto-height node twice a frame to get the
 * same answer back.
 */
function layoutConstraintHeight(
  textTruncation: TextComponent["textTruncation"],
  boxHeight: number,
): number {
  return textTruncation === "ending" ? boxHeight : Number.POSITIVE_INFINITY;
}

/** One node's last measurement, and the exact request it answered. */
interface CacheEntry {
  readonly document: Uint8Array;
  readonly autoResize: TextComponent["autoResize"];
  readonly constraintWidth: number;
  readonly constraintHeight: number;
  readonly revision: number;
  readonly metrics: TextLayoutMetrics;
}

/**
 * Per-provider measurement memory, keyed WEAKLY so a torn-down engine's cache
 * goes with it.
 *
 * Keying by provider rather than globally is what makes a cache hit sound: two
 * providers can legitimately answer the same payload differently (the fixture
 * and render-core do), so a hit must never cross from one to the other.
 */
const cachesByProvider = new WeakMap<
  TextLayoutMetricsProvider,
  Map<string, CacheEntry>
>();

/**
 * Ceiling on remembered nodes per provider. A projection over a large document
 * visits every text node, and the entries hold an encoded document each; past
 * this the whole map is dropped rather than evicted one by one, since the only
 * cost of a miss is one re-measurement.
 */
const MAX_CACHED_NODES = 4_096;

function cacheFor(
  provider: TextLayoutMetricsProvider,
): Map<string, CacheEntry> {
  let cache = cachesByProvider.get(provider);
  if (!cache) {
    cache = new Map();
    cachesByProvider.set(provider, cache);
  }
  return cache;
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/**
 * Drop everything a provider has measured. Tests use it to make a fresh
 * provider's revisions start from zero even when the same instance is reused;
 * production never needs it, because a provider is registered and discarded
 * with the engine that owns it.
 */
export function clearTextIntrinsicMetricsCache(
  provider: TextLayoutMetricsProvider,
): void {
  cachesByProvider.delete(provider);
}

/**
 * The resize-mode policy, stated once.
 *
 * | mode          | width               | height                  |
 * | ------------- | ------------------- | ----------------------- |
 * | `auto-both`   | measured            | measured                |
 * | `auto-width`  | measured            | the FIRST LINE's box    |
 * | `auto-height` | the box's own       | measured                |
 * | `fixed`       | the box's own       | the box's own           |
 *
 * `auto-width` deliberately keeps its single-line height. It is the LABEL
 * mode: one line that grows sideways. Letting it take the full measured height
 * would quietly turn it into `auto-both`, which the product already has under
 * its own name — so a user who picked one would get the other.
 *
 * `auto-height` deliberately does NOT read the measured width. In a wrapping
 * mode the provider reports the UNWRAPPED intrinsic width (render-core's
 * `max_intrinsic_width`), which is not the box the user set and not the box
 * the glyphs were laid out in.
 *
 * No rounding happens here or anywhere downstream: `129.25` stays `129.25`.
 * The canonical measurement is a float, and a ceil applied at one of the three
 * places that used to apply one is a second opinion about the box.
 */
export function textBoxFromMetrics(
  autoResize: TextComponent["autoResize"],
  metrics: TextLayoutMetrics,
  current: { readonly width: number; readonly height: number },
): { readonly width: number; readonly height: number } {
  const toPhysical = (inlineSize: number, blockSize: number) => {
    const rect = logicalToPhysical({
      inlineStart: 0,
      blockStart: 0,
      inlineSize,
      blockSize,
      writingMode: WRITING_MODE,
      containerInlineSize: inlineSize,
    });
    return { width: rect.width, height: rect.height };
  };

  const full = toPhysical(
    metrics.logicalSize.width,
    metrics.logicalSize.height,
  );
  switch (autoResize) {
    case "auto-both":
      return full;
    case "auto-width": {
      const firstLine = toPhysical(
        metrics.logicalSize.width,
        metrics.firstLine?.blockSize ?? metrics.logicalSize.height,
      );
      return { width: full.width, height: firstLine.height };
    }
    case "auto-height":
      return { width: current.width, height: full.height };
    case "fixed":
      return current;
  }
}

/** What {@link measureTextIntrinsic} answered, plus the request it answered. */
export interface TextIntrinsicMeasurement {
  readonly request: TextLayoutMetricsRequest;
  readonly metrics: TextLayoutMetrics;
  /** `false` when the cached measurement for this exact payload was reused. */
  readonly measured: boolean;
}

/**
 * Measure one text node through `provider`, reusing the last answer when the
 * payload, the wrapping constraint and the box height are all unchanged.
 *
 * The gate is not an optimisation detail — it is a correctness requirement of
 * the seam. `measure_text_layout` re-lays-out on EVERY call (`revision` is a
 * cache VERSION field on the render-core side, not a lookup key), and the
 * projection is a fixpoint that visits each affected node once per pass. An
 * ungated call would run SkParagraph several times a frame for every text node
 * on screen, against the same layout paint is already doing.
 *
 * `revision` is per node and monotonic: each genuinely new payload gets the
 * next number, and the provider must echo it back. A provider that answers
 * with a different revision is answering about some other state, so the
 * measurement is REFUSED — thrown, before any transform is written. That is
 * what makes "measured in the same frame" checkable rather than merely
 * intended.
 */
export function measureTextIntrinsic(
  provider: TextLayoutMetricsProvider,
  nodeId: string,
  text: TextComponent,
  transform: Pick<TransformComponent, "width" | "height">,
  emptyParagraphStyle?: FlatTextEmptyParagraphStyle,
): TextIntrinsicMeasurement {
  const cache = cacheFor(provider);
  const previous = cache.get(nodeId);
  const constraintWidth = layoutConstraintWidth(
    text.autoResize,
    transform.width,
  );
  const constraintHeight = layoutConstraintHeight(
    text.textTruncation,
    transform.height,
  );

  // Flatten and encode FIRST, then compare: the document is what actually
  // decides whether the answer can have changed, and it is only knowable once
  // encoded. The encode is linear in the document; the layout it guards is not.
  // The revision is settled afterwards — it is not part of the encoded bytes.
  const probe = createTextLayoutMetricsRequest({
    nodeId,
    revision: 0,
    text,
    boxWidth: transform.width,
    boxHeight: transform.height,
    ...(emptyParagraphStyle ? { emptyParagraphStyle } : {}),
    internFont: (family, weight, italic) =>
      provider.internFont(family, weight, italic),
  });

  if (
    previous &&
    previous.autoResize === text.autoResize &&
    previous.constraintWidth === constraintWidth &&
    previous.constraintHeight === constraintHeight &&
    sameBytes(previous.document, probe.document)
  ) {
    return {
      request: { ...probe, revision: previous.revision },
      metrics: previous.metrics,
      measured: false,
    };
  }

  const revision = previous ? (previous.revision + 1) >>> 0 : 0;
  const request: TextLayoutMetricsRequest = { ...probe, revision };
  const metrics = provider.measureText(request);
  if (metrics.revision !== request.revision) {
    throw new Error(
      `text layout metrics for node ${nodeId} answered revision ${metrics.revision}, asked for ${request.revision}`,
    );
  }

  if (cache.size >= MAX_CACHED_NODES) cache.clear();
  cache.set(nodeId, {
    document: request.document,
    autoResize: text.autoResize,
    constraintWidth,
    constraintHeight,
    revision,
    metrics,
  });
  return { request, metrics, measured: true };
}
