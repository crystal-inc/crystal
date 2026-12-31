import type { FigmaTreeNode } from './buildTree';
import { outlineSize } from './convertPath';
import { scaledLook, withSwappedLook } from './instanceLook';
import {
  assignedPropValue,
  type FigmaBlob,
  type FigmaComponentPropRef,
  type FigmaGUID,
  type FigmaInstanceChange,
  type FigmaNodeChange,
} from './parseFigFile';
import { guidKey, instanceComponent } from './resolveInstances';

export interface InstanceContent {
  /** The component's layers as this instance shows them; the component's own stay untouched. */
  readonly children: readonly FigmaTreeNode[];
  /** They are still laid out for the component's size, to be stretched to the instance's. */
  readonly isStretched: boolean;
  /** Changes whose layer is not found, from a source whose layers do not carry their ids. */
  readonly unplaced: readonly FigmaInstanceChange[];
}

/**
 * What an instance shows: its component's layers with the instance's property values, slots and
 * overrides, then the layout Figma derived from them (`derivedSymbolData`), at the scale the
 * instance has.
 *
 * A change names its layer by `guidPath`, one step per instance on the way, each step being the
 * layer's `overrideKey` (its id in the library it came from), or its own id where it has none.
 * What belongs deeper is handed to the nested instance, after its own changes, so it wins there.
 */
export function instanceContent(
  instance: FigmaNodeChange,
  component: FigmaTreeNode,
  /** Every component of the file, and every frame that fills a slot. */
  library: ReadonlyMap<string, FigmaTreeNode>,
  blobs: FigmaBlob[],
): InstanceContent {
  const { layers, isKeyed } = layersByKey(component);
  const changed = new Map<FigmaTreeNode, FigmaNodeChange>();
  const unplaced: FigmaInstanceChange[] = [];
  /** What goes on to the nested instances. */
  const handed = {
    symbolOverrides: new Map<FigmaTreeNode, FigmaInstanceChange[]>(),
    derivedSymbolData: new Map<FigmaTreeNode, FigmaInstanceChange[]>(),
  };
  const hand = (
    kind: keyof typeof handed,
    layer: FigmaTreeNode,
    change: FigmaInstanceChange,
  ) => {
    const list = handed[kind].get(layer);
    if (list) list.push(change);
    else handed[kind].set(layer, [change]);
  };
  const edit = (
    layer: FigmaTreeNode,
    change: (node: FigmaNodeChange) => FigmaNodeChange,
  ) => {
    const node = changed.get(layer) ?? layer.node;
    const next = change(node);
    const from = instanceComponent(node, library);
    const to = instanceComponent(next, library);
    changed.set(
      layer,
      from && to && from !== to
        ? // What this very change sets is the instance's own.
          {
            ...withSwappedLook(node, from.node, to.node),
            ...changes(node, next),
          }
        : next,
    );
  };

  /** What fills a slot, by the slot. */
  const slots = new Map<FigmaTreeNode, FigmaTreeNode>();
  const values = new Map(
    (instance.componentPropAssignments ?? []).map((assignment) => [
      guidKey(assignment.defID),
      assignedPropValue(assignment),
    ]),
  );
  if (values.size > 0)
    for (const layer of new Set(layers.values()))
      for (const ref of layer.node.componentPropRefs ?? []) {
        const value = values.get(guidKey(ref.defID));
        if (!value || ref.isDeleted) continue;
        const slot =
          ref.componentPropNodeField === 'SLOT_CONTENT_ID' &&
          library.get(guidKey(value.slotContent) ?? '');
        if (slot) slots.set(layer, slot);
        else edit(layer, (node) => withPropValue(node, ref, value));
      }

  for (const override of instance.symbolData?.symbolOverrides ?? []) {
    const { guidPath, ...change } = override;
    const [step, ...rest] = guidPath?.guids ?? [];
    const layer = layers.get(guidKey(step) ?? '');
    // The instance already carries what was changed on the component itself.
    if (layer === component) continue;
    if (!layer || (rest.length > 0 && layer.type !== 'INSTANCE')) {
      // Where layers carry their ids, one not found was left by a component swapped out since.
      if (!isKeyed) unplaced.push(override);
    } else if (rest.length === 0)
      edit(layer, (node) => withChange(node, change));
    else
      hand('symbolOverrides', layer, { ...change, guidPath: { guids: rest } });
  }

  const derived = instance.derivedSymbolData ?? [];
  const isSized = derived.some(({ size, transform }) => size || transform);
  const resized = isResized(instance, component.node);
  // Where Figma gives no sizes, auto layout works them out again; anything else is stretched.
  const isStretched = resized && !isSized && !hasAutoLayout(component.node);
  // Outlines at the instance's size beside layers still at the component's would be stretched twice.
  if (!isStretched)
    for (const entry of derived) {
      const [step, ...rest] = entry.guidPath?.guids ?? [];
      const layer = layers.get(guidKey(step) ?? '');
      if (!layer || layer === component) continue;
      if (rest.length === 0)
        edit(layer, (node) => ({
          ...node,
          ...(resized && !entry.size && sizeByOutline(node, entry, blobs)),
          ...layoutOf(entry),
        }));
      else if (layer.type === 'INSTANCE')
        hand('derivedSymbolData', layer, {
          ...entry,
          guidPath: { guids: rest },
        });
    }

  for (const [layer, more] of handed.symbolOverrides)
    edit(layer, (node) => ({
      ...node,
      symbolData: {
        ...node.symbolData,
        symbolOverrides: [...(node.symbolData?.symbolOverrides ?? []), ...more],
      },
    }));
  for (const [layer, more] of handed.derivedSymbolData)
    edit(layer, (node) => ({
      ...node,
      derivedSymbolData: [...(node.derivedSymbolData ?? []), ...more],
    }));

  // Stretching takes the rest of the look along.
  const scale = isStretched
    ? 1
    : (instance.symbolData?.uniformScaleFactor ?? 1);
  // What fills a slot is no part of the component: only the scale reaches it, never another slot,
  // or contents showing one another would multiply before a single layer is counted.
  const filling = new Map<FigmaTreeNode, FigmaTreeNode[]>();
  const filled = (slot: FigmaTreeNode): FigmaTreeNode[] => {
    const known = filling.get(slot);
    if (known) return known;
    const children = slot.children.map((layer) => scaledTree(layer, scale));
    filling.set(slot, children);
    return children;
  };
  const shown = (layer: FigmaTreeNode): FigmaTreeNode => {
    const slot = slots.get(layer);
    const children = slot ? filled(slot) : layer.children.map(shown);
    const node = scaled(changed.get(layer) ?? layer.node, scale);
    return node !== layer.node ||
      slot ||
      children.some((child, i) => child !== layer.children[i])
      ? { ...layer, node, children }
      : layer;
  };
  return { children: component.children.map(shown), isStretched, unplaced };
}

/** A layer at an instance's scale, which an instance inside it takes over. */
function scaled(node: FigmaNodeChange, scale: number): FigmaNodeChange {
  if (scale === 1) return node;
  const next = scaledLook(node, scale);
  if (!node.symbolData) return next;
  const { uniformScaleFactor = 1 } = node.symbolData;
  return {
    ...next,
    symbolData: {
      ...node.symbolData,
      uniformScaleFactor: uniformScaleFactor * scale,
    },
  };
}

const scaledTree = (layer: FigmaTreeNode, scale: number): FigmaTreeNode =>
  scale === 1
    ? layer
    : {
        ...layer,
        node: scaled(layer.node, scale),
        children: layer.children.map((child) => scaledTree(child, scale)),
      };

const hasAutoLayout = ({ stackMode }: FigmaNodeChange) =>
  stackMode !== undefined && stackMode !== 'NONE';

/** The size of a layer whose new outline is all Figma gives. */
function sizeByOutline(
  { size, fillGeometry }: FigmaNodeChange,
  entry: FigmaInstanceChange,
  blobs: FigmaBlob[],
): Pick<FigmaNodeChange, 'size'> | undefined {
  const [before, after] = [fillGeometry, entry.fillGeometry].map((geometry) =>
    outlineSize(geometry, blobs),
  );
  if (!size || !before?.x || !before.y || !after?.x || !after.y)
    return undefined;
  return {
    size: {
      x: (size.x * after.x) / before.x,
      y: (size.y * after.y) / before.y,
    },
  };
}

interface Layers {
  /** The component and every layer in it, by the ids an instance's changes know them by. */
  readonly layers: ReadonlyMap<string, FigmaTreeNode>;
  /** Whether they carry the ids of the library they came from. */
  readonly isKeyed: boolean;
}
const LAYERS = new WeakMap<FigmaTreeNode, Layers>();

function layersByKey(component: FigmaTreeNode): Layers {
  const known = LAYERS.get(component);
  if (known) return known;
  const layers = new Map<string, FigmaTreeNode>();
  const all: FigmaTreeNode[] = [];
  const walk = (layer: FigmaTreeNode) => {
    all.push(layer);
    layer.children.forEach(walk);
  };
  walk(component);
  const add = (guid: FigmaGUID | undefined, layer: FigmaTreeNode) => {
    const key = guidKey(guid);
    if (key && !layers.has(key)) layers.set(key, layer);
  };
  for (const layer of all) add(layer.node.overrideKey, layer);
  const found = { layers, isKeyed: layers.size > 0 };
  for (const layer of all) add(layer.node.guid, layer);
  LAYERS.set(component, found);
  return found;
}

/** The fields `next` has another value for. */
const changes = (
  node: FigmaNodeChange,
  next: FigmaNodeChange,
): Partial<FigmaNodeChange> =>
  Object.fromEntries(
    Object.entries(next).filter(([field, value]) => value !== node[field]),
  );

function withPropValue(
  node: FigmaNodeChange,
  { componentPropNodeField }: FigmaComponentPropRef,
  value: ReturnType<typeof assignedPropValue>,
): FigmaNodeChange {
  switch (componentPropNodeField) {
    case 'VISIBLE':
      return value.boolValue === undefined
        ? node
        : { ...node, visible: value.boolValue };
    case 'TEXT_DATA':
      return value.textValue?.characters === undefined
        ? node
        : { ...node, textData: value.textValue };
    case 'OVERRIDDEN_SYMBOL_ID':
      return value.guidValue
        ? { ...node, overriddenSymbolID: value.guidValue }
        : node;
    default:
      return node;
  }
}

function withChange(
  node: FigmaNodeChange,
  change: FigmaNodeChange,
): FigmaNodeChange {
  const { symbolData, componentPropAssignments, ...fields } = change;
  const next: FigmaNodeChange = { ...node, ...fields };
  if (componentPropAssignments)
    next.componentPropAssignments = [
      ...(node.componentPropAssignments ?? []),
      ...componentPropAssignments,
    ];
  if (symbolData) {
    if (symbolData.symbolID && !fields.overriddenSymbolID)
      next.overriddenSymbolID = undefined;
    next.symbolData = {
      ...node.symbolData,
      ...symbolData,
      symbolOverrides: [
        ...(node.symbolData?.symbolOverrides ?? []),
        ...(symbolData.symbolOverrides ?? []),
      ],
    };
  }
  return next;
}

function layoutOf({
  size,
  transform,
  fillGeometry,
  strokeGeometry,
}: FigmaInstanceChange): Partial<FigmaNodeChange> {
  return {
    ...(size && { size }),
    ...(transform && { transform }),
    ...(fillGeometry && { fillGeometry }),
    ...(strokeGeometry && { strokeGeometry }),
  };
}

function isResized(
  { size: shown }: FigmaNodeChange,
  { size: own }: FigmaNodeChange,
): boolean {
  return (
    shown !== undefined &&
    own !== undefined &&
    (Math.abs(shown.x - own.x) > 1e-3 || Math.abs(shown.y - own.y) > 1e-3)
  );
}
