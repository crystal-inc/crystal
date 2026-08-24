import type { HostBackend } from '../HostBackend';
import { createBackend } from '../engine';
import { crystalAdapter } from './adapter';
export { crystalRichNodeToNeutral } from './adapter';
import type { CrystalSurface } from './surface';

/**
 * A {@link HostBackend} that applies the neutral operation stream to crystal's
 * async command surface. crystal is a DEFERRED host: the adapter buffers every
 * mutation during the engine's sync apply pass and translates the buffered
 * stream into awaited `surface.*` calls in the engine's post-apply `flush`. All
 * host-neutral machinery (op dispatch, atomic pre-flight, external-ref
 * pre-hydration, commit) lives in the shared engine; crystal is exactly ONE
 * adapter module (`./adapter`).
 */
export const createCrystalBackend = (surface: CrystalSurface): HostBackend => createBackend(crystalAdapter(surface));
/**
 * The crystal host converter, exported beside {@link crystalRichNodeToNeutral} so a
 * host binding has BOTH directions.
 *
 * The read direction alone is not enough for anything that has to write back
 * what it read: a caller with only `crystalRichNodeToNeutral` would have to invent
 * its own neutral → host mapping, and two mappings of one boundary drift.
 */
export { crystalConverter } from '../../convert/crystal';
/**
 * The colour half of the same boundary.
 *
 * A layout grid's colour is the one value in the neutral overlay model that is
 * not already a number: the neutral grid carries a CSS hex and crystal carries an
 * `RGBA`. A host binding that has to read or write a grid needs the conversion,
 * and writing its own would be a second answer to "what colour is this band" —
 * the exact drift `crystalConverter` is exported to prevent for paints.
 */
export { crystalRGBAToHex, hexToCrystalRGBA } from '../../convert/crystal/color';
export { createCrystalRpcBackend } from './rpc';
export type { CrystalRpc } from './rpc';

// The structural crystal surface + rich-node shapes, re-exported so a host binding
// (apps/web's plugin backend) can build a `CrystalSurface` off its own
// `WorkspaceSurface` without importing adapter internals.
export type {
  CrystalSurface,
  CrystalRichNode,
  CrystalOpResult,
  CrystalHandle,
  CrystalPaint,
  CrystalFill,
  CrystalStroke,
  CrystalEffect,
  CrystalCornerRadius,
  CrystalRGBA,
  CrystalColorStop,
} from './surface';
