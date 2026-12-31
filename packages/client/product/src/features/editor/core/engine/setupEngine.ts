import {
  RenderCoreCanvasEngine,
  type RenderCoreHost,
  ViewportManager,
  CursorManager,
  SnapGuideStore,
  NavigationHandler,
  ProgramInteractionHandler,
  CreationHandler,
  ClipboardHandler,
  SelectionHandler,
  KeyboardHandler,
  PenCreationHandler,
  PencilCreationHandler,
  EyedropperHandler,
  SpatialIndexSystem,
  LodSystem,
  SceneGeometrySystem,
} from '@repo/renderer';
import { SceneGeometryProjection } from '@repo/renderer';
import { notify } from '@repo/ui-kit/feedback/notify';
import { stageImagePaint } from '@/features/editor/core/images/stageImagePaint';
import { stageRasterImage } from '@/features/editor/core/images/stageImage';
import { ImageConversionError } from '@/shared/images/convertImage';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  getCanvasVisibleRect,
  useCanvasViewportSizeStore,
} from '../stores/canvasViewportSize';
import { getCurrentDoc } from './currentDoc';
import { pasteDesign } from '../operations/pasteDesign';
import { recognizePastedDesign } from '../operations/recognizePastedDesign';
import { createWorkspaceClipboardTransfer } from '../clipboard/createWorkspaceClipboardTransfer';

/**
 * Assemble the `RenderCoreCanvasEngine` (the render-core renderer) with its
 * systems + interaction handlers. render-core paints from the delta, chrome,
 * and presence streams. Two plugins are wired specifically for render-core:
 *   - `ViewportManager(engine.viewportSink)`: pushes `set_viewport`,
 *   - `EyedropperHandler(core.samplePixel)`: reads the picked pixel off the
 *     Skia surface.
 *
 * The host (`useCanvasEngine`) loads render-core + creates the canvas, then
 * passes the handle here.
 */
export function createRenderCoreEngine(
  // Accept the FULL host boundary: `samplePixel` may return a Promise on an IPC
  // (Tauri native) host. `EyedropperHandler`'s `PixelSampler` already accepts a
  // `Promise<RGBA | null>`, so the sync WASM host and the async native host both
  // fit; no per-handle narrowing needed.
  core: RenderCoreHost,
  canvas: HTMLCanvasElement,
  document?: WorkspaceDoc,
  publishLegacyTextSources = true,
  viewportSize: Pick<
    typeof useCanvasViewportSizeStore,
    'getState'
  > = useCanvasViewportSizeStore,
): RenderCoreCanvasEngine {
  const engine = new RenderCoreCanvasEngine(core, canvas, {
    publishLegacyTextSources,
    resolveAssetBytes: (key) =>
      (document ?? getCurrentDoc())?.loadImage(key) ?? null,
  });

  // Systems. LodSystem first so ctx.lodFlags is current before the delta
  // serializes; ViewportManager wired to the render-core viewport sink.
  // SpatialIndexSystem follows SceneGeometrySystem: it indexes the geometry
  // that system derives, and reads the ids it refeeds into the same frame.
  engine.systems.register(new LodSystem());
  engine.systems.register(new ViewportManager(engine.viewportSink));
  engine.systems.register(new CursorManager());
  engine.systems.register(
    new SceneGeometrySystem(
      new SceneGeometryProjection({
        getTextLayoutMetrics: () => engine.getTextLayoutMetricsProvider(),
      }),
    ),
  );
  engine.systems.register(new SpatialIndexSystem());
  // SnapGuideStore: the backend-neutral 'snap' plugin. render-core has no
  // rendering layer, so this state-only store receives the gestures'
  // `setGuides`/`clearGuides` (unchanged call sites) and ChromeProducer reads
  // them back via `getGuides()` for the chrome channel.
  engine.systems.register(new SnapGuideStore());

  // Interaction handlers: the eyedropper reads the Skia surface.
  engine.interactions.register(new ProgramInteractionHandler());
  engine.interactions.register(new NavigationHandler());
  engine.interactions.register(new CreationHandler());
  engine.interactions.register(new PenCreationHandler());
  engine.interactions.register(new PencilCreationHandler());
  engine.interactions.register(new SelectionHandler());
  engine.interactions.register(new KeyboardHandler());
  engine.interactions.register(
    new ClipboardHandler({
      clipboardTransfer: createWorkspaceClipboardTransfer(
        () => document ?? getCurrentDoc(),
        () => engine.getTextLayoutMetricsProvider(),
      ),
      stageImagePaint: (file) => {
        const doc = document ?? getCurrentDoc();
        if (!doc) {
          throw new Error('Cannot paste an image without an active workspace');
        }
        return stageImagePaint(doc, file);
      },
      stageImage: (file) => {
        const doc = document ?? getCurrentDoc();
        if (!doc) {
          throw new Error('Cannot paste an image without an active workspace');
        }
        return stageRasterImage(doc, file);
      },
      readDesign: (pasted) => {
        const doc = document ?? getCurrentDoc();
        const design = doc && recognizePastedDesign(pasted);
        if (!design) return null;
        return design.then(
          (found) => found && ((at) => pasteDesign(doc, found, at)),
        );
      },
      uncoveredRect: () => getCanvasVisibleRect(viewportSize),
      onExternalError: (error, action) => {
        if (error instanceof ImageConversionError)
          notify(error.userMessage, { severity: 'error' });
        else if (action === 'drop')
          notify('Could not add one or more images.', { severity: 'error' });
      },
    }),
  );
  engine.interactions.register(
    new EyedropperHandler(
      (x, y) => core.samplePixel(x, y),
      core.sampleRegion
        ? (x, y, width, height) => core.sampleRegion!(x, y, width, height)
        : undefined,
    ),
  );

  return engine;
}
