/**
 * The editor's canvas-engine composition, as a package export.
 *
 * Everything here is already how the editor assembles its renderer — the
 * plugin registration (`createRenderCoreEngine`), the one complete
 * `CanvasStateProvider` (`createStateProvider`), the local `PresenceProvider`,
 * and the two module-level publications a non-React caller has to make for
 * that provider to resolve a document and a scene (`setCurrentDoc`,
 * `attachSceneGraph`).
 *
 * It exists because a headless consumer — the `@repo/perf` harness — must boot
 * the REAL editor rather than a lookalike. A second hand-written state
 * provider or a hand-picked subset of plugins would diverge from production
 * silently, and a performance number measured against the divergence would be
 * a number about the harness. Publishing the composition is what keeps there
 * being exactly one of it.
 *
 * This is the package re-exporting its own internals, not bridging another
 * workspace, so it is the documented exception to the no-re-export rule.
 */
export { createRenderCoreEngine } from './setupEngine';
export {
  createStateProvider,
  type AppCanvasStateProvider,
} from './stateProvider';
export { presenceProvider, clearLocalPresence } from './presenceProvider';
export { setCurrentDoc, publishCurrentDoc } from './currentDoc';
export { attachSceneGraph } from '../stores/scene';

export {
  createMainCanvasSession,
  createCanvasSession,
  type CanvasSession,
} from '../workspace/canvasSession';

export { createEditorSpace } from '../editor-space/editorSpace';
export { registerMainCanvasSession } from '../workspace/canvasSession';

// Reuse the product's Page-view composition in headless multi-canvas hosts.
export { createPageCanvasSession } from '../workspace/createPageCanvasSession';
