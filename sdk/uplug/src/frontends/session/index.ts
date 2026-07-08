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
  NotifyHandle,
  PluginViewport,
  PluginImage,
  PluginImageHandle,
  PluginFonts,
  PluginFontName,
} from './types';

export {
  figmaSessionFacade,
  type FigmaSessionLike,
  type FigmaShowUIOptions,
} from '../facade/figma/figmaFacade';
export {
  penpotSessionFacade,
  type PenpotSessionLike,
  type PenpotSessionUI,
} from '../facade/penpot/penpotFacade';
