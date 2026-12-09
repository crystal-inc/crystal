/// <reference types="@figma/plugin-typings" />
import type { HostBackend } from '../HostBackend';
import { createBackend } from '../engine';
import { figmaAdapter } from './adapter';

/**
 * A {@link HostBackend} that applies the neutral operation stream to the real
 * `figma` global. All host-neutral machinery (op dispatch, atomic pre-flight,
 * external-ref pre-hydration, commit) lives in the shared engine; figma is now
 * exactly ONE adapter module (`./adapter`).
 */
export const createFigmaBackend = (figma: PluginAPI): HostBackend =>
  createBackend(figmaAdapter(figma));
