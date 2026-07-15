import type {
  BaseNode,
  NodeComponents,
  FillComponent,
  StrokeComponent,
  CornerRadiusComponent,
  ChildrenComponent,
  EffectsComponent,
  TextComponent,
  PointsComponent,
  ArrowheadComponent,
  ImageComponent,
  PathComponent,
} from './types';
import type { RadialShapeComponent } from './components/RadialShape';

export type FrameNode = BaseNode & {
  type: 'frame';
  components: NodeComponents & {
    fills: FillComponent;
    strokes: StrokeComponent;
    cornerRadius: CornerRadiusComponent;
    children: ChildrenComponent;
    effects: EffectsComponent;
  };
};

/**
 * A box-less, auto-fitting container. Unlike a frame it carries no
 * fills / strokes / cornerRadius / clip / auto-layout — only `children`
 * (the container discriminator) and `effects` (shadow / blur, 1:1 Figma).
 * Its children scale with the group rather than reflowing per constraints
 * (`parenting.constrainsChildren: false`), and the group refits its bounds to
 * the union of its children (`parenting.autoFitsToChildren: true`).
 */
export type GroupNode = BaseNode & {
  type: 'group';
  components: NodeComponents & {
    children: ChildrenComponent;
    effects: EffectsComponent;
  };
};

export type RectNode = BaseNode & {
  type: 'rect';
  components: NodeComponents & {
    fills: FillComponent;
    strokes: StrokeComponent;
    cornerRadius: CornerRadiusComponent;
    effects: EffectsComponent;
  };
};

export type EllipseNode = BaseNode & {
  type: 'ellipse';
  components: NodeComponents & {
    fills: FillComponent;
    strokes: StrokeComponent;
    effects: EffectsComponent;
  };
};

/**
 * A parametric radial shape. `radialShape.innerRatio` is ABSENT on a polygon
 * (a regular n-gon) and PRESENT on a star (see `StarNode`). Carries the same
 * canonical leaf paint components as `rect` (fills / strokes / scalar corner
 * radius / effects); the contour is derived from `radialShape` via the kernel.
 */
export type PolygonNode = BaseNode & {
  type: 'polygon';
  components: NodeComponents & {
    fills: FillComponent;
    strokes: StrokeComponent;
    cornerRadius: CornerRadiusComponent;
    effects: EffectsComponent;
    radialShape: RadialShapeComponent;
  };
};

/** A parametric star — a radial shape whose `radialShape.innerRatio` is set. */
export type StarNode = BaseNode & {
  type: 'star';
  components: NodeComponents & {
    fills: FillComponent;
    strokes: StrokeComponent;
    cornerRadius: CornerRadiusComponent;
    effects: EffectsComponent;
    radialShape: RadialShapeComponent;
  };
};

export type TextNode = BaseNode & {
  type: 'text';
  components: NodeComponents & {
    text: TextComponent;
    effects: EffectsComponent;
  };
};

export type LineNode = BaseNode & {
  type: 'line';
  components: NodeComponents & {
    strokes: StrokeComponent;
    points: PointsComponent;
    effects: EffectsComponent;
  };
};

export type ArrowNode = BaseNode & {
  type: 'arrow';
  components: NodeComponents & {
    strokes: StrokeComponent;
    points: PointsComponent;
    arrowheads: ArrowheadComponent;
    effects: EffectsComponent;
  };
};

export type ImageNode = BaseNode & {
  type: 'image';
  components: NodeComponents & {
    fills: FillComponent;
    strokes: StrokeComponent;
    cornerRadius: CornerRadiusComponent;
    image: ImageComponent;
    effects: EffectsComponent;
  };
};

export type PathNode = BaseNode & {
  type: 'path';
  components: NodeComponents & {
    fills: FillComponent;
    strokes: StrokeComponent;
    path: PathComponent;
    effects: EffectsComponent;
  };
};

export type SliceNode = BaseNode & {
  type: 'slice';
  components: NodeComponents;
};

export type SectionNode = BaseNode & {
  type: 'section';
  components: NodeComponents & {
    fills: FillComponent;
    strokes: StrokeComponent;
    children: ChildrenComponent;
  };
};

export type SceneNode =
  | FrameNode
  | GroupNode
  | RectNode
  | EllipseNode
  | PolygonNode
  | StarNode
  | TextNode
  | LineNode
  | ArrowNode
  | ImageNode
  | PathNode
  | SliceNode
  | SectionNode;
