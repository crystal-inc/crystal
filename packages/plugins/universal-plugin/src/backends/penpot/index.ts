import type { Penpot } from '@penpot/plugin-types';
import type { HostBackend } from '../HostBackend';
import { createBackend } from '../engine';
import { penpotAdapter } from './adapter';

/**
 * A {@link HostBackend} that applies the neutral operation stream to the real
 * `penpot` global. All host-neutral machinery (op dispatch, atomic pre-flight,
 * external-ref pre-hydration, commit) lives in the shared engine; penpot is now
 * exactly ONE adapter module (`./adapter`).
 */
export const createPenpotBackend = (
  penpot: Penpot,
  pluginId?: string,
): HostBackend => createBackend(penpotAdapter(penpot, pluginId));
