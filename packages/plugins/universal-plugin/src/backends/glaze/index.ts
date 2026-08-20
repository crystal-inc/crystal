import type { HostBackend } from '../HostBackend';
import { createBackend } from '../engine';
import { glazeAdapter } from './adapter';
export { glazeRichNodeToNeutral } from './adapter';
import type { GlazeSurface } from './surface';

/**
 * A {@link HostBackend} that applies the neutral operation stream to glaze's
 * async command surface. glaze is a DEFERRED host: the adapter buffers every
 * mutation during the engine's sync apply pass and translates the buffered
 * stream into awaited `surface.*` calls in the engine's post-apply `flush`. All
 * host-neutral machinery (op dispatch, atomic pre-flight, external-ref
 * pre-hydration, commit) lives in the shared engine; glaze is exactly ONE
 * adapter module (`./adapter`).
 */
export const createGlazeBackend = (surface: GlazeSurface): HostBackend => createBackend(glazeAdapter(surface));
/**
 * The glaze host converter, exported beside {@link glazeRichNodeToNeutral} so a
 * host binding has BOTH directions.
 *
 * The read direction alone is not enough for anything that has to write back
 * what it read: a caller with only `glazeRichNodeToNeutral` would have to invent
 * its own neutral → host mapping, and two mappings of one boundary drift.
 */
export { glazeConverter } from '../../convert/glaze';
/**
 * The colour half of the same boundary.
 *
 * A layout grid's colour is the one value in the neutral overlay model that is
 * not already a number: the neutral {@link LayoutGrid} carries a CSS hex and
 * glaze carries an `RGBA`. A host binding that has to read or write a grid
 * needs the conversion, and writing its own would be a second answer to "what
 * colour is this band" — the exact drift `glazeConverter` is exported to
 * prevent for paints.
 */
export { glazeRGBAToHex, hexToGlazeRGBA } from '../../convert/glaze/color';
export { createGlazeRpcBackend } from './rpc';
export type { GlazeRpc } from './rpc';

// The structural glaze surface + rich-node shapes, re-exported so a host binding
// (apps/web's plugin backend) can build a `GlazeSurface` off its own
// `WorkspaceSurface` without importing adapter internals.
export type {
  GlazeSurface,
  GlazeRichNode,
  GlazeOpResult,
  GlazeHandle,
  GlazePaint,
  GlazeFill,
  GlazeStroke,
  GlazeEffect,
  GlazeCornerRadius,
  GlazeRGBA,
  GlazeColorStop,
} from './surface';
