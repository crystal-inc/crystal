import type {
  NodeComponents,
  NodeType,
  TransformComponent,
} from '../types';
import type { TextCreationDefaults } from '../text/textCreationDefaults';
import type { CreationPropertyFieldDefinitions } from './types';

export interface SessionStickyPropertyMemory<Value extends object> {
  readonly kind: 'session-sticky';
  readonly baseline: Value;
  readonly fields: CreationPropertyFieldDefinitions<Value>;
}

export interface CreationPropertiesByNodeType {
  text: TextCreationDefaults;
  frame: null;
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

export interface CreationPropertyMemoryByNodeType {
  text: SessionStickyPropertyMemory<TextCreationDefaults>;
  frame: null;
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

export interface NodeDefaultsContext<Type extends NodeType> {
  readonly transform: TransformComponent;
  readonly creationProperties: CreationPropertiesFor<Type>;
  readonly content: NodeCreationContentByType[Type];
}

export interface WrappingDefinition {
  readonly removesDefaultFillsWhenWrappingExistingNodes: boolean;
}

export interface NodeDefaultsDefinition<Type extends NodeType> {
  readonly name: string;
  createComponents(
    context: NodeDefaultsContext<Type>,
  ): Partial<Omit<NodeComponents, 'transform' | 'appearance'>>;
}
