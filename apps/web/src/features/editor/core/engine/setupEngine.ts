import {
  CanvasEngine,
  ViewportManager,
  CursorManager,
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
  CullingRenderer,
  SelectionRenderer,
  ContainerLabelRenderer,
  MarqueeRenderer,
  CornerRadiusRenderer,
  PathEditRenderer,
  PenPreviewRenderer,
  PencilPreviewRenderer,
  SnapRenderer,
  InstanceRenderer,
  ComponentSetResizer,
  AutoLayoutSystem,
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
  // SpatialIndexSystem must run first so the index is current when any
  // downstream culling / hit-test consumer queries it this frame. Culling
  // itself runs in the rendering layer (CullingRenderer, registered after
  // NodeSyncRenderer) so the shape containers it toggles already exist.
  engine.systems.register(new SpatialIndexSystem());
  engine.systems.register(new ViewportManager());
  engine.systems.register(new CursorManager());
  engine.systems.register(new AutoLayoutSystem());
  engine.systems.register(new TextAutoResizeSystem());
  engine.systems.register(new ComponentSetResizer());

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
  // CullingRenderer runs immediately after NodeSyncRenderer so the shape
  // containers it toggles `renderable` on already exist this frame, and before
  // the stage submit so the flags take effect same-frame. SpatialIndexSystem
  // (a System) has already refreshed the index earlier in systems.update.
  engine.rendering.register(new CullingRenderer());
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
