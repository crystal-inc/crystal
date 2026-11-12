import type {
  PropertyTarget,
  PropertyValue,
} from '../nodes/propertySchema/types';
import type { SettablePropertyTarget } from '../nodes/propertySchema/schema';
import { propertyTargetKey } from '../nodes/propertySchema/accessors';
import type { CollectionItem, CollectionKey } from '../scene/SceneGraphLike';
import type { ComponentVariantAddress } from '../scene/ComponentIndexReader';
import { sceneTargetKey, type SceneTarget } from '../scene/targets';
import {
  bindingTargetKey,
  type BindingTarget,
} from '../tokens/binding/targets';
import type { ValueSource } from '../nodes/types';

export type StructurePropertyTarget =
  | Extract<
      PropertyTarget,
      {
        readonly kind: 'component-field';
        readonly component: 'points';
        readonly path: readonly ['points'];
      }
    >
  | Extract<
      PropertyTarget,
      {
        readonly kind: 'component-field';
        readonly component: 'path';
        readonly path: readonly ['subPaths'];
      }
    >;

export type SetPropertyTarget = SettablePropertyTarget;

export type LayoutPropertyTarget =
  Extract<
    SetPropertyTarget,
    {
      readonly kind: 'component-field';
      readonly component: 'children' | 'layoutChild' | 'transform';
    }
  > extends infer Target
    ? Target extends {
        readonly component: 'children';
        readonly path: readonly ['flexLayout', ...unknown[]];
      }
      ? Target
      : Target extends {
            readonly component: 'layoutChild';
            readonly path: readonly [
              'sizing' | 'participation' | 'bounds',
              ...unknown[],
            ];
          }
        ? Target
        : Target extends {
              readonly component: 'transform';
              readonly path: readonly ['width' | 'height'];
            }
          ? Target
          : never
    : never;

export type SetPropertyIntent<
  Property extends SetPropertyTarget = SetPropertyTarget,
> = Property extends SetPropertyTarget
  ? {
      readonly kind: 'set-property';
      readonly target: SceneTarget;
      readonly property: Property;
      readonly value: PropertyValue<Property>;
    }
  : never;

export type SetStructureIntent<
  Property extends StructurePropertyTarget = StructurePropertyTarget,
> = Property extends StructurePropertyTarget
  ? {
      readonly kind: 'set-structure';
      readonly target: SceneTarget;
      readonly property: Property;
      readonly value: PropertyValue<Property>;
    }
  : never;

/** Construct an exact authored-geometry edit. */
export function createSetStructureIntent<
  const Property extends StructurePropertyTarget,
>(
  target: SceneTarget,
  property: Property,
  value: PropertyValue<Property>,
): SetStructureIntent<Property> {
  return {
    kind: 'set-structure',
    target,
    property,
    value,
  } as SetStructureIntent<Property>;
}

/**
 * Construct a semantic property edit without losing the compile-time
 * correlation between the addressed property and its canonical value type.
 */
export function createSetPropertyIntent<
  const Property extends SetPropertyTarget,
>(
  target: SceneTarget,
  property: Property,
  value: PropertyValue<Property>,
): SetPropertyIntent<Property> {
  return {
    kind: 'set-property',
    target,
    property,
    value,
  } as SetPropertyIntent<Property>;
}

/** `Omit` that keeps each union member's own fields (`Effect` is a union). */
type OmitReferenceId<Item> = Item extends unknown
  ? Omit<Item, 'referenceId'>
  : never;

type CollectionChanges<Key extends CollectionKey> = Partial<
  OmitReferenceId<CollectionItem<Key>>
>;

export type UpdateCollectionItemIntent<
  Key extends CollectionKey = CollectionKey,
> = Key extends CollectionKey
  ? {
      readonly kind: 'update-collection-item';
      readonly target: SceneTarget;
      readonly collection: Key;
      readonly itemId: string;
      /** Transient lookup hint used only until the item owns `itemId`. */
      readonly itemIndex?: number;
      readonly changes: CollectionChanges<Key>;
    }
  : never;

export type InsertCollectionItemIntent<
  Key extends CollectionKey = CollectionKey,
> = Key extends CollectionKey
  ? {
      readonly kind: 'insert-collection-item';
      readonly target: SceneTarget;
      readonly collection: Key;
      readonly itemId: string;
      readonly item: OmitReferenceId<CollectionItem<Key>>;
      readonly index?: number;
    }
  : never;

export type RemoveCollectionItemIntent<
  Key extends CollectionKey = CollectionKey,
> = Key extends CollectionKey
  ? {
      readonly kind: 'remove-collection-item';
      readonly target: SceneTarget;
      readonly collection: Key;
      readonly itemId: string;
      /** Transient lookup hint used only for an unstamped source item. */
      readonly itemIndex?: number;
    }
  : never;

export type ReplaceCollectionIntent<Key extends CollectionKey = CollectionKey> =
  Key extends CollectionKey
    ? {
        readonly kind: 'replace-collection';
        readonly target: SceneTarget;
        readonly collection: Key;
        readonly items: readonly CollectionItem<Key>[];
      }
    : never;

export type CollectionEditIntent =
  | UpdateCollectionItemIntent
  | InsertCollectionItemIntent
  | RemoveCollectionItemIntent
  | ReplaceCollectionIntent;

export interface ClearBindingIntent {
  readonly kind: 'clear-binding';
  readonly target: SceneTarget;
  readonly binding: BindingTarget;
}

export interface SetBindingSourceIntent {
  readonly kind: 'set-binding-source';
  readonly target: SceneTarget;
  readonly binding: BindingTarget;
  readonly source: ValueSource;
}

export type ClearLayoutBindingIntent = Omit<ClearBindingIntent, 'binding'> & {
  readonly binding:
    | Extract<BindingTarget, { readonly kind: 'layout' }>
    | (Extract<BindingTarget, { readonly kind: 'transform' }> & {
        readonly field:
          | 'width'
          | 'height'
          | 'minWidth'
          | 'maxWidth'
          | 'minHeight'
          | 'maxHeight';
      });
};

/** Exact layout source edits, including baked geometry carried by a size edit. */
export type LayoutEditIntent =
  | SetPropertyIntent<LayoutPropertyTarget>
  | SetStructureIntent
  | ClearLayoutBindingIntent;

export type BindingEditIntent = ClearBindingIntent | SetBindingSourceIntent;

/**
 * Switch one concrete or nested instance to a variant of its current component.
 * This is not a raw `instance.variantId` assignment: Engine also owns size
 * adoption and logical-path override filtering for the switch.
 */
export interface SwitchVariantIntent {
  readonly kind: 'switch-variant';
  readonly target: SceneTarget;
  readonly variantId: string;
}

export function createSwitchVariantIntent(
  target: SceneTarget,
  variantId: string,
): SwitchVariantIntent {
  return { kind: 'switch-variant', target, variantId };
}

/**
 * Atomically replace one concrete or nested instance's component source.
 * The incoming variant address stays page-qualified through planning so a
 * caller never has to collapse a cross-page choice into an ambiguous raw id.
 */
export interface SwitchComponentIntent {
  readonly kind: 'switch-component';
  readonly target: SceneTarget;
  readonly source: ComponentVariantAddress;
}

export function createSwitchComponentIntent(
  target: SceneTarget,
  source: ComponentVariantAddress,
): SwitchComponentIntent {
  return { kind: 'switch-component', target, source };
}

/** Exact semantic editor vocabulary. */
export type EditIntent =
  | SetPropertyIntent
  | SetStructureIntent
  | CollectionEditIntent
  | BindingEditIntent
  | SwitchVariantIntent
  | SwitchComponentIntent;

/** Canonical logical slot replaced by the next preview of the same gesture. */
export function editIntentKey(intent: EditIntent): string {
  const target = sceneTargetKey(intent.target);
  switch (intent.kind) {
    case 'switch-variant':
      return JSON.stringify(['variant', target]);
    case 'switch-component':
      return JSON.stringify(['component', target]);
    case 'set-property':
    case 'set-structure':
      return JSON.stringify([
        'property',
        target,
        propertyTargetKey(intent.property),
      ]);
    case 'update-collection-item':
      return JSON.stringify([
        'collection-item',
        target,
        intent.collection,
        intent.itemId,
      ]);
    case 'insert-collection-item':
      return JSON.stringify([
        'collection-insert',
        target,
        intent.collection,
        intent.itemId,
      ]);
    case 'remove-collection-item':
      return JSON.stringify([
        'collection-remove',
        target,
        intent.collection,
        intent.itemId,
      ]);
    case 'replace-collection':
      return JSON.stringify(['collection-replace', target, intent.collection]);
    case 'clear-binding':
    case 'set-binding-source':
      return JSON.stringify([
        'binding',
        target,
        bindingTargetKey(intent.binding),
      ]);
  }
}
