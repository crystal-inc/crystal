/**
 * The check that keeps "one text-layout authority" a fact rather than an
 * intention (CRY-165, ruling R4).
 *
 * There are two seams into render-core's text layout and there is meant to be
 * ONE authority behind them:
 *
 * - `activeTextLayoutSource` — glyph and line POSITIONS, for the caret,
 *   selection bands and the SVG export;
 * - `activeTextLayoutMetricsProvider` — the node's SIZE, for Scene Geometry.
 *
 * They stay separate because they answer different questions and are read at
 * different moments; they are ONE authority because both are built from the
 * same `RenderCoreHost` and the same `DeltaSerializerV2`. The host is what owns
 * the `FontStore` and the laid-out paragraphs, and the serializer is what owns
 * the interned node-id and font-id spaces the two seams address them by. Bind
 * the seams to two different pairs and each is internally consistent while
 * describing a different document — the exact failure mode that is invisible
 * in every test that installs only one of them.
 *
 * So each installer RECORDS what it was bound to, and
 * {@link assertTextLayoutSeamsShareBinding} states the invariant: **when both
 * seams are installed, they are bound to the same core and the same
 * serializer.** Either seam being absent is a legitimate configuration, not a
 * disagreement — a host with no synchronous measurement leaves the metrics
 * seam cleared on purpose, and Scene Geometry then writes no text box at all
 * rather than an estimated one.
 *
 * What it proves and what it does not: it proves the two seams cannot be
 * reading two different render-core states, which is what makes their answers
 * comparable at all. It does not, and cannot from here, compare two numbers —
 * the positions wire carries no revision field, and the geometry path
 * deliberately no longer reads it, so there is no per-node answer left to
 * cross-check. The stronger guarantee is structural rather than numeric:
 * sizing has exactly one source, and it is this one.
 */

/** The `(core, serializer)` pair one seam was last installed against. */
export interface TextLayoutSeamBinding {
  readonly core: object;
  readonly serializer: object;
}

let sourceBinding: TextLayoutSeamBinding | null = null;
let metricsBinding: TextLayoutSeamBinding | null = null;

/** Record (or clear, with `null`) what the POSITIONS seam was bound to. */
export function recordTextLayoutSourceBinding(
  binding: TextLayoutSeamBinding | null,
): void {
  sourceBinding = binding;
}

/** Record (or clear, with `null`) what the SIZING seam was bound to. */
export function recordTextLayoutMetricsBinding(
  binding: TextLayoutSeamBinding | null,
): void {
  metricsBinding = binding;
}

/** The two recorded bindings, for diagnostics and tests. */
export function textLayoutSeamBindings(): {
  readonly source: TextLayoutSeamBinding | null;
  readonly metrics: TextLayoutSeamBinding | null;
} {
  return { source: sourceBinding, metrics: metricsBinding };
}

/**
 * `true` unless both seams are installed against different origins. Absence on
 * either side is not a disagreement — see this module's own doc.
 */
export function textLayoutSeamsShareBinding(): boolean {
  if (!sourceBinding || !metricsBinding) return true;
  return (
    sourceBinding.core === metricsBinding.core &&
    sourceBinding.serializer === metricsBinding.serializer
  );
}

/**
 * Throw when the two seams are installed against different origins.
 *
 * Called at the single install site, so the failure surfaces where the wiring
 * is done rather than in whichever frame first happened to read both. It is
 * O(1) — two reference comparisons — so it runs in production too: a silent
 * split-brain here would produce a caret placed against one document and a box
 * sized from another, which is precisely the class of defect that is
 * unattributable after the fact.
 */
export function assertTextLayoutSeamsShareBinding(): void {
  if (textLayoutSeamsShareBinding()) return;
  throw new Error(
    'text layout seams disagree: the layout-snapshot source and the layout-metrics provider are bound to different render-core origins',
  );
}
