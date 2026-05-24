// packages/renderer/src/index.ts
// Types
export type { CanvasStateProvider, DirtyFlags, InteractionMode, EditingState } from './types';
export type { Disposable, EnginePlugin, EngineContext } from './core/EnginePlugin';
export type {
  PresenceProvider,
  GesturePresence,
  GestureKind,
  NodeTransformOverride,
  KeyedPresence,
} from './core/PresenceProvider';
export type { InputHandler } from './interactions/InteractionLayer';
export type { EngineSystem } from './systems/SystemLayer';

// Core
export { EngineLayer } from './core/EngineLayer';
export { DirtyTracker } from './core/DirtyTracker';
export {
  quantizeZoom,
  lodFlagsFor,
  nextLodFlags,
  FULL_DETAIL,
  LOD_LADDER,
  type LodFlags,
} from './core/lod';

// Engine
export { CanvasEngine } from './CanvasEngine';

// Layers
export { SystemLayer } from './systems/SystemLayer';
export { InteractionLayer, BaseInputHandler } from './interactions/InteractionLayer';
export { RenderingLayer, BaseRenderer } from './rendering/RenderingLayer';

// Systems
export { ViewportManager } from './systems/ViewportManager';
export { CursorManager } from './systems/CursorManager';
export { ComponentSetResizer } from './systems/ComponentSetResizer';
export { AutoLayoutSystem } from './systems/AutoLayoutSystem';
export { TextAutoResizeSystem } from './systems/TextAutoResizeSystem';
export { SpatialIndexSystem, reconcileSpatialIndex } from './systems/SpatialIndexSystem';
export { LodSystem } from './systems/LodSystem';

// Renderers
export { BackgroundRenderer } from './rendering/BackgroundRenderer';
export { NodeSyncRenderer } from './rendering/NodeSyncRenderer';
export { SelectionRenderer } from './rendering/SelectionRenderer';
export { HoverRenderer } from './rendering/HoverRenderer';
export { ContainerLabelRenderer } from './rendering/ContainerLabelRenderer';
export { MarqueeRenderer } from './rendering/MarqueeRenderer';
export { CornerRadiusRenderer } from './rendering/CornerRadiusRenderer';
export { PathEditRenderer } from './rendering/PathEditRenderer';
export { PenPreviewRenderer } from './rendering/PenPreviewRenderer';
export { PencilPreviewRenderer } from './rendering/PencilPreviewRenderer';
export { SnapRenderer } from './rendering/SnapRenderer';
export { InstanceRenderer } from './rendering/InstanceRenderer';
export { CullingRenderer, diffSets } from './rendering/CullingRenderer';

// Handlers
export { NavigationHandler } from './interactions/handlers/NavigationHandler';
export { CreationHandler } from './interactions/handlers/CreationHandler';
export { ClipboardHandler } from './interactions/handlers/ClipboardHandler';
export { SelectionHandler } from './interactions/handlers/SelectionHandler';
export { KeyboardHandler } from './shortcuts/KeyboardHandler';
export { EyedropperHandler } from './interactions/EyedropperHandler';
export { PenCreationHandler } from './interactions/handlers/PenCreationHandler';
export { PencilCreationHandler } from './interactions/handlers/PencilCreationHandler';

// Shapes
export { ShapeFactory } from './shapes/ShapeFactory';
export { BaseShape, clearPatternCache } from './shapes/BaseShape';
export { RectShape } from './shapes/RectShape';
export { EllipseShape } from './shapes/EllipseShape';
export { FrameShape } from './shapes/FrameShape';
export { TextShape } from './shapes/text/TextShape';
export { LineShape } from './shapes/LineShape';
export { ArrowShape } from './shapes/ArrowShape';
export { ImageShape } from './shapes/ImageShape';
export { PathShape } from './shapes/PathShape';
export { SliceShape } from './shapes/SliceShape';
export { SectionShape } from './shapes/SectionShape';
