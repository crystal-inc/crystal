/**
 * Maps canonical text-layout metrics to a node box. Production providers use
 * render-core's SkParagraph implementation; tests install deterministic
 * fixtures. Without a provider, the geometry stage skips the node.
 */
import type { TextComponent, TransformComponent } from '@repo/engine/nodes';
import type { FlatTextEmptyParagraphStyle } from '../../render-core/readback/flattenTextDoc';
import { logicalToPhysical } from '../../shapes/text/logicalToPhysical';
import type { WritingMode } from '../../shapes/text/types';
import { createTextLayoutMetricsRequest } from '../../text-metrics';
import {
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
  TextLayoutMetricsError,
  type TextMeasurementAdmission,
  type TextLayoutMetrics,
  type TextLayoutMetricsProvider,
  type TextLayoutMetricsRequest,
} from '../../text-metrics/types';

/** The only writing mode currently implemented by the text pipeline. */
const WRITING_MODE: WritingMode = 'horizontal-tb';

// Opaque resource generations follow the provider lifetime; they retain no
// metrics, document content or source origins in pending causal work.
const resourceVersions = new WeakMap<TextLayoutMetricsProvider, object>();
export function textMetricsResourceVersion(
  provider: TextLayoutMetricsProvider,
): object {
  let version = resourceVersions.get(provider);
  if (!version) {
    version = {};
    resourceVersions.set(provider, version);
  }
  return version;
}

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
  autoResize: TextComponent['autoResize'],
  boxWidth: number,
): number {
  return autoResize === 'auto-width' || autoResize === 'auto-both'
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
  textTruncation: TextComponent['textTruncation'],
  boxHeight: number,
): number {
  return textTruncation === 'ending' ? boxHeight : Number.POSITIVE_INFINITY;
}

/**
 * One node's last outcome: a measurement and the exact request it answered,
 * or a refusal because the document alone exceeds the per-request limit.
 */
type CacheEntry = {
  /**
   * The component value the outcome was reached from. `SceneGraph` rebuilds a
   * node's `text` slot whenever anything inside its document changes and
   * shares the unchanged slot by reference otherwise, so meeting the SAME
   * value again proves the document is the one already encoded.
   */
  readonly text: TextComponent;
  readonly emptyParagraphStyle: FlatTextEmptyParagraphStyle | undefined;
  /** The last revision a provider was asked about; `-1` before any. */
  readonly revision: number;
} & (
  | {
      readonly kind: 'measured';
      readonly document: Uint8Array;
      readonly constraintWidth: number;
      readonly constraintHeight: number;
      readonly metrics: TextLayoutMetrics;
    }
  | { readonly kind: 'refused'; readonly encodedBytes: number }
);

/** One synchronous pass may ask first for sizing and then for the same baseline. */
interface PassCacheEntry {
  readonly provider: TextLayoutMetricsProvider;
  readonly doc: TextComponent['doc'];
  readonly autoResize: TextComponent['autoResize'];
  readonly verticalAlign: TextComponent['verticalAlign'];
  readonly textTruncation: TextComponent['textTruncation'];
  readonly maxLines: TextComponent['maxLines'];
  readonly constraintWidth: number;
  readonly constraintHeight: number;
  readonly emptyParagraphStyle: FlatTextEmptyParagraphStyle | undefined;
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
 * Same-pass memoization keyed by the admission ledger itself. The ledger is
 * created once per fixpoint pass, so this cannot leak an answer across graph
 * mutations or frames. It avoids doing and charging the identical
 * flatten/encode twice when intrinsic sizing is immediately followed by a
 * baseline query for the same effective constraints.
 */
const passCachesByAdmission = new WeakMap<
  TextMeasurementAdmission,
  Map<string, PassCacheEntry>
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

function sameEmptyParagraphStyle(
  left: FlatTextEmptyParagraphStyle | undefined,
  right: FlatTextEmptyParagraphStyle | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.fontFamily === right.fontFamily &&
    left.fontWeight === right.fontWeight &&
    left.italic === right.italic &&
    left.fontSize === right.fontSize &&
    JSON.stringify(left.lineHeight) === JSON.stringify(right.lineHeight)
  );
}

function samePassInput(
  entry: PassCacheEntry,
  provider: TextLayoutMetricsProvider,
  text: TextComponent,
  constraintWidth: number,
  constraintHeight: number,
  emptyParagraphStyle: FlatTextEmptyParagraphStyle | undefined,
): boolean {
  return (
    entry.provider === provider &&
    entry.doc === text.doc &&
    entry.autoResize === text.autoResize &&
    entry.verticalAlign === text.verticalAlign &&
    entry.textTruncation === text.textTruncation &&
    entry.maxLines === text.maxLines &&
    entry.constraintWidth === constraintWidth &&
    entry.constraintHeight === constraintHeight &&
    sameEmptyParagraphStyle(entry.emptyParagraphStyle, emptyParagraphStyle)
  );
}

/**
 * Drop everything a provider has measured.
 *
 * Production calls it when a FONT lands: `RenderCoreGraphBinding` invalidates
 * here from the font push channel's `onFontPushed`, because every cached entry
 * was measured against whichever faces render-core held at the time, and a face
 * arriving afterwards can change the answer without changing the request.
 *
 * Tests also use it to make a fresh provider's revisions start from zero when
 * the same instance is reused.
 */
export function clearTextIntrinsicMetricsCache(
  provider: TextLayoutMetricsProvider,
): void {
  cachesByProvider.delete(provider);
  resourceVersions.set(provider, {});
}

/**
 * A measured content extent is a LOWER BOUND, never a target: the glyphs
 * occupy exactly this many device pixels, and a box that stores less than
 * that clips its own content. Ceil rather than round or floor.
 *
 * Ceiling here — in the measurement→box mapping — has two effects:
 *
 * - It preserves the lower-bound guarantee: `129.25` must become `130`, not a
 *   box narrower than its content.
 * - It makes the result an integer before the scene graph's write policy
 *   (`normalizeTransformForWrite` → `roundTransform`) ever sees it, so that
 *   policy's `Math.round` is a no-op here. That is what makes a SECOND
 *   projection over an unchanged node converge: the freshly recomputed
 *   `ceil(129.25) = 130` compares equal to the `130` now in storage, instead
 *   of comparing a bare `129.25` against a stored `129` and finding them
 *   unequal forever — a node that never changes re-emitting a transform write
 *   and a delta upsert on every pass that touches it.
 *
 * This is the only quantization applied to measured extents.
 */
function ceilContentExtent(extent: number): number {
  return Math.ceil(extent);
}

/**
 * The resize-mode policy, stated once.
 *
 * | mode          | width               | height                  |
 * | ------------- | ------------------- | ----------------------- |
 * | `auto-both`   | measured (ceiled)   | measured (ceiled)       |
 * | `auto-width`  | measured (ceiled)   | the FIRST LINE's box (ceiled) |
 * | `auto-height` | the box's own       | measured (ceiled)       |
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
 * By default, every axis a mode OWNS (every "measured" entry above) is passed through
 * {@link ceilContentExtent} before it leaves this function — see that
 * function's own doc for why. The axis a mode does NOT own (`auto-height`'s
 * width, `fixed`'s whole box) is `current`, untouched: it is the user's box,
 * not a measurement, so there is no content lower bound to enforce on it.
 * Native Flex opts into fractional extents because its commit boundary preserves them.
 */
export function textBoxFromMetrics(
  autoResize: TextComponent['autoResize'],
  metrics: TextLayoutMetrics,
  current: { readonly width: number; readonly height: number },
  preserveFractionalExtents = false,
): { readonly width: number; readonly height: number } {
  // Native Flex preserves fractional writes, so its measured box needs no ceiling.
  const extent = (value: number) =>
    preserveFractionalExtents ? value : ceilContentExtent(value);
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
    case 'auto-both':
      return {
        width: extent(full.width),
        height: extent(full.height),
      };
    case 'auto-width': {
      const firstLine = toPhysical(
        metrics.logicalSize.width,
        metrics.firstLine?.blockSize ?? metrics.logicalSize.height,
      );
      return {
        width: extent(full.width),
        height: extent(firstLine.height),
      };
    }
    case 'auto-height':
      return { width: current.width, height: extent(full.height) };
    case 'fixed':
      return current;
  }
}

/**
 * Measure one text node through `provider`, reusing the last answer when the
 * payload, the wrapping constraint and the box height are all unchanged.
 *
 * The gate is not an optimisation detail — it is a correctness requirement of
 * the seam. `measure_text_layout` re-lays-out on EVERY call (`revision` is a
 * cache VERSION field on the render-core side, not a lookup key), and the
 * projection is a fixpoint that visits each affected node once per pass. An
 * ungated call would repeat the same SkParagraph work several times a frame for
 * every text node on screen.
 *
 * `revision` is per node and monotonic: each genuinely new payload gets the
 * next number, and the provider must echo it back. A provider that answers
 * with a different revision is answering about some other state, so the
 * measurement is REFUSED — thrown, before any transform is written. That is
 * what makes "measured in the same frame" checkable rather than merely
 * intended.
 */
export function measureTextIntrinsic(
  ...args: Parameters<typeof tryMeasureTextIntrinsic>
): TextLayoutMetrics {
  const metrics = tryMeasureTextIntrinsic(...args);
  if (metrics === undefined)
    throw new TextLayoutMetricsError(
      `the measurement pass is exhausted; node ${args[1]} is deferred`,
      'measurement-limit-exceeded',
    );
  return metrics;
}

/** Expected aggregate-budget deferral has no error/stack to construct for every
 * remaining node. Provider errors and per-request refusals retain their typed
 * failure contract; callers must leave an unavailable node's box untouched. */
export function tryMeasureTextIntrinsic(
  provider: TextLayoutMetricsProvider,
  nodeId: string,
  text: TextComponent,
  transform: Pick<TransformComponent, 'width' | 'height'>,
  emptyParagraphStyle?: FlatTextEmptyParagraphStyle,
  admission?: TextMeasurementAdmission,
): TextLayoutMetrics | undefined {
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

  const passCache = admission
    ? (passCachesByAdmission.get(admission) ??
      new Map<string, PassCacheEntry>())
    : undefined;
  if (admission && !passCachesByAdmission.has(admission)) {
    passCachesByAdmission.set(admission, passCache!);
  }
  const samePass = passCache?.get(nodeId);
  if (
    samePass &&
    samePassInput(
      samePass,
      provider,
      text,
      constraintWidth,
      constraintHeight,
      emptyParagraphStyle,
    )
  ) {
    return samePass.metrics;
  }
  const rememberForPass = (metrics: TextLayoutMetrics): TextLayoutMetrics => {
    passCache?.set(nodeId, {
      provider,
      doc: text.doc,
      autoResize: text.autoResize,
      verticalAlign: text.verticalAlign,
      textTruncation: text.textTruncation,
      maxLines: text.maxLines,
      constraintWidth,
      constraintHeight,
      emptyParagraphStyle,
      metrics,
    });
    return metrics;
  };

  // A settled node re-read unchanged — the frame after its box was written,
  // or a sibling re-laid-out beside it — costs nothing to confirm: no
  // flatten, no encode, so nothing to charge. This is what lets a pass spend
  // its budget on text that still NEEDS measuring. Mid-transaction the shadow
  // can lag a document edit, and the answer then describes the shadow's own
  // view; the edit touches `text` when the transaction lands, which rebuilds
  // the slot and misses here next frame.
  const unchangedDocument =
    previous !== undefined &&
    previous.text === text &&
    sameEmptyParagraphStyle(previous.emptyParagraphStyle, emptyParagraphStyle);
  if (unchangedDocument && previous.kind === 'refused') {
    // Too large for any single request, and still the same document: report
    // it without re-flattening, and without exhausting the ledger for every
    // node read after it (a layout re-reads all of a container's children).
    admission?.refuse(nodeId, previous.encodedBytes);
    throw new TextLayoutMetricsError(
      `${previous.encodedBytes} document bytes exceeds the synchronous ${MAX_SYNC_TEXT_MEASUREMENT_BYTES}-byte limit for node ${nodeId}`,
      'measurement-limit-exceeded',
    );
  }
  if (
    unchangedDocument &&
    previous.kind === 'measured' &&
    previous.constraintWidth === constraintWidth &&
    previous.constraintHeight === constraintHeight
  ) {
    return rememberForPass(previous.metrics);
  }

  // An exhausted pass admits nothing more. Record the node as deferred before
  // flattening a byte of it: the rest of the pass stays O(1) per node, and
  // the caller learns exactly which boxes a later pass still owes.
  if (admission?.exhausted) {
    admission.defer(nodeId);
    return undefined;
  }

  // Flatten and encode FIRST, then compare: the document is what actually
  // decides whether the answer can have changed, and it is only knowable once
  // encoded. The encode is linear in the document; the layout it guards is not.
  // The revision is settled afterwards — it is not part of the encoded bytes.
  // The bytes the request charged, so a per-request refusal can be told
  // apart from the pass running out: only the former is worth remembering.
  let chargedBytes = 0;
  let probe: TextLayoutMetricsRequest;
  try {
    probe = createTextLayoutMetricsRequest(
      {
        nodeId,
        revision: 0,
        text,
        boxWidth: transform.width,
        boxHeight: transform.height,
        ...(emptyParagraphStyle ? { emptyParagraphStyle } : {}),
        internFont: (family, weight, italic) =>
          provider.internFont(family, weight, italic),
      },
      {
        get exhausted() {
          return admission?.exhausted ?? false;
        },
        admit(id, encodedBytes) {
          chargedBytes = encodedBytes;
          admission?.admit(id, encodedBytes);
        },
        defer: (id) => admission?.defer(id),
        refuse: (id, encodedBytes) => admission?.refuse(id, encodedBytes),
      },
    );
  } catch (error) {
    if (
      error instanceof TextLayoutMetricsError &&
      error.kind === 'measurement-limit-exceeded' &&
      chargedBytes > MAX_SYNC_TEXT_MEASUREMENT_BYTES
    ) {
      if (cache.size >= MAX_CACHED_NODES) cache.clear();
      cache.set(nodeId, {
        kind: 'refused',
        text,
        emptyParagraphStyle,
        revision: previous?.revision ?? -1,
        encodedBytes: chargedBytes,
      });
    }
    throw error;
  }

  if (
    previous?.kind === 'measured' &&
    previous.constraintWidth === constraintWidth &&
    previous.constraintHeight === constraintHeight &&
    sameBytes(previous.document, probe.document)
  ) {
    return rememberForPass(previous.metrics);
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
    kind: 'measured',
    text,
    emptyParagraphStyle,
    document: request.document,
    constraintWidth,
    constraintHeight,
    revision,
    metrics,
  });
  return rememberForPass(metrics);
}
