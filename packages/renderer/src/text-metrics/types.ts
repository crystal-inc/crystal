/**
 * A pure description of ONE text node's document, box constraints, and resize
 * policy — everything a deep text-layout implementation needs to answer "how
 * big is this text" for exactly one frame.
 *
 * `document` carries the node's paragraphs/runs through the existing TEXT
 * delta section wire format (`encodeText` / `FlatTextDoc` in
 * `render-core/delta/encodeSections.ts`) rather than a second text schema —
 * the same bytes the mirror already knows how to read. `revision` is opaque
 * to the request itself; a provider echoes it back on
 * {@link TextLayoutMetrics.revision} so a caller can assert the metrics it
 * receives were measured against the exact scene state it asked about, not a
 * stale one from a previous frame.
 *
 * This is a request for MEASUREMENT ONLY. It never carries a precomputed
 * advance, a resolved fallback family, a computed line height, or a glyph —
 * those are exactly what the implementation behind
 * {@link TextLayoutMetricsProvider} owns.
 */
export interface TextLayoutMetricsRequest {
  readonly nodeId: string;
  readonly revision: number;
  readonly document: Uint8Array;
  /** Transform box width — the wrap/alignment constraint for modes that use one. */
  readonly boxWidth: number;
  /** Transform box height — the fit/vertical-align constraint for modes that use one. */
  readonly boxHeight: number;
}

/**
 * Shared per-request and per-geometry-pass synchronous admission ceiling. The
 * TEXT wire charges 16 bytes per paragraph, 52 per span, and every UTF-8 byte,
 * so this one bound covers all three sources of work. Keep in sync with
 * render-core's `MAX_SYNC_TEXT_MEASUREMENT_BYTES`; boundary tests pin both
 * sides at 4 KiB.
 */
export const MAX_SYNC_TEXT_MEASUREMENT_BYTES = 4 * 1024;

/** Hard ceiling for callers that explicitly raise a whole-scene text budget. */
export const MAX_TEXT_MEASUREMENT_BYTES_PER_PASS = 4 * 1024 * 1024;

/**
 * Structural companions to the byte ceiling. Wrapper nodes do not occupy the
 * flattened TEXT wire, but converting an unbounded Yjs tree still costs
 * synchronous traversal and allocation. These limits keep that pre-wire work
 * finite without reducing the byte budget available to ordinary paragraphs.
 */
export const MAX_SYNC_TEXT_MEASUREMENT_NODES = 256;
export const MAX_SYNC_TEXT_MEASUREMENT_DEPTH = 64;

/** The bounds one encoded TEXT request is admitted under. */
export interface TextRequestLimits {
  readonly maxEncodedBytes: number;
  readonly maxNodes: number;
  readonly maxDepth: number;
}

/** What same-frame measurement admits. */
export const SYNC_TEXT_REQUEST_LIMITS: TextRequestLimits = {
  maxEncodedBytes: MAX_SYNC_TEXT_MEASUREMENT_BYTES,
  maxNodes: MAX_SYNC_TEXT_MEASUREMENT_NODES,
  maxDepth: MAX_SYNC_TEXT_MEASUREMENT_DEPTH,
};

/**
 * What an export outlining a text node admits: it lays each node out once, off
 * the frame loop, so the bound is memory. Bytes match render-core's
 * `MAX_EXPORT_TEXT_OUTLINE_BYTES` (256 KiB, roughly 250 pages of prose); nodes
 * scale with them (one per 16 wire bytes, a paragraph's cost).
 */
export const EXPORT_TEXT_REQUEST_LIMITS: TextRequestLimits = {
  maxEncodedBytes: 256 * 1024,
  maxNodes: 16 * 1024,
  maxDepth: MAX_SYNC_TEXT_MEASUREMENT_DEPTH,
};

/**
 * The semantic result of measuring a {@link TextLayoutMetricsRequest}. Owns
 * SIZING only — glyph/line positions for caret, selection, and painting keep
 * flowing through the renderer's existing `activeTextLayoutSource` /
 * `installTextLayoutSource` seam, not through this type.
 */
export interface TextLayoutMetrics {
  /** Echoes {@link TextLayoutMetricsRequest.revision} — the same-frame check. */
  readonly revision: number;
  readonly logicalSize: { readonly width: number; readonly height: number };
  /**
   * `null` when the document has no line to report — a paragraph that reached
   * the wire carrying no run at all, so there is no style to measure a line
   * box from. `flattenTextDoc` synthesizes a zero-length run for exactly this
   * reason, so a document built through it always has one.
   */
  readonly firstLine: {
    readonly blockSize: number;
    readonly baselineFromTop: number;
  } | null;
}

/**
 * The deep text-layout measurement seam. Production installs the canonical
 * render-core implementation; tests install a deterministic fixture at the
 * same seam. This is an in-process/local-substitutable dependency, not a new
 * public engine API — it is an internal adapter of Scene Geometry.
 *
 * **The fontId namespace is owned by the provider, and the interface says so.**
 * A span inside {@link TextLayoutMetricsRequest.document} references its font
 * by an opaque numeric `fontId` (the same wire shape the ordinary TEXT delta
 * section uses) — resolving that id back to an actual font is meaningless
 * without knowing which authority assigned it. Rather than leaving that
 * unstated (a caller could easily build a request whose ids the provider
 * receiving it never assigned), every provider MUST expose `internFont`, and
 * a caller building a request for provider `P` MUST intern every span's font
 * through `P.internFont` — never a private numbering of its own, and never a
 * different provider's. `createTextLayoutMetricsRequest`'s `internFont`
 * parameter exists specifically to be filled with `provider.internFont`.
 */
export interface TextLayoutMetricsProvider {
  /**
   * Intern `(family, weight, italic)` to the numeric `fontId` this provider's
   * `measureText` will resolve spans against. The numbering is private to
   * this provider instance — it is NOT globally standardized (e.g. it need
   * not match render-core's own registered font-id space) — so a request
   * built with any other interning function is not this provider's to
   * measure.
   */
  internFont(family: string, weight: number, italic: boolean): number;
  measureText(request: TextLayoutMetricsRequest): TextLayoutMetrics;
}

/**
 * One admission ledger shared by every text measurement attempted during one
 * synchronous Scene Geometry projection, across all of its fixpoint passes.
 * A request that flattens and encodes is charged even when its bytes turn out
 * to match a cached answer — that is still main-thread work. Re-reading a
 * document already answered for the same unchanged component value does no
 * such work and is not charged.
 */
export interface TextMeasurementAdmission {
  readonly exhausted: boolean;
  /**
   * Charge one request's encoded bytes, or throw `measurement-limit-exceeded`.
   * A request that fits the per-request limit but not what is left of the
   * pass is DEFERRED by the ledger: it is ready to be measured, just not now.
   * A request that alone exceeds the per-request limit is not deferred — no
   * later pass could ever admit it.
   */
  admit(nodeId: string, encodedBytes: number): void;
  /**
   * Record that `nodeId` needed a measurement after the ledger was exhausted,
   * without flattening its document to find out how large it is. The node
   * keeps its box this pass and belongs to the tail a later pass must settle.
   */
  defer(nodeId: string): void;
  /**
   * Report a request already known — from an earlier, charged attempt on the
   * same unchanged document — to exceed the per-request limit. Nothing is
   * flattened for it, so nothing is charged and the ledger is not exhausted:
   * the refusal stays visible without stopping every node read after it.
   */
  refuse(nodeId: string, encodedBytes: number): void;
}

/**
 * A measurement that did not happen: the provider was asked and could not
 * answer for this payload.
 *
 * THROWN rather than returned, so no caller can mistake a zero-filled result
 * for a real box, and it lives with the contract rather than with any one
 * implementation because it is part of what `measureText` may do. Scene
 * Geometry treats it exactly like having no provider at all: the node's box is
 * left as it was, this frame. That degrades to a stale box, never to an
 * invented one — the projection can skip a commit but it cannot un-commit.
 *
 * An answer that is present but describes a DIFFERENT revision is not this: it
 * means the authority is answering about another state, which is a defect
 * rather than a transient, and Scene Geometry lets that one escape.
 */
export class TextLayoutMetricsError extends Error {
  readonly kind: 'measurement-unavailable' | 'measurement-limit-exceeded';

  constructor(
    message: string,
    kind:
      | 'measurement-unavailable'
      | 'measurement-limit-exceeded' = 'measurement-unavailable',
  ) {
    super(`text layout metrics: ${message}`);
    this.name = 'TextLayoutMetricsError';
    this.kind = kind;
  }
}
