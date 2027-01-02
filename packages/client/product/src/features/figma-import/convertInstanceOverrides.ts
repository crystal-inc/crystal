/**
 * What each kept instance changes in its component, as engine overrides.
 *
 * Runs once every layer of the import exists: an override names a layer by the
 * logical ids on the way to it. Each change is converted twice, as the instance
 * would look without it and with it, and written only where the two differ.
 */
import { jsonEqual } from '@repo/engine/compact';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  type FlexItemLayout,
  type FlexLayout,
} from '@repo/engine/layout';
import {
  hasComponent,
  type BaseNode,
  type ComponentPropertyRefsComponent,
  type PropertyTarget,
} from '@repo/engine/nodes';
import {
  normalizeInstancePropertyOverrides,
  type ComponentLayerId,
  type ComponentLayerPath,
  type InstancePropertyOverride,
} from '@repo/engine/scene';
import type { FigmaTreeNode } from './buildTree';
import {
  componentPropDefId,
  extractPropValue,
  takesValue,
} from './convertComponentProperties';
import type { ImageSources } from './convertImage';
import type { VectorGeometrySource } from './convertPath';
import { convertTransform } from './convertTransform';
import {
  boundProperty,
  changesAt,
  factorOf,
  isInstance,
  rootChange,
  slotContent,
  type ComponentScope,
  type FigmaComponents,
} from './figmaComponents';
import { FigImportError } from './FigImportError';
import type { PushWarning } from './importWarnings';
import {
  isFiniteValue,
  layerKey,
  RESOLVED_FIELDS,
  type InstanceChanges,
} from './instanceChanges';
import type { KeptInstances } from './keptInstances';
import { LayerBudget, MAX_VISITS } from './layerBudget';
import {
  STYLE_GROUPS,
  TEXT_CONTENT_GROUP,
  TEXT_STYLE_GROUP,
  componentField,
  type ChangedLayer,
  type ChangeGroup,
} from './layerChangeGroups';
import {
  COMPONENT_LOOK_FIELDS,
  CONTAINER_LAYOUT_FIELDS,
  ITEM_LAYOUT_FIELDS,
  PAINT_FIELDS,
  STROKE_FIELDS,
} from './layerFields';
import { SCALED_LAYER_FIELDS } from './scaleLayer';
import { normalizeFigmaAutoLayout } from './normalizeAutoLayout';
import type { FigmaNodeChange as NodeChange } from './parseFigFile';
import { guidKey } from './resolveInstances';

/** What the conversion of the layers left for the instances among them. */
export interface ConvertedLayers {
  readonly nodes: readonly BaseNode[];
  readonly nodeOf: ReadonlyMap<FigmaTreeNode, BaseNode>;
  /** The layers of each written-out instance, by the layer they copy. */
  readonly copiesIn: ReadonlyMap<string, ReadonlyMap<FigmaTreeNode, BaseNode>>;
  /** What the paths among the nodes were made of. */
  readonly geometrySources: ReadonlyMap<string, VectorGeometrySource>;
  readonly kept: readonly (readonly [FigmaTreeNode, BaseNode])[];
}

const BOX_TOLERANCE = 0.01;
const ROOT: ComponentLayerPath = [];
const LAYER_GROUPS = [...STYLE_GROUPS, TEXT_STYLE_GROUP, TEXT_CONTENT_GROUP];
/** What the root of an instance takes from its component whatever the instance
 *  itself stores; its paints and effects it can hold as its own. */
const ROOT_GROUPS = STYLE_GROUPS.filter(({ fields }) =>
  ['cornerRadius', 'cornerSmoothing', 'frameMaskDisabled'].some((field) =>
    fields.has(field),
  ),
);
const PAINTS: ReadonlySet<string> = new Set(PAINT_FIELDS);
const STROKES: ReadonlySet<string> = new Set(STROKE_FIELDS);
const CONTAINER_LAYOUT: ReadonlySet<string> = new Set(CONTAINER_LAYOUT_FIELDS);
const ITEM_LAYOUT: ReadonlySet<string> = new Set(ITEM_LAYOUT_FIELDS);
const ITEM_LAYOUT_OR_VISIBLE: ReadonlySet<string> = new Set([
  ...ITEM_LAYOUT_FIELDS,
  'visible',
]);
const LOOK: ReadonlySet<string> = new Set(COMPONENT_LOOK_FIELDS);
const RESOLVED: ReadonlySet<string> = new Set(RESOLVED_FIELDS);
const NOTHING: ReadonlySet<string> = new Set();

/** What the instance being written does to the fields of one layer. */
interface FieldChange {
  /** The layer as the component, and the instances inside it, leave it. */
  readonly before: NodeChange;
  /** The same as the written instance shows it. */
  readonly after: NodeChange;
  /** The fields with another value. */
  readonly changed: ReadonlySet<string>;
}

interface LayerChange extends FieldChange {
  readonly layer: FigmaTreeNode;
  readonly node: BaseNode;
  readonly path: ComponentLayerPath;
  /** What an instance among the layers shows. */
  readonly inside?: Occurrence;
}

/** A component where an instance being written shows it. */
interface Occurrence {
  readonly scope: ComponentScope;
  /** The same without what the instance being written changes. */
  readonly inner: ComponentScope;
  readonly root: FieldChange;
  /** The node the component's layers are placed in. */
  readonly rootNode: BaseNode;
  readonly rootPath: ComponentLayerPath;
  /** Where the ids on the way to a layer continue from. */
  readonly prefix: ComponentLayerPath;
  /** Set when the occurrence is written out inside the component around it. */
  readonly copies: ReadonlyMap<FigmaTreeNode, BaseNode> | undefined;
  /** The layouts read so far, with the written instance's changes. */
  readonly layouts: Map<FigmaTreeNode, ContainerLayout>;
}

interface ContainerLayout {
  readonly flexLayout: FlexLayout | null;
  itemOf(node: BaseNode): FlexItemLayout;
}

export function convertInstanceOverrides(
  layers: ConvertedLayers,
  components: FigmaComponents,
  instances: KeptInstances,
  images: ImageSources,
  push: PushWarning,
): void {
  const nodesById = new Map(layers.nodes.map((node) => [node.id, node]));
  // Many instances repeat one change; the designer needs to hear of it once.
  const said = new Set<string>();
  const pushOnce: PushWarning = (feature, reason, nodeId) => {
    const key = `${feature}\0${reason}`;
    if (said.has(key)) return;
    said.add(key);
    push(feature, reason, nodeId);
  };
  const writer = new InstanceOverrideWriter(
    layers,
    nodesById,
    components,
    instances,
    images,
    pushOnce,
  );
  for (const [instance, node] of layers.kept) writer.write(instance, node);
}

class InstanceOverrideWriter {
  readonly #layers: ConvertedLayers;
  readonly #nodesById: ReadonlyMap<string, BaseNode>;
  readonly #components: FigmaComponents;
  readonly #instances: KeptInstances;
  readonly #images: ImageSources;
  readonly #push: PushWarning;
  readonly #paths = new Map<string, ComponentLayerPath | null>();
  readonly #budget = new LayerBudget(MAX_VISITS);
  #overrides: InstancePropertyOverride[] = [];
  #pushHere: PushWarning;

  constructor(
    layers: ConvertedLayers,
    nodesById: ReadonlyMap<string, BaseNode>,
    components: FigmaComponents,
    instances: KeptInstances,
    images: ImageSources,
    push: PushWarning,
  ) {
    this.#layers = layers;
    this.#nodesById = nodesById;
    this.#components = components;
    this.#instances = instances;
    this.#images = images;
    this.#push = push;
    this.#pushHere = push;
  }

  write(instance: FigmaTreeNode, node: BaseNode): void {
    const scope = this.#components.scopeOf(instance);
    const variant = scope && this.#layers.nodeOf.get(scope.component);
    if (!scope || !variant) return;
    this.#overrides = [];
    this.#pushHere = (feature, reason) => this.#push(feature, reason, node.id);
    const root = changeOf(scope.component.node, instance.node, LOOK);
    const occurrence: Occurrence = {
      scope,
      inner: { ...scope, levels: [] },
      root,
      rootNode: variant,
      rootPath: ROOT,
      prefix: ROOT,
      copies: undefined,
      layouts: new Map(),
    };

    this.#inheritLook(node, variant, root);
    const setName = this.#nodesById.get(variant.parentId ?? '')?.name;
    if (node.name !== setName) this.#set(ROOT, NAME, node.name);
    this.#writeGroups(
      ROOT_GROUPS,
      { node: variant, figmaType: instance.type },
      ROOT,
      root,
    );
    this.#writeInside(occurrence);
    if (root.changed.has('size'))
      this.#writeBox(
        { ...root, layer: instance, node, path: ROOT },
        this.#layoutOf(occurrence, scope.component),
        node.components.layoutChild,
      );
    node.components.instanceOverrides = {
      properties: normalizeInstancePropertyOverrides(this.#overrides),
    };
  }

  /** The instance holds only the paints and effects that are its own; the rest
   *  of its root is the component's. */
  #inheritLook(
    { components }: BaseNode,
    variant: BaseNode,
    { before, after, changed }: FieldChange,
  ): void {
    if (!hasAny(changed, PAINTS)) delete components.fills;
    if (!hasAny(changed, STROKES)) delete components.strokes;
    if (!changed.has('effects')) delete components.effects;
    components.appearance = {
      ...components.appearance,
      opacity: opacityOver(after.opacity, before.opacity),
    };
    for (const key of ['children', 'cornerRadius', 'cornerSmoothing'] as const)
      components[key] = variant.components[key] as never;
  }

  /** Everything the instance changes on the layers of one occurrence. */
  #writeInside(occurrence: Occurrence): void {
    const changes: LayerChange[] = [];
    const relaid = new Set<FigmaTreeNode>();
    const { component } = occurrence.scope;
    const { parentOf } = this.#components.layersOf(component);
    if (hasAny(occurrence.root.changed, CONTAINER_LAYOUT))
      relaid.add(component);

    for (const [layer, change] of this.#touchedLayers(occurrence)) {
      this.#budget.spend();
      const node = nodeIn(occurrence, this.#layers, layer);
      const path = node && this.#pathOf(occurrence.prefix, node);
      if (!path) continue;
      const written = isInstance(layer)
        ? this.#writeNested(occurrence, layer, node, path, change)
        : this.#writeLayer(occurrence, layer, node, path, change);
      const { changed, after } = written;
      const shown = this.#writeVisibility(occurrence, written);
      if (changed.has('name')) this.#set(path, NAME, after.name);
      if (layer.children.length > 0 && hasAny(changed, CONTAINER_LAYOUT))
        relaid.add(layer);
      if (shown || hasAny(changed, ITEM_LAYOUT))
        relaid.add(parentOf.get(layer)!);
      if (changed.has('size') || changed.has('transform'))
        changes.push(written);
    }

    for (const container of relaid)
      this.#writeLayout(
        occurrence,
        container,
        this.#layout(occurrence, container, false),
        this.#layoutOf(occurrence, container),
      );
    for (const change of changes) {
      const { layer, inside } = change;
      const parent = this.#layoutOf(occurrence, parentOf.get(layer)!);
      const item = parent.itemOf(change.node);
      const placed =
        parent.flexLayout !== null &&
        item.participation === 'flow' &&
        this.#isShown(occurrence, change);
      const own = inside
        ? this.#layoutOf(inside, inside.scope.component)
        : layer.children.length > 0
          ? this.#layoutOf(occurrence, layer)
          : null;
      this.#writeBox(change, own, placed ? item : undefined);
    }
  }

  /** The layers the written instance has a say in, with its changes there. */
  #touchedLayers(
    occurrence: Occurrence,
  ): Map<FigmaTreeNode, InstanceChanges | undefined> {
    const { scope } = occurrence;
    const { changes, assignments, factor } = scope.levels.at(-1)!;
    const { byKey, bound, parentOf } = this.#components.layersOf(
      scope.component,
    );
    const touched = new Map<FigmaTreeNode, InstanceChanges | undefined>();
    const rootKeys = [
      layerKey(scope.component),
      guidKey(scope.component.node.guid),
    ];
    for (const [key, change] of changes?.layers ?? []) {
      const layer = byKey.get(key);
      if (layer) {
        const { layers, fields, resolved } = change;
        if (layers || fields || resolved?.size || resolved?.transform)
          touched.set(layer, change);
      } else if (!rootKeys.includes(key) && !isResolvedOnly(change.fields))
        this.#pushHere(
          'Component instance',
          'A change to a layer its component no longer has was dropped',
        );
    }
    if (factor !== 1)
      for (const layer of parentOf.keys())
        if (!touched.has(layer)) touched.set(layer, undefined);
    if (!assignments?.length) return touched;
    const assigned = new Set(assignments.map(({ defID }) => guidKey(defID)));
    for (const layer of bound) {
      if (touched.has(layer)) continue;
      const decides = layer.node.componentPropRefs!.some(
        ({ defID, componentPropNodeField, isDeleted }) => {
          const property = guidKey(defID);
          if (isDeleted || !assigned.has(property)) return false;
          // The engine resolves what a property shows; written here are the
          // swaps it cannot hold, the texts of layers that follow nothing, and
          // what a layer that appears or disappears does to the layout around it.
          switch (componentPropNodeField) {
            case 'VISIBLE':
              return true;
            case 'TEXT_DATA':
              return !follows(
                nodeIn(occurrence, this.#layers, layer),
                'characters',
              );
            case 'OVERRIDDEN_SYMBOL_ID':
              return !this.#instances.holdsSwap(property ?? '');
            default:
              return false;
          }
        },
      );
      if (decides) touched.set(layer, undefined);
    }
    return touched;
  }

  #writeLayer(
    occurrence: Occurrence,
    layer: FigmaTreeNode,
    node: BaseNode,
    path: ComponentLayerPath,
    change: InstanceChanges | undefined,
  ): LayerChange {
    const components = this.#components;
    const { scope, inner } = occurrence;
    const among = changedFields(scope, change);
    // The engine resolves a text property on the layers that follow it.
    const isResolved = follows(node, 'characters');
    const before = isResolved
      ? components.fieldsShown(inner, layer)
      : components.layerShown(inner, layer);
    const after = isResolved
      ? components.fieldsShown(scope, layer, before)
      : components.layerShown(scope, layer);
    const fields = changeOf(
      before,
      after,
      isResolved ? among : [...among, 'textData'],
    );
    this.#writeGroups(LAYER_GROUPS, this.#changed(layer, node), path, fields);
    return { ...fields, layer, node, path };
  }

  #writeNested(
    occurrence: Occurrence,
    layer: FigmaTreeNode,
    node: BaseNode,
    path: ComponentLayerPath,
    change: InstanceChanges | undefined,
  ): LayerChange {
    const components = this.#components;
    const scope = components.scopeInside(occurrence.scope, layer);
    const component = scope?.component;
    const before = components.instanceShown(occurrence.inner, layer, component);
    const own = rootChange(change, component);
    const root = changeOf(
      before,
      components.instanceShown(occurrence.scope, layer, component, before),
      changedFields(occurrence.scope, own),
    );
    const written = { ...root, layer, node, path };
    const copies = this.#layers.copiesIn.get(node.id);
    const variant = component && this.#layers.nodeOf.get(component);
    if (!scope || !component || (!copies && !variant)) return written;

    const replaced = components.componentShown(occurrence.inner, layer);
    if (component !== replaced) {
      const property = boundProperty(layer.node, 'OVERRIDDEN_SYMBOL_ID');
      if (copies) {
        this.#pushHere(
          'Component instance',
          'A component swap inside a filled slot was dropped',
        );
        return written;
      }
      if (!property || !this.#instances.holdsSwap(property)) {
        const from = replaced && this.#layers.nodeOf.get(replaced);
        if (variant!.parentId !== from?.parentId)
          this.#set(
            path,
            componentField('instance', 'componentSetId'),
            variant!.parentId,
          );
        this.#set(path, componentField('instance', 'variantId'), variant!.id);
      }
    }
    // The engine shows a nested instance's opacity over its component's.
    const look = (fields: NodeChange): NodeChange =>
      copies || !root.changed.has('opacity')
        ? fields
        : {
            ...fields,
            opacity: opacityOver(fields.opacity, component.node.opacity),
          };
    this.#writeGroups(STYLE_GROUPS, this.#changed(layer, node), path, {
      before: look(before),
      after: look(root.after),
      changed: root.changed,
    });
    if (!copies && own?.fields)
      this.#writePropertyValues(
        occurrence,
        layer,
        this.#nodesById.get(variant?.parentId ?? ''),
        path,
        own.fields,
      );

    const inside: Occurrence = {
      scope,
      inner: { component, levels: scope.levels.slice(0, -1) },
      root,
      rootNode: copies ? node : variant!,
      rootPath: path,
      prefix: copies ? occurrence.prefix : path,
      copies,
      layouts: new Map(),
    };
    this.#writeInside(inside);
    return { ...written, inside };
  }

  #writePropertyValues(
    occurrence: Occurrence,
    layer: FigmaTreeNode,
    /** The component that is shown there. */
    set: BaseNode | undefined,
    path: ComponentLayerPath,
    own: Partial<NodeChange>,
  ): void {
    const inner = this.#components.scopeInside(occurrence.inner, layer);
    for (const assigned of own.componentPropAssignments ?? []) {
      const property = guidKey(assigned.defID);
      const id = componentPropDefId(assigned.defID);
      if (!property || !id || slotContent(assigned)) continue;
      if (!takesValue(set, id, assigned)) continue;
      const value = this.#propertyValue(assigned, property);
      if (value === null) continue;
      const already = inner?.levels
        .flatMap(({ assignments }) => assignments ?? [])
        .findLast(({ defID }) => guidKey(defID) === property);
      if (already && this.#propertyValue(already, property) === value) continue;
      this.#set(
        path,
        componentField('componentProperties', 'values', id),
        value,
      );
    }
  }

  #propertyValue(
    assigned: Parameters<typeof extractPropValue>[0] & object,
    property: string,
  ): string | boolean | null {
    return extractPropValue(assigned, (guid) => {
      if (!this.#instances.holdsSwap(property)) return null;
      const component = this.#components.get(guid);
      const variant = component && this.#layers.nodeOf.get(component);
      return variant?.parentId ?? null;
    });
  }

  #writeGroups(
    groups: readonly ChangeGroup[],
    layer: ChangedLayer,
    path: ComponentLayerPath,
    { before, after, changed }: FieldChange,
  ): void {
    if (changed.size === 0) return;
    for (const group of groups) {
      if (!hasAny(changed, group.fields)) continue;
      const context = { images: this.#images, push: this.#pushHere };
      const then = group.read(before, layer, { ...context, push: () => {} });
      const now = group.read(after, layer, context);
      now.forEach(([property, value], index) => {
        if (!jsonEqual(value, then[index]?.[1]))
          this.#set(path, property, value);
      });
    }
  }

  /** A bound layer shows what its property says, which the engine works out where
   *  the layer follows it there. Returns whether the layer is now shown or hidden
   *  instead. */
  #writeVisibility(
    { scope, inner }: Occurrence,
    { layer, node, path, before, after, changed }: LayerChange,
  ): boolean {
    const components = this.#components;
    const shownIn = (occurrence: ComponentScope, { visible }: NodeChange) =>
      components.propertyShown(occurrence, layer, 'VISIBLE') ??
      visible !== false;
    if (!boundProperty(layer.node, 'VISIBLE') && !changed.has('visible'))
      return false;
    const shown = shownIn(scope, after);
    if (shown === shownIn(inner, before)) return false;
    if (!follows(node, 'visible')) this.#set(path, VISIBLE, shown);
    return true;
  }

  #isShown({ scope }: Occurrence, { layer, after }: LayerChange): boolean {
    return (
      (this.#components.propertyShown(scope, layer, 'VISIBLE') ??
        after.visible) !== false
    );
  }

  /** The auto layout of a container with everything the occurrence changes. */
  #layoutOf(occurrence: Occurrence, container: FigmaTreeNode): ContainerLayout {
    let layout = occurrence.layouts.get(container);
    if (!layout) {
      layout = this.#layout(occurrence, container, true);
      occurrence.layouts.set(container, layout);
    }
    return layout;
  }

  /** The auto layout of a container, and of the layers in it: with all the
   *  changes, or without the written instance's. */
  #layout(
    occurrence: Occurrence,
    container: FigmaTreeNode,
    withOwn: boolean,
  ): ContainerLayout {
    const components = this.#components;
    const scope = withOwn ? occurrence.scope : occurrence.inner;
    const isRoot = container === scope.component;
    const containerNode = isRoot
      ? occurrence.rootNode
      : nodeIn(occurrence, this.#layers, container);
    const authored: ContainerLayout = {
      flexLayout: containerNode?.components.children?.flexLayout ?? null,
      itemOf: ({ components: { layoutChild } }) =>
        layoutChild ?? DEFAULT_FLEX_ITEM_LAYOUT,
    };
    const rootFieldsShown = withOwn
      ? occurrence.root.after
      : occurrence.root.before;
    const isRelaid =
      factorOf(scope) !== 1 ||
      (isRoot
        ? differs(container.node, rootFieldsShown, CONTAINER_LAYOUT_FIELDS)
        : changesAny(scope, container, CONTAINER_LAYOUT));
    const visible = (layer: FigmaTreeNode) =>
      components.propertyShown(scope, layer, 'VISIBLE') as boolean | undefined;
    if (
      !isRelaid &&
      !container.children.some(
        (layer) =>
          changesAny(scope, layer, ITEM_LAYOUT_OR_VISIBLE) ||
          (visible(layer) ?? layer.node.visible !== false) !==
            (layer.node.visible !== false),
      )
    )
      return authored;

    const source = isRoot
      ? rootFieldsShown
      : components.fieldsShown(scope, container);
    const children = container.children.flatMap((layer) => {
      const node = nodeIn(occurrence, this.#layers, layer);
      return node ? [{ layer, node }] : [];
    });
    const shown = children.map(({ layer }): NodeChange => {
      const fields = components.fieldsShown(scope, layer);
      return { ...fields, visible: visible(layer) ?? fields.visible };
    });

    try {
      const layout = normalizeFigmaAutoLayout({
        kind: 'figma-source',
        nodeChange: source,
        children: children.map(({ node }, index) => ({
          ...node,
          components: {
            ...node.components,
            layoutChild: undefined,
            appearance: {
              ...node.components.appearance,
              visible: shown[index]!.visible !== false,
            },
            transform: {
              ...node.components.transform,
              ...convertTransform(shown[index]!.transform, shown[index]!.size),
            },
          },
        })),
        sourceByNodeId: new Map(
          children.map(({ node }, index) => [node.id, shown[index]!]),
        ),
      });
      return {
        flexLayout: layout?.flexLayout ?? null,
        itemOf: ({ id }) =>
          layout?.childLayoutPatches.get(id) ?? DEFAULT_FLEX_ITEM_LAYOUT,
      };
    } catch (error) {
      if (!(error instanceof FigImportError)) throw error;
      this.#pushHere(
        'Auto Layout',
        'A layout change in a component instance was incomplete and was dropped',
      );
      return authored;
    }
  }

  #writeLayout(
    occurrence: Occurrence,
    container: FigmaTreeNode,
    before: ContainerLayout,
    after: ContainerLayout,
  ): void {
    const isRoot = container === occurrence.scope.component;
    const node = isRoot
      ? occurrence.rootNode
      : nodeIn(occurrence, this.#layers, container);
    const path = isRoot
      ? occurrence.rootPath
      : node && this.#pathOf(occurrence.prefix, node);
    if (path)
      this.#writeLeaves(
        path,
        'children',
        ['flexLayout'],
        before.flexLayout,
        after.flexLayout,
      );
    for (const layer of container.children) {
      const child = nodeIn(occurrence, this.#layers, layer);
      const childPath = child && this.#pathOf(occurrence.prefix, child);
      if (!childPath) continue;
      this.#writeLeaves(
        childPath,
        'layoutChild',
        [],
        before.itemOf(child),
        after.itemOf(child),
      );
    }
  }

  #writeLeaves(
    path: ComponentLayerPath,
    component: string,
    at: readonly string[],
    before: unknown,
    after: unknown,
  ): void {
    if (jsonEqual(before, after)) return;
    if (!isRecord(before) || !isRecord(after)) {
      this.#set(path, componentField(component, ...at), after);
      return;
    }
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
      this.#writeLeaves(path, component, [...at, key], before[key], after[key]);
  }

  /** Position and size where nothing else decides them: auto layout places the
   *  layers in its flow, and sizes what fills it, hugs its content or fits its
   *  text. */
  #writeBox(
    { node, path, before, after }: LayerChange,
    own: ContainerLayout | null,
    item: FlexItemLayout | undefined,
  ): void {
    const then = convertTransform(before.transform, before.size);
    const now = convertTransform(after.transform, after.size);
    const write = (field: keyof typeof now) => {
      const [a, b] = [Number(then[field] ?? 0), Number(now[field] ?? 0)];
      if (Math.abs(a - b) <= BOX_TOLERANCE) return;
      this.#set(
        path,
        componentField('transform', field),
        field === 'flipHorizontal' ? now[field] === true : b,
      );
    };
    if (path !== ROOT) {
      if (!item) {
        write('x');
        write('y');
      }
      write('rotation');
      write('skew');
      write('flipHorizontal');
    }
    if (node.type === 'group') return;
    const text = node.type === 'text' ? after.textAutoResize : undefined;
    const hug = own?.flexLayout?.sizing;
    if (
      item?.sizing.horizontal !== 'fill' &&
      hug?.horizontal !== 'hug' &&
      text !== 'WIDTH_AND_HEIGHT'
    )
      write('width');
    if (
      item?.sizing.vertical !== 'fill' &&
      hug?.vertical !== 'hug' &&
      text !== 'WIDTH_AND_HEIGHT' &&
      text !== 'HEIGHT'
    )
      write('height');
  }

  #changed(layer: FigmaTreeNode, node: BaseNode): ChangedLayer {
    return {
      node,
      figmaType: layer.type,
      geometrySource: this.#layers.geometrySources.get(node.id),
    };
  }

  #set(
    path: ComponentLayerPath,
    property: PropertyTarget,
    value: unknown,
  ): void {
    if (!isFiniteValue(value)) return;
    this.#overrides.push({
      layerPath: path,
      property,
      value:
        value === undefined ? { kind: 'absent' } : { kind: 'value', value },
    } as InstancePropertyOverride);
  }

  /** The ids from a component's root, exclusive, down to one of its layers. Null
   *  for a layer that was imported outside its component. */
  #pathOf(
    prefix: ComponentLayerPath,
    node: BaseNode,
  ): ComponentLayerPath | null {
    let own = this.#paths.get(node.id);
    if (own === undefined) {
      const ids: ComponentLayerId[] = [];
      let current: BaseNode | undefined = node;
      while (current && !hasComponent(current, 'componentVariant')) {
        const id = current.components.componentLayer?.id;
        if (id) ids.push(id);
        current = this.#nodesById.get(current.parentId ?? '');
      }
      own = current && ids.length > 0 ? ids.reverse() : null;
      this.#paths.set(node.id, own);
    }
    if (!own) return null;
    return prefix.length > 0 ? [...prefix, ...own] : own;
  }
}

const NAME: PropertyTarget = { kind: 'node-field', field: 'name' };
const VISIBLE = componentField('appearance', 'visible');

function nodeIn(
  { copies }: Occurrence,
  { nodeOf }: ConvertedLayers,
  layer: FigmaTreeNode,
): BaseNode | undefined {
  return copies ? copies.get(layer) : nodeOf.get(layer);
}

/** Whether the engine itself shows on `node` what a property says. Copies of a
 *  component's layers follow none, nor does a layer that shows something else
 *  than its undefined property (`applyComponentPropertyRefs`). */
function follows(
  node: BaseNode | undefined,
  field: keyof ComponentPropertyRefsComponent,
): boolean {
  return node?.components.componentPropertyRefs?.[field] !== undefined;
}

function changeOf(
  before: NodeChange,
  after: NodeChange,
  among: Iterable<string>,
): FieldChange {
  const changed = new Set<string>();
  for (const field of among)
    if (after[field] !== undefined && !jsonEqual(before[field], after[field]))
      changed.add(field);
  return { before, after, changed: changed.size > 0 ? changed : NOTHING };
}

/** The fields that the outermost level of `scope` can have given a layer
 *  another value: what it changes there, `own`, and what it scales. */
function changedFields(
  { levels }: ComponentScope,
  own: InstanceChanges | undefined,
): Iterable<string> {
  const fields = Object.keys({ ...own?.fields, ...own?.resolved });
  return levels.at(-1)!.factor === 1
    ? fields
    : new Set([...fields, ...SCALED_LAYER_FIELDS]);
}

function hasAny(fields: Iterable<string>, among: ReadonlySet<string>): boolean {
  for (const field of fields) if (among.has(field)) return true;
  return false;
}

/** Whether any level of `scope` sets one of `fields` on `layer`. */
function changesAny(
  { levels }: ComponentScope,
  layer: FigmaTreeNode,
  fields: ReadonlySet<string>,
): boolean {
  return levels.some(({ changes }) => {
    const own = changesAt(changes, layer)?.fields;
    return own !== undefined && hasAny(Object.keys(own), fields);
  });
}

function differs(
  before: NodeChange,
  after: NodeChange,
  fields: readonly (keyof NodeChange)[],
): boolean {
  return (
    before !== after &&
    fields.some((field) => !jsonEqual(before[field], after[field]))
  );
}

/** The share of `opacity` an instance adds to what its component already has. */
function opacityOver(
  opacity: number | undefined,
  component: number | undefined,
): number {
  const own = component ?? 1;
  return own > 0 ? Math.min(1, (opacity ?? 1) / own) : (opacity ?? 1);
}

function isResolvedOnly(fields: Partial<NodeChange> = {}): boolean {
  return Object.keys(fields).every((field) => RESOLVED.has(field));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
