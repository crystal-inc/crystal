import type { HostBackend } from '../HostBackend';
import { createBackend } from '../engine';
import { crystalAdapter } from './adapter';
export { crystalRichNodeToNeutral } from './adapter';
import type { CrystalSurface } from './surface';
import type { DegradeSink } from '../../degrade';

/**
 * A {@link HostBackend} that applies the neutral operation stream to crystal's
 * async command surface. crystal is a DEFERRED host: the adapter buffers every
 * mutation during the engine's sync apply pass and translates the buffered
 * stream into awaited `surface.*` calls in the engine's post-apply `flush`. All
 * host-neutral machinery (op dispatch, atomic pre-flight, external-ref
 * pre-hydration, commit) lives in the shared engine; crystal is exactly ONE
 * adapter module (`./adapter`).
 */
export const createCrystalBackend = (
  surface: CrystalSurface,
  onDegrade?: DegradeSink,
): HostBackend => createBackend(crystalAdapter(surface, onDegrade));
export { createCrystalRpcBackend } from './rpc';
export {
  decodeCrystalRpcOperations,
  encodeCrystalCommitWarnings,
} from './compatibility/index';
export type { CrystalRpc } from './rpc';
export { componentPropertyValueProblem } from '../../ir/componentProperty';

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
  CrystalProgramEffect,
  CrystalCornerRadius,
  CrystalRGBA,
  CrystalColorStop,
} from './surface';
