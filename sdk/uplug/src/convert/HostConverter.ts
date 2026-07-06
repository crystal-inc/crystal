import type { Paint } from '../paint';
import type { Stroke } from '../stroke';

/**
 * A TOTAL, BIDIRECTIONAL bridge between the neutral IR and one host's shapes.
 * One member per neutral construct, BOTH directions — a host implements ALL of
 * them (map faithfully, or throw a typed {@link import('../errors').Unavailable}).
 * Omission is a compile error, so a new neutral construct can't silently skip a
 * host: adding a member forces every converter to answer for it.
 *
 * `HPaint` / `HStroke` are the host's own paint / stroke representations (e.g.
 * Figma's ambient `Paint`).
 */
export interface HostConverter<HPaint, HStroke> {
  readonly host: string;
  /** Neutral → host. Throws `Unavailable` for a construct this host can't emit. */
  paintToHost(paint: Paint): HPaint;
  /** Host → neutral. Throws `Unavailable` for a host paint we can't read back. */
  paintToNeutral(hostPaint: HPaint): Paint;
  /** Neutral → host. Throws `Unavailable` for a construct this host can't emit. */
  strokeToHost(stroke: Stroke): HStroke;
  /** Host → neutral. Throws `Unavailable` for a host stroke we can't read back. */
  strokeToNeutral(hostStroke: HStroke): Stroke;
}
