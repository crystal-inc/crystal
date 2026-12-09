import type { Paint } from '../paint';
import type { Stroke } from '../stroke';
import type { Effect } from '../ir/read';
import type { DegradeDetail } from '../degrade';

/**
 * The uniform envelope every NEUTRAL → HOST conversion returns: the host `value`
 * PLUS the soft losses that couldn't cross faithfully. A lossless conversion
 * returns `{ value, degrades: [] }`; a lossy-but-continue one (penpot gradient
 * shear, dash-preset collapse, image scale-mode) reports the loss in `degrades`.
 * A HARD "can't emit at all" stays a thrown {@link import('../errors').Unavailable},
 * never a `degrades` entry.
 */
export interface ConversionResult<H> {
  value: H;
  degrades: DegradeDetail[];
}

/**
 * A TOTAL, BIDIRECTIONAL bridge between the neutral IR and one host's shapes.
 * One member per neutral construct, BOTH directions — a host implements ALL of
 * them (map faithfully, or throw a typed {@link import('../errors').Unavailable}).
 * Omission is a compile error, so a new neutral construct can't silently skip a
 * host: adding a member forces every converter to answer for it.
 *
 * The NEUTRAL → HOST members return a {@link ConversionResult} — a uniform
 * `{ value, degrades }` envelope, so a converter can report a soft loss alongside
 * the value it still produced (never a silently-dropped nuance). The HOST →
 * NEUTRAL (read) members are unchanged: they return a bare neutral value and throw
 * `Unavailable` for anything unreadable (a read is exact-or-throw, never a degrade).
 *
 * `HPaint` / `HStroke` / `HEffect` are the host's own paint / stroke / effect
 * representations (e.g. Figma's ambient `Paint` / `Effect`). `HEffect` defaults to
 * `unknown` — a host that hasn't modelled its effect shape (figma / penpot today)
 * declares the members but throws `Unavailable`, exactly as it does for strokes.
 */
export interface HostConverter<
  HPaint,
  HStroke,
  HEffect = unknown,
  HReadEffect = HEffect,
> {
  readonly host: string;
  /** Neutral → host (+ soft losses). Throws `Unavailable` for a construct this host can't emit. */
  paintToHost(paint: Paint): ConversionResult<HPaint>;
  /** Host → neutral. Throws `Unavailable` for a host paint we can't read back. */
  paintToNeutral(hostPaint: HPaint): Paint;
  /** Neutral → host (+ soft losses). Throws `Unavailable` for a construct this host can't emit. */
  strokeToHost(stroke: Stroke): ConversionResult<HStroke>;
  /** Host → neutral. Throws `Unavailable` for a host stroke we can't read back. */
  strokeToNeutral(hostStroke: HStroke): Stroke;
  /** Neutral → host (+ soft losses). Throws `Unavailable` for an effect this host can't emit. */
  effectToHost(effect: Effect): ConversionResult<HEffect>;
  /** Host → neutral. Throws `Unavailable` for a host effect we can't read back (READ path). */
  effectToNeutral(hostEffect: HReadEffect): Effect;
}
