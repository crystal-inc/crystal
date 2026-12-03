import type { XmlFragment } from 'yjs';
import type { BuiltinEffect, Fill, Paint, RGBA, Stroke } from '@repo/paint';
import type { TextRange } from '../text/textRange';
import type { LetterSpacingValue, LineHeightValue } from '../text/schema';
import type { ListKind } from '../text/markOps';
import type { BaseNode, NodeComponents } from '../types';
import type { SceneTarget } from '../../scene/targets';

export type EditCapability =
  | 'rename'
  | 'move'
  | 'resize'
  | 'rotate'
  | 'flip'
  | 'constraints'
  | 'layout-container'
  | 'layout-child'
  | 'clip-content'
  | 'style'
  | 'content'
  | 'component-property'
  | 'component-swap'
  | 'lock'
  | 'export'
  | 'behavior'
  | 'theme'
  | 'vector-geometry'
  | 'structure';

export type EditDecision =
  | { readonly enabled: true }
  | {
      readonly enabled: false;
      readonly reason:
        | 'unsupported'
        | 'restricted-by-instance'
        | 'locked'
        | 'read-only'
        | 'mixed-selection';
    };

/** Support is independent of restrictions such as locks or instance ownership. */
export interface PropertyAvailability {
  readonly supported: boolean;
  readonly decision: EditDecision;
}

export interface EditTargetContext {
  readonly target: SceneTarget;
  readonly node: BaseNode;
  /** Stable CRDT baseline when the node is a detached planning or preview view. */
  readonly textRangeReference?: XmlFragment;
  readonly readOnly?: boolean;
  /**
   * The write re-resolves a value the document already declares (a bound
   * Token re-evaluated), not an edit of the layer: a lock does not stop it.
   */
  readonly reevaluation?: boolean;
}

export interface ResolveEditDecisionInput {
  readonly property: PropertyTarget;
  readonly targets: readonly EditTargetContext[];
}

export interface PropertyDefinition {
  readonly kind: 'property';
  readonly capabilities: readonly EditCapability[];
  readonly bindable: boolean;
}

export interface StructuralDefinition {
  readonly kind: 'structural';
  readonly capabilities: readonly EditCapability[];
}

export interface InternalDefinition {
  readonly kind: 'internal';
  readonly capabilities: readonly [];
}

export interface TextDocumentDefinition {
  readonly kind: 'text-document';
  readonly capabilities: readonly EditCapability[];
}

export interface NestedDefinition<Value extends object> {
  readonly kind: 'nested';
  readonly capabilities: readonly [];
  readonly fields: FieldSchemas<Value>;
}

export interface StableCollectionDefinition<Item extends object> {
  readonly kind: 'stable-collection';
  readonly capabilities: readonly EditCapability[];
  readonly itemFields: FieldSchemas<Item>;
}

export interface DynamicRecordDefinition {
  readonly kind: 'dynamic-record';
  readonly capabilities: readonly EditCapability[];
  readonly bindable: boolean;
}

export type FieldDefinition<Value> =
  | PropertyDefinition
  | StructuralDefinition
  | InternalDefinition
  | TextDocumentDefinition
  | (NonNullable<Value> extends readonly (infer Item)[]
      ? Item extends object
        ? StableCollectionDefinition<Item>
        : never
      : never)
  | (NonNullable<Value> extends object
      ? NestedDefinition<NonNullable<Value>> | DynamicRecordDefinition
      : never);

export type FieldSchemas<Value extends object> = {
  readonly [Key in keyof Value]-?: FieldDefinition<Value[Key]>;
};

export interface ComponentPropertySchema<Value extends object> {
  readonly kind: 'fields';
  readonly fields: FieldSchemas<Value>;
  /** Creates an optional supported component on its first semantic property edit. */
  readonly create?: () => Value;
}

export type ComponentPropertySchemas = {
  readonly [Key in keyof NodeComponents]-?: ComponentPropertySchema<
    NonNullable<NodeComponents[Key]>
  >;
};

type DirectPath<Value extends object> = {
  [Key in keyof Value]-?: readonly [Key];
}[keyof Value];

type FlexLayoutLeafPath =
  | readonly ['flexLayout', 'direction']
  | readonly ['flexLayout', 'sizing', 'horizontal' | 'vertical']
  | readonly ['flexLayout', 'alignment', 'horizontal' | 'vertical']
  | readonly ['flexLayout', 'distribution', 'mode' | 'gap']
  | readonly ['flexLayout', 'wrap']
  | readonly ['flexLayout', 'counterAxis', 'mode' | 'gap']
  | readonly ['flexLayout', 'stacking']
  | readonly ['flexLayout', 'padding', 'top' | 'right' | 'bottom' | 'left']
  | readonly ['flexLayout', 'strokesIncludedInLayout'];

type ChildrenPath =
  | readonly ['clipContent']
  | readonly ['flexLayout']
  | FlexLayoutLeafPath;

type FlexItemLeafPath =
  | readonly ['sizing', 'horizontal' | 'vertical']
  | readonly ['bounds', 'horizontal' | 'vertical', 'min' | 'max'];

type ComponentFieldPath<Key extends keyof NodeComponents> =
  Key extends 'instanceOverrides'
    ? never
    :
        | (Key extends 'children'
            ? ChildrenPath
            : Key extends 'layoutChild'
              ? DirectPath<NonNullable<NodeComponents[Key]>> | FlexItemLeafPath
              : DirectPath<NonNullable<NodeComponents[Key]>>)
        | (Key extends 'componentProperties'
            ? readonly ['values', string]
            : never);

export type NodeFieldTarget = {
  readonly kind: 'node-field';
  readonly field: 'name';
};

type ComponentFieldTargetFor<
  Key extends keyof NodeComponents,
  Path = ComponentFieldPath<Key>,
> =
  Path extends ComponentFieldPath<Key>
    ? {
        readonly kind: 'component-field';
        readonly component: Key;
        readonly path: Path;
      }
    : never;

export type ComponentFieldTarget = {
  [Key in keyof NodeComponents]-?: ComponentFieldTargetFor<Key>;
}[keyof NodeComponents];

type StableCollectionItems = {
  readonly fills: Fill;
  readonly strokes: Stroke;
  readonly effects: BuiltinEffect;
};

type DirectCollectionItemFieldTarget = {
  [Component in keyof StableCollectionItems]-?: {
    [Field in keyof StableCollectionItems[Component]]-?: {
      readonly kind: 'collection-item-field';
      readonly component: Component;
      readonly itemId: string;
      readonly field: Field;
    } & (Component extends 'fills' ? { readonly range?: TextRange } : unknown);
  }[keyof StableCollectionItems[Component]];
}[keyof StableCollectionItems];

type NestedEffectFieldTarget = {
  readonly kind: 'collection-item-field';
  readonly component: 'effects';
  readonly itemId: string;
  readonly field: 'offset';
  readonly subField: keyof NonNullable<BuiltinEffect['offset']>;
};

type GradientStopColorTarget = {
  [Component in 'fills' | 'strokes']: {
    readonly kind: 'collection-item-field';
    readonly component: Component;
    readonly itemId: string;
    readonly field: 'paint';
    readonly stopId: string;
  } & (Component extends 'fills' ? { readonly range?: TextRange } : unknown);
}['fills' | 'strokes'];

export type CollectionItemFieldTarget =
  | DirectCollectionItemFieldTarget
  | NestedEffectFieldTarget
  | GradientStopColorTarget;

export interface TextFieldValues {
  readonly fills: Fill[];
  readonly fontSize: number;
  readonly fontFamily: string;
  readonly fontWeight: number;
  readonly lineHeight: LineHeightValue;
  readonly letterSpacing: LetterSpacingValue;
  readonly paragraphSpacing: number;
  readonly paragraphIndent: number;
  readonly textAlign: 'left' | 'center' | 'right' | 'justify';
  readonly listStyle: ListKind;
  readonly textCase: 'none' | 'upper' | 'lower' | 'title' | 'small-caps';
  readonly textDecoration: 'none' | 'underline' | 'strike' | 'underline-strike';
  readonly content: string;
}

export type TextFieldTarget = {
  [Field in keyof TextFieldValues]-?: {
    readonly kind: 'text-field';
    readonly field: Field;
  } & (Field extends 'fills' ? { readonly range?: TextRange } : unknown);
}[keyof TextFieldValues];

export type PropertyTarget =
  | NodeFieldTarget
  | ComponentFieldTarget
  | CollectionItemFieldTarget
  | TextFieldTarget;

type ValueAtPath<Value, Path> = Path extends readonly [
  infer Field,
  ...infer Rest,
]
  ? Field extends keyof NonNullable<Value>
    ? Rest extends readonly []
      ? NonNullable<Value>[Field]
      : ValueAtPath<NonNullable<NonNullable<Value>[Field]>, Rest>
    : never
  : never;

type ComponentValueAtPath<
  Component extends keyof NodeComponents,
  Path,
> = ValueAtPath<NonNullable<NodeComponents[Component]>, Path>;

export type PropertyValue<Target extends PropertyTarget> =
  Target extends GradientStopColorTarget
    ? RGBA
    : Target extends NodeFieldTarget
      ? string
      : Target extends {
            kind: 'component-field';
            component: infer Component extends keyof NodeComponents;
            path: infer Path;
          }
        ? ComponentValueAtPath<Component, Path>
        : Target extends {
              kind: 'collection-item-field';
              component: 'effects';
              field: 'offset';
              subField: infer SubField;
            }
          ? SubField extends keyof NonNullable<BuiltinEffect['offset']>
            ? NonNullable<BuiltinEffect['offset']>[SubField]
            : never
          : Target extends {
                kind: 'collection-item-field';
                component: infer Component;
                field: infer Field;
              }
            ? Component extends keyof StableCollectionItems
              ? Field extends keyof StableCollectionItems[Component]
                ? StableCollectionItems[Component][Field]
                : never
              : never
            : Target extends TextFieldTarget
              ? TextFieldValues[Target['field']]
              : never;

export type PropertySchemaDefinition =
  | PropertyDefinition
  | StructuralDefinition
  | InternalDefinition
  | NestedDefinition<object>
  | StableCollectionDefinition<object>
  | TextDocumentDefinition
  | DynamicRecordDefinition;

export type { Paint };
