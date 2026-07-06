import type { HostBackend } from '../HostBackend';
import { createBackend } from '../engine';
import { glazeAdapter } from './adapter';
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
