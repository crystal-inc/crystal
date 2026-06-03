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
  BooleanOperationComponent,
} from './types';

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

export type BooleanOperationNode = BaseNode & {
  type: 'boolean_operation';
  components: NodeComponents & {
    booleanOperation: BooleanOperationComponent;
    children: ChildrenComponent;
  };
};

export type SceneNode =
  | FrameNode
  | RectNode
  | EllipseNode
  | TextNode
  | LineNode
  | ArrowNode
  | ImageNode
  | PathNode
  | SliceNode
  | SectionNode
  | BooleanOperationNode;
