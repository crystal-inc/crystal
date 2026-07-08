import type { Paint } from '../paint';
import type { Stroke } from '../stroke';
import type { Effect } from '../ir/read';

/**
 * A TOTAL, BIDIRECTIONAL bridge between the neutral IR and one host's shapes.
 * One member per neutral construct, BOTH directions — a host implements ALL of
 * them (map faithfully, or throw a typed {@link import('../errors').Unavailable}).
 * Omission is a compile error, so a new neutral construct can't silently skip a
 * host: adding a member forces every converter to answer for it.
 *
 * `HPaint` / `HStroke` / `HEffect` are the host's own paint / stroke / effect
 * representations (e.g. Figma's ambient `Paint` / `Effect`). `HEffect` defaults to
 * `unknown` — a host that hasn't modelled its effect shape (figma / penpot today)
 * declares the members but throws `Unavailable`, exactly as it does for strokes.
 */
export interface HostConverter<HPaint, HStroke, HEffect = unknown> {
  readonly host: string;
  /** Neutral → host. Throws `Unavailable` for a construct this host can't emit. */
  paintToHost(paint: Paint): HPaint;
  /** Host → neutral. Throws `Unavailable` for a host paint we can't read back. */
  paintToNeutral(hostPaint: HPaint): Paint;
  /** Neutral → host. Throws `Unavailable` for a construct this host can't emit. */
  strokeToHost(stroke: Stroke): HStroke;
  /** Host → neutral. Throws `Unavailable` for a host stroke we can't read back. */
  strokeToNeutral(hostStroke: HStroke): Stroke;
  /** Neutral → host. Throws `Unavailable` for an effect this host can't emit. */
  effectToHost(effect: Effect): HEffect;
  /** Host → neutral. Throws `Unavailable` for a host effect we can't read back (READ path). */
  effectToNeutral(hostEffect: HEffect): Effect;
}
