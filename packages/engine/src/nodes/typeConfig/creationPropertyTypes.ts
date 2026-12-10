import type {
  BaseNode,
  NodeComponents,
  NodeType,
  TransformComponent,
} from '../types';
import type { FrameCreationProperties } from '../frame/frameCreationProperties';
import type { TextCreationProperties } from '../text/textCreationProperties';
import type { CreationPropertyFieldDefinitions } from './types';

export type CreationPropertyCapture<Value extends object> =
  | {
      readonly kind: 'node-snapshot';
      snapshot(node: BaseNode): Value | null;
    }
  | {
      readonly kind: 'external';
    };

export interface SessionStickyPropertyMemory<Value extends object> {
  readonly kind: 'session-sticky';
  readonly baseline: Value;
  readonly fields: CreationPropertyFieldDefinitions<Value>;
  readonly capture: CreationPropertyCapture<Value>;
}

export interface CreationPropertiesByNodeType {
  text: TextCreationProperties;
  frame: FrameCreationProperties;
  group: null;
  rect: null;
  ellipse: null;
  polygon: null;
  star: null;
  line: null;
  arrow: null;
  image: null;
  path: null;
  slice: null;
  section: null;
}

export type CreationPropertiesFor<Type extends NodeType> =
  CreationPropertiesByNodeType[Type];

export type NodeCreationPropertySnapshot = {
  readonly [Type in NodeType]: CreationPropertiesFor<Type> extends object
    ? {
        readonly type: Type;
        readonly properties: CreationPropertiesFor<Type> | null;
      }
    : never;
}[NodeType];

export type CreationPropertyMemoryByNodeType = {
  readonly [
    Type in keyof CreationPropertiesByNodeType
  ]: CreationPropertiesByNodeType[Type] extends object
    ? SessionStickyPropertyMemory<CreationPropertiesByNodeType[Type]>
    : null;
};

export type CreationPropertyMemoryFor<Type extends NodeType> =
  CreationPropertyMemoryByNodeType[Type];

export interface NodeCreationContentByType {
  text: { readonly textContent?: string };
  frame: undefined;
  group: undefined;
  rect: undefined;
  ellipse: undefined;
  polygon: undefined;
  star: undefined;
  line: undefined;
  arrow: undefined;
  image: undefined;
  path: undefined;
  slice: undefined;
  section: undefined;
}

export type NodeTypeWithoutCreationContent = {
  [Type in NodeType]: NodeCreationContentByType[Type] extends undefined
    ? Type
    : never;
}[NodeType];

export type NodeTypeWithCreationContent = Exclude<
  NodeType,
  NodeTypeWithoutCreationContent
>;

export type NodeCreationContentDefinition<Type extends NodeType> =
  | {
      readonly kind: 'none';
    }
  | {
      readonly kind: 'supported';
      parse(value: unknown): NodeCreationContentByType[Type] | undefined;
    };

export interface NodeDefaultsContext<Type extends NodeType> {
  readonly transform: TransformComponent;
  readonly creationProperties: CreationPropertiesFor<Type>;
  readonly content: NodeCreationContentByType[Type] | undefined;
}

export interface WrappingDefinition {
  readonly removesDefaultFillsWhenWrappingExistingNodes: boolean;
}

export interface NodeDefaultsDefinition<Type extends NodeType> {
  readonly name: string;
  readonly creationContent: NodeCreationContentDefinition<Type>;
  createComponents(
    context: NodeDefaultsContext<Type>,
  ): Partial<Omit<NodeComponents, 'transform' | 'appearance'>>;
}
