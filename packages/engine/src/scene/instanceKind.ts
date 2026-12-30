import { canonicalJsonStringify, sha256 } from '@repo/shared';
import { MAX_FLEX_MAGNITUDE, type FlexLayout } from '../layout';
import type { BaseNode, TransformComponent } from '../nodes/types';

export type InstanceNode = BaseNode & {
  components: BaseNode['components'] & {
    instance: NonNullable<BaseNode['components']['instance']>;
  };
};

/** The axes of an instance whose size its parent decides (Fill). */
export interface ParentOwnedAxes {
  readonly horizontal: boolean;
  readonly vertical: boolean;
}

/**
 * What of an instance its layers depend on: its component, its own changes
 * and property values, whether it is visible, and the size and the flow its
 * parent gives it. Where it stands, its name and its own paint are not in it.
 *
 * The walk that lays out the layers is handed a kind, never the instance, so
 * its answer cannot depend on anything a kind leaves out. Instances of one
 * kind therefore have the same layers.
 */
export interface InstanceKind {
  readonly pageId: string;
  /** Stands in for the instance and holds only the inputs named above. */
  readonly root: InstanceNode;
  readonly ownedByParent: ParentOwnedAxes;
  /** The parent's layout, where it decides the size of an axis. */
  readonly parentLayout: FlexLayout | null;
  /**
   * False where the stand-in is the instance itself: its layers are its own
   * and nothing about them is shared.
   */
  readonly shareable: boolean;
}

export interface InstanceKindInput {
  readonly pageId: string;
  readonly root: InstanceNode;
  /** Whether the component's variant is in the document: it sizes the root. */
  readonly hasVariant: boolean;
  readonly ownedByParent: ParentOwnedAxes;
  readonly parentLayout: FlexLayout | null;
}

const withinLayoutRange = (value: number): boolean =>
  Math.abs(value) <= MAX_FLEX_MAGNITUDE;

/** Only numbers a layout accepts, each of which prints as itself. */
function isPlainPlacement(transform: TransformComponent): boolean {
  if (!withinLayoutRange(transform.x) || !withinLayoutRange(transform.y))
    return false;
  for (const value of Object.values(transform) as unknown[])
    if (typeof value === 'number' && !Number.isFinite(value)) return false;
  return true;
}

export function instanceKindOf(input: InstanceKindInput): InstanceKind {
  const { pageId, root, ownedByParent } = input;
  const parentLayout =
    ownedByParent.horizontal || ownedByParent.vertical
      ? input.parentLayout
      : null;
  const { transform } = root.components;
  // Without a variant the instance is laid out by the snapshot it carries.
  if (!input.hasVariant || !isPlainPlacement(transform))
    return { pageId, root, ownedByParent, parentLayout, shareable: false };
  const { instance, instanceOverrides, componentProperties, layoutChild } =
    root.components;
  const { strokes, appearance } = root.components;
  return {
    pageId,
    root: {
      id: '',
      type: root.type,
      name: '',
      parentId: null,
      components: {
        transform: {
          ...transform,
          x: 0,
          y: 0,
          width: ownedByParent.horizontal ? transform.width : 0,
          height: ownedByParent.vertical ? transform.height : 0,
        },
        appearance: {
          opacity: 1,
          visible: appearance.visible,
          locked: false,
          blendMode: 'normal',
        },
        instance,
        ...(instanceOverrides && { instanceOverrides }),
        ...(componentProperties && { componentProperties }),
        ...(layoutChild && { layoutChild }),
        // A stroke counted in the layout insets the children.
        ...(strokes && { strokes }),
      },
    } as InstanceNode,
    ownedByParent,
    parentLayout,
    shareable: true,
  };
}

/** Longer texts are named by their digest: a kind's name stays short. */
const MAX_PLAIN_TEXT = 200;

/**
 * The text naming a component value, `null` where the value is not plain
 * data. Owner: the value itself, held weakly. A scene hands out a new value
 * for every change, so an entry always names the value it was made from.
 */
const names = new WeakMap<object, string | null>();

function nameOf(value: object | undefined | null): string | null {
  if (value === undefined || value === null) return '';
  const known = names.get(value);
  if (known !== undefined) return known;
  let name: string | null;
  try {
    const text = canonicalJsonStringify(value);
    name = text.length > MAX_PLAIN_TEXT ? sha256(text) : text;
  } catch {
    name = null;
  }
  names.set(value, name);
  return name;
}

/**
 * Two instances are of one kind exactly when their keys are equal. `null`
 * for an instance that shares nothing.
 */
export function instanceKindKey(kind: InstanceKind): string | null {
  if (!kind.shareable) return null;
  const { ownedByParent, parentLayout, root } = kind;
  const { transform, appearance, ...rest } = root.components;
  // No name holds a line break, so the parts cannot run into one another.
  let key = JSON.stringify([
    kind.pageId,
    root.type,
    appearance.visible,
    ownedByParent.horizontal,
    ownedByParent.vertical,
    Object.entries(transform),
  ]);
  for (const part of [
    rest.instance,
    rest.instanceOverrides,
    rest.componentProperties,
    rest.layoutChild,
    rest.strokes,
    parentLayout,
  ]) {
    const name = nameOf(part);
    if (name === null) return null;
    key += `\n${name}`;
  }
  return key;
}
