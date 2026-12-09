/**
 * The long-lived plugin SESSION (R3) — public surface.
 *
 * A one-shot `runWithFacade` run is a single sync commit. This module adds the
 * ASYNC, per-action, long-lived counterpart: `runAction` (one labeled commit per
 * action boundary), the neutral `PluginRuntime` capability seam + `SessionBackend`,
 * and `openPluginSession` (compose reads + events + the host session façade +
 * lifecycle). The one-shot path is untouched.
 */
export {
  runAction,
  createSessionActionRunner,
  loadActionReads,
  openRecorder,
  NoActiveActionError,
  type SessionActionRunner,
  type ActionReads,
  type OpenRecorder,
} from './action';

export { openPluginSession } from './openPluginSession';

export { unimplementedRuntimePorts, type RuntimePorts } from './stubs';

export type {
  PluginRuntime,
  PluginSession,
  PluginModule,
  SessionBackend,
  OpenPluginSessionOptions,
  PluginUI,
  PluginUIShowOptions,
  PluginClientStorage,
  PluginNotify,
  NotifyOptions,
  NotifyButton,
  NotifyHandle,
  PluginViewport,
  PluginImage,
  PluginImageHandle,
  PluginFonts,
  PluginFontName,
  PluginExport,
  ExportNodeOptions,
  NeutralExportFormat,
} from './types';

// --- R5 side-channel capability factories + host-port interfaces (layer D). Each
// capability is neutral (no @repo/*); the host (apps/web, R5b) implements the port
// and calls the factory to fill the matching PluginRuntime slot. ---
export {
  createNotify,
  type NotifyPort,
  type NotifyPortOptions,
} from '../runtime/notify';
export {
  createViewport,
  type ViewportPort,
  type ViewportState,
} from '../runtime/viewport';
export { createImage, type ImageRegistryPort } from '../runtime/image';
export {
  createClientStorage,
  ClientStorageQuotaError,
  CLIENT_STORAGE_MAX_VALUE_BYTES,
  type KVPort,
  type CreateClientStorageOptions,
} from '../runtime/clientStorage';
export {
  createFonts,
  type FontPort,
  type FontFamilyStyles,
} from '../runtime/fonts';
export {
  createExport,
  ExportEmptyError,
  type ExportPort,
} from '../runtime/export';

export {
  figmaSessionFacade,
  type FigmaSessionLike,
  type FigmaShowUIOptions,
} from '../facade/figma/figmaFacade';
export {
  penpotSessionFacade,
  type PenpotSessionLike,
  type PenpotSessionUI,
  type PenpotNotifyOptions,
  type PenpotUploadedMedia,
  type PenpotSessionFonts,
} from '../facade/penpot/penpotFacade';
