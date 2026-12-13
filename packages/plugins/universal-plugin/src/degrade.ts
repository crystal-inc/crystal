import type { HostId } from './host';
import type { NodeId } from './ir/operation';

/**
 * Every nuance a degrade can report, the one list both the type and the wire
 * check (a Crystal RPC response) read, so a new producer is accepted everywhere.
 * `componentProperty` is a component/variant property write an instance cannot
 * take (a property its component lacks, a value of the wrong type, a layer that
 * is not an instance): that write is skipped and the rest of the action lands.
 */
export const DEGRADE_FIELDS = [
  'gradientShear',
  'gradientGeometry',
  'strokeDash',
  'imageScaleMode',
  'textStructure',
  'perSideStrokeWidth',
  'layoutStrokeParticipation',
  'programItem',
  'componentProperty',
] as const;

export type DegradeField = (typeof DEGRADE_FIELDS)[number];

/**
 * A lossy-but-continue conversion loss, reported by a converter at the boundary.
 *
 * Distinct from {@link import('./errors').Unavailable}: an `Unavailable` is a HARD
 * fail thrown in pre-flight; the op is REJECTED and never lands. A `DegradeDetail`
 * is a SOFT loss: the op lands, but a nuance couldn't survive the target host's
 * model (a gradient shear penpot can't hold, a dash interval that only maps to a
 * preset, an image scale-mode with no exact equivalent). An op is either rejected
 * OR lands-with-maybe-a-warning, never both.
 *
 * A NEW degrade producer is a converter that returns a non-empty `degrades` array:
 * no engine change needed; {@link DEGRADE_FIELDS} just grows.
 */
export interface DegradeDetail {
  /** Which nuance was lost. Extensible: a new producer adds a member to {@link DEGRADE_FIELDS}. */
  field: DegradeField;
  /** Human-readable reason, same voice as {@link import('./errors').Unavailable}'s `reason`. */
  reason: string;
  /** The lossy neutral input that couldn't cross faithfully. */
  from: unknown;
  /** What it degraded to on the host. */
  to: unknown;
}

/**
 * A {@link DegradeDetail} enriched with WHERE it happened: the host it degraded on
 * and the node it landed against. The engine's apply pass stamps `host` + `ref` onto
 * every detail a `set*` reports; the commit returns these, and the frontends fan
 * them to a registered {@link DegradeSink}.
 */
export interface DegradeWarning extends DegradeDetail {
  host: HostId;
  ref: NodeId;
}

/** A caller-supplied sink for runtime degrade warnings (never a `window`/console side-effect: a callback the caller owns). */
export type DegradeSink = (warning: DegradeWarning) => void;

/** Fan an array of warnings to a sink if one is registered. The ONE forward path every commit site shares. */
export function emitDegrades(
  warnings: readonly DegradeWarning[],
  sink: DegradeSink | undefined,
): void {
  if (!sink) return;
  for (const warning of warnings) sink(warning);
}
