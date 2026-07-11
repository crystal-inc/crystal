import {
  CanvasEngine,
  RenderCoreCanvasEngine,
  type RenderCoreHandle,
  ViewportManager,
  CursorManager,
  SnapGuideStore,
  NavigationHandler,
  CreationHandler,
  ClipboardHandler,
  SelectionHandler,
  KeyboardHandler,
  PenCreationHandler,
  PencilCreationHandler,
  EyedropperHandler,
  BackgroundRenderer,
  HoverRenderer,
  NodeSyncRenderer,
  SelectionRenderer,
  ContainerLabelRenderer,
  MarqueeRenderer,
  CornerRadiusRenderer,
  PathEditRenderer,
  PenPreviewRenderer,
  PencilPreviewRenderer,
  SnapRenderer,
  InstanceRenderer,
  BoundsFitSystem,
  AutoLayoutSystem,
  ConstraintsSystem,
  TextAutoResizeSystem,
  SpatialIndexSystem,
  LodSystem,
  ShapeFactory,
  RectShape,
  EllipseShape,
  FrameShape,
  TextShape,
  LineShape,
  ArrowShape,
  ImageShape,
  PathShape,
  SliceShape,
  SectionShape,
} from '@repo/renderer';

export function createEngine(): CanvasEngine {
  const engine = new CanvasEngine();

  // Systems
  // LodSystem runs FIRST so the level-of-detail flags (ctx.lodFlags) are
  // current before any shape redraws this frame — on a zoom step change it
  // calls dirtyTracker.markAll() and the rendering layer (NodeSyncRenderer /
  // ContainerLabelRenderer) then redraws against the fresh flags.
  engine.systems.register(new LodSystem());
  // SpatialIndexSystem keeps the hit-test SpatialIndex current each frame
  // (consumed by SelectionHandler / NodeDragInteraction candidate pre-filtering
  // at pointer-event time).
  engine.systems.register(new SpatialIndexSystem());
  engine.systems.register(new ViewportManager());
  engine.systems.register(new CursorManager());
  engine.systems.register(new AutoLayoutSystem());
  // ConstraintsSystem AFTER AutoLayoutSystem: a constraints frame nested in an
  // auto-layout frame is moved/sized by auto-layout first, then this system sees
  // the size delta and cascades pin/scale to its (non-auto-layout) grandchildren.
  engine.systems.register(new ConstraintsSystem());
  engine.systems.register(new TextAutoResizeSystem());
  engine.systems.register(new BoundsFitSystem());

  // Shape factory
  const shapeFactory = new ShapeFactory();
  shapeFactory.register('rect', RectShape);
  shapeFactory.register('ellipse', EllipseShape);
  shapeFactory.register('frame', FrameShape);
  shapeFactory.register('text', TextShape);
  shapeFactory.register('line', LineShape);
  shapeFactory.register('arrow', ArrowShape);
  shapeFactory.register('image', ImageShape);
  shapeFactory.register('path', PathShape);
  shapeFactory.register('slice', SliceShape);
  shapeFactory.register('section', SectionShape);

  // Renderers
  engine.rendering.register(new BackgroundRenderer());
  engine.rendering.register(new NodeSyncRenderer(shapeFactory));
  engine.rendering.register(new HoverRenderer());
  engine.rendering.register(new SelectionRenderer());
  engine.rendering.register(new ContainerLabelRenderer());
  engine.rendering.register(new MarqueeRenderer());
  engine.rendering.register(new CornerRadiusRenderer());
  engine.rendering.register(new PathEditRenderer());
  engine.rendering.register(new PenPreviewRenderer());
  engine.rendering.register(new PencilPreviewRenderer());
  engine.rendering.register(new SnapRenderer());
  engine.rendering.register(new InstanceRenderer());

  // Interaction handlers
  engine.interactions.register(new NavigationHandler());
  engine.interactions.register(new CreationHandler());
  engine.interactions.register(new PenCreationHandler());
  engine.interactions.register(new PencilCreationHandler());
  engine.interactions.register(new SelectionHandler());
  engine.interactions.register(new KeyboardHandler());
  engine.interactions.register(new ClipboardHandler());
  engine.interactions.register(new EyedropperHandler());

  return engine;
}

/**
 * Assemble the forked `RenderCoreCanvasEngine` (the flip's render-core renderer)
 * with the SAME systems + interaction handlers as the PixiJS engine — minus the
 * `rendering/` PixiJS layer (render-core paints from the delta + chrome +
 * presence). Two plugins are wired for the render-core backend:
 *   - `ViewportManager(engine.viewportSink)` — pushes `set_viewport` instead of
 *     mutating a Pixi container transform,
 *   - `EyedropperHandler(core.samplePixel)` — reads the picked pixel off the
 *     Skia surface instead of the PixiJS `extract`.
 *
 * The host (`useCanvasEngine` / the validation route) loads render-core + creates
 * the GL canvas, then passes the handle here. The flip flag (`engineFlip.ts`)
 * selects between this and `createEngine` at construction.
 */
export function createRenderCoreEngine(
  // Accept the FULL host boundary — `samplePixel` may return a Promise on an IPC
  // (Tauri native) host. `EyedropperHandler`'s `PixelSampler` already accepts a
  // `Promise<RGBA | null>`, so the sync WASM host and the async native host both
  // fit; no per-handle narrowing needed.
  core: RenderCoreHandle,
  canvas: HTMLCanvasElement,
): RenderCoreCanvasEngine {
  const engine = new RenderCoreCanvasEngine(core, canvas);

  // Systems — same registration ORDER as the PixiJS engine. LodSystem first so
  // ctx.lodFlags is current before the delta serializes; SpatialIndexSystem next
  // (hit-test candidate pre-filtering); ViewportManager wired to the render-core
  // viewport sink.
  engine.systems.register(new LodSystem());
  engine.systems.register(new SpatialIndexSystem());
  engine.systems.register(new ViewportManager(engine.viewportSink));
  engine.systems.register(new CursorManager());
  engine.systems.register(new AutoLayoutSystem());
  // ConstraintsSystem AFTER AutoLayoutSystem: a constraints frame nested in an
  // auto-layout frame is moved/sized by auto-layout first, then this system sees
  // the size delta and cascades pin/scale to its (non-auto-layout) grandchildren.
  engine.systems.register(new ConstraintsSystem());
  engine.systems.register(new TextAutoResizeSystem());
  engine.systems.register(new BoundsFitSystem());
  // SnapGuideStore: the backend-neutral 'snap' plugin. Under PixiJS the SnapRenderer
  // holds + draws the guides; the fork has no rendering layer, so this state-only
  // store receives the gestures' `setGuides`/`clearGuides` (unchanged call sites)
  // and ChromeProducer reads them back via `getGuides()` for the chrome channel.
  engine.systems.register(new SnapGuideStore());

  // Interaction handlers — identical set; the eyedropper reads the Skia surface.
  engine.interactions.register(new NavigationHandler());
  engine.interactions.register(new CreationHandler());
  engine.interactions.register(new PenCreationHandler());
  engine.interactions.register(new PencilCreationHandler());
  engine.interactions.register(new SelectionHandler());
  engine.interactions.register(new KeyboardHandler());
  engine.interactions.register(new ClipboardHandler());
  engine.interactions.register(
    new EyedropperHandler((x, y) => core.samplePixel(x, y)),
  );

  return engine;
}
