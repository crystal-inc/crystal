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
  CullingSystem,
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
  // SpatialIndexSystem must run first so the index is current when any
  // downstream culling / hit-test consumer queries it this frame.
  engine.systems.register(new SpatialIndexSystem());
  // CullingSystem runs immediately after so it queries the freshly-updated
  // index (toggles `renderable` on off-screen subtrees).
  engine.systems.register(new CullingSystem());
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
