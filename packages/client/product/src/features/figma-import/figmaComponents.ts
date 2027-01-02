/**
 * The components of a `.fig` file and what an instance makes of them, read from
 * the file's own tree: nothing here knows an engine node.
 */
import { jsonEqual } from '@repo/engine/compact';
import type { FigmaTreeNode } from './buildTree';
import {
  authoredChangesOf,
  instanceChangesOf,
  layerKey,
  mergeFields,
  mergeInstanceChanges,
  type InstanceChanges,
} from './instanceChanges';
import { COMPONENT_LOOK_FIELDS } from './layerFields';
import type {
  FigmaComponentPropAssignment,
  FigmaComponentPropDef,
  FigmaComponentPropNodeField,
  FigmaGUID,
  FigmaNodeChange,
  FigmaTextData,
} from './parseFigFile';
import { guidKey, instanceComponentGuid } from './resolveInstances';
import { scaleFactorOf, scaleLayer, scaleText } from './scaleLayer';

/** A component's own layers, without entering the instances among them. */
interface ComponentLayers {
  readonly byKey: ReadonlyMap<string, FigmaTreeNode>;
  readonly parentOf: ReadonlyMap<FigmaTreeNode, FigmaTreeNode>;
  readonly instances: readonly FigmaTreeNode[];
  /** Layers with a field decided by a property. */
  readonly bound: readonly FigmaTreeNode[];
  /** Texts with parts that have a style of their own. */
  readonly styledTexts: readonly FigmaTreeNode[];
}

/** One instance's say about the layers of the component it, or an instance
 *  inside it, shows. */
export interface ChangeLevel {
  readonly changes: InstanceChanges | undefined;
  readonly assignments: readonly FigmaComponentPropAssignment[] | undefined;
  /** What the instance scales its component by, see `scaleLayer`. */
  readonly factor: number;
}

/** A component as one occurrence shows it. Levels run from the instance itself
 *  to the outermost one around it; a later level wins. */
export interface ComponentScope {
  readonly component: FigmaTreeNode;
  readonly levels: readonly ChangeLevel[];
  /** Set when the levels leave out the layout Figma resolved. */
  readonly isAuthoredOnly?: boolean;
}

export class FigmaComponents {
  readonly #library: ReadonlyMap<string, FigmaTreeNode>;
  readonly #layers = new Map<FigmaTreeNode, ComponentLayers>();
  /** What the instances inside components change, shown again with each
   *  instance of the component. */
  readonly #changesInside = new Map<FigmaTreeNode, InstanceChanges>();
  /** The typed properties of the file, by the guid of their definition. */
  readonly definitions: ReadonlyMap<string, FigmaComponentPropDef>;

  constructor(
    library: ReadonlyMap<string, FigmaTreeNode>,
    canvases: readonly (readonly FigmaTreeNode[])[],
  ) {
    this.#library = library;
    const definitions = new Map<string, FigmaComponentPropDef>();
    const pending = [...library.values(), ...canvases.flat()];
    while (pending.length > 0) {
      const { node, children } = pending.pop()!;
      for (const definition of node.componentPropDefs ?? []) {
        const key = guidKey(definition.id);
        if (key && definition.type && !definitions.has(key))
          definitions.set(key, definition);
      }
      for (const child of children) pending.push(child);
    }
    this.definitions = definitions;
  }

  get(guid: FigmaGUID | undefined): FigmaTreeNode | undefined {
    const key = guidKey(guid);
    return key ? this.#library.get(key) : undefined;
  }

  layersOf(component: FigmaTreeNode): ComponentLayers {
    const known = this.#layers.get(component);
    if (known) return known;
    const byKey = new Map<string, FigmaTreeNode>();
    const parentOf = new Map<FigmaTreeNode, FigmaTreeNode>();
    const instances: FigmaTreeNode[] = [];
    const bound: FigmaTreeNode[] = [];
    const styledTexts: FigmaTreeNode[] = [];
    const sameKey: FigmaTreeNode[] = [];
    const walk = (parent: FigmaTreeNode): void => {
      for (const layer of parent.children) {
        parentOf.set(layer, parent);
        const key = layerKey(layer);
        if (key && !byKey.has(key)) byKey.set(key, layer);
        else sameKey.push(layer);
        if (isInstance(layer)) instances.push(layer);
        if (layer.node.componentPropRefs?.length) bound.push(layer);
        if (layer.node.textData?.styleOverrideTable?.length)
          styledTexts.push(layer);
        walk(layer);
      }
    };
    walk(component);
    // A pasted copy can repeat an override key; its guid still names it.
    for (const layer of sameKey) {
      const key = guidKey(layer.node.guid);
      if (key && !byKey.has(key)) byKey.set(key, layer);
    }
    const layers = { byKey, parentOf, instances, bound, styledTexts };
    this.#layers.set(component, layers);
    return layers;
  }

  /** What `instance` shows, when its component is in the file. */
  scopeOf(instance: FigmaTreeNode): ComponentScope | undefined {
    const component = this.get(instanceComponentGuid(instance.node));
    return (
      component && {
        component,
        levels: [ownLevel(instance, instanceChangesOf(instance))],
      }
    );
  }

  /** The same as far as the designer changed it. */
  authoredScopeOf(instance: FigmaTreeNode): ComponentScope | undefined {
    const component = this.get(instanceComponentGuid(instance.node));
    return (
      component && {
        component,
        levels: [ownLevel(instance, authoredChangesOf(instance))],
        isAuthoredOnly: true,
      }
    );
  }

  /** What the instance `layer` of `scope` shows there. */
  scopeInside(
    scope: ComponentScope,
    layer: FigmaTreeNode,
  ): ComponentScope | undefined {
    const component = this.componentShown(scope, layer);
    if (!component) return undefined;
    const own = scope.isAuthoredOnly
      ? authoredChangesOf(layer)
      : this.#changesOfInside(layer);
    return {
      component,
      levels: [
        ownLevel(layer, own),
        ...scope.levels.map(({ changes, factor }) => {
          const inside = changesAt(changes, layer);
          return {
            changes: inside,
            assignments: rootChange(inside, component)?.fields
              ?.componentPropAssignments,
            factor,
          };
        }),
      ],
      isAuthoredOnly: scope.isAuthoredOnly,
    };
  }

  #changesOfInside(layer: FigmaTreeNode): InstanceChanges {
    let changes = this.#changesInside.get(layer);
    if (!changes)
      this.#changesInside.set(layer, (changes = instanceChangesOf(layer)));
    return changes;
  }

  /** The component the instance `layer` of `scope` shows: the outermost level
   *  that swaps it wins, directly or through the property the layer is bound to. */
  componentShown(
    scope: ComponentScope,
    layer: FigmaTreeNode,
  ): FigmaTreeNode | undefined {
    const property = boundProperty(layer.node, 'OVERRIDDEN_SYMBOL_ID');
    for (let index = scope.levels.length - 1; index >= 0; index -= 1) {
      const level = scope.levels[index]!;
      const swapped =
        this.get(swapTarget(changesAt(level.changes, layer)?.fields)) ??
        (property
          ? this.get(assignedComponent(assignmentOf(level, property)))
          : undefined);
      if (swapped) return swapped;
    }
    return this.get(instanceComponentGuid(layer.node));
  }

  /** `layer` with everything the levels of `scope` change on it. `inner` is the
   *  same without the outermost level, for a caller that has it already. */
  fieldsShown(
    scope: ComponentScope,
    layer: FigmaTreeNode,
    inner?: FigmaNodeChange,
  ): FigmaNodeChange {
    return applyLevels(
      inner ?? layer.node,
      scope,
      (changes) => changesAt(changes, layer),
      inner !== undefined,
    );
  }

  /** The same with what the properties bound to the layer say. */
  layerShown(scope: ComponentScope, layer: FigmaTreeNode): FigmaNodeChange {
    let fields = this.fieldsShown(scope, layer);
    const visible = this.propertyShown(scope, layer, 'VISIBLE');
    if (typeof visible === 'boolean') fields = { ...fields, visible };
    const text = this.propertyShown(scope, layer, 'TEXT_DATA');
    const isChanged = scope.levels.some(
      ({ changes }) => changesAt(changes, layer)?.fields?.textData,
    );
    if (typeof text === 'object' && !isChanged)
      fields = { ...fields, textData: scaleText(text, factorOf(scope)) };
    return fields;
  }

  /** The root of the instance `layer` of `scope`: its own fields and every
   *  change of them. An instance stores the resolved look of its component, so
   *  after a swap whatever it took from the old one comes from the new. `inner`
   *  is as in `fieldsShown`, with the same `component`. */
  instanceShown(
    scope: ComponentScope,
    layer: FigmaTreeNode,
    component: FigmaTreeNode | undefined,
    inner?: FigmaNodeChange,
  ): FigmaNodeChange {
    return applyLevels(
      inner ?? this.#instanceOf(layer, component),
      scope,
      (changes) => rootChange(changesAt(changes, layer), component),
      inner !== undefined,
    );
  }

  /** The instance `layer` as its own component has it, showing `component`. */
  #instanceOf(
    { node }: FigmaTreeNode,
    component: FigmaTreeNode | undefined,
  ): FigmaNodeChange {
    const original = this.get(instanceComponentGuid(node));
    if (!component || !original || component === original) return node;
    const factor = scaleFactorOf(node);
    return lookOf(
      node,
      scaleLayer(original.node, factor),
      scaleLayer(component.node, factor),
    );
  }

  /** What the property bound to one field of `layer` shows, when it is bound. */
  propertyShown(
    scope: ComponentScope,
    layer: FigmaTreeNode,
    field: 'VISIBLE' | 'TEXT_DATA',
  ): boolean | FigmaTextData | undefined {
    const property = boundProperty(layer.node, field);
    if (!property) return undefined;
    for (let index = scope.levels.length - 1; index >= 0; index -= 1) {
      const assignment = assignmentOf(scope.levels[index]!, property);
      const value = assignment && propertyValue(assignment, field);
      if (value !== undefined) return value;
    }
    const definition = this.definitions.get(property);
    return (
      definition &&
      propertyValue(
        { value: definition.initialValue, varValue: definition.varValue },
        field,
      )
    );
  }
}

function ownLevel(
  { node }: FigmaTreeNode,
  changes: InstanceChanges,
): ChangeLevel {
  return {
    changes,
    assignments: node.componentPropAssignments,
    factor: scaleFactorOf(node),
  };
}

/** What `scope` scales its component by in all. */
export function factorOf({ levels }: ComponentScope): number {
  return levels.reduce((product, { factor }) => product * factor, 1);
}

/** A layer with what each level scales and changes on it, or only the outermost
 *  one where the layer has the others already. */
function applyLevels(
  layer: FigmaNodeChange,
  { levels }: ComponentScope,
  changeIn: (
    changes: InstanceChanges | undefined,
  ) => InstanceChanges | undefined,
  isOutermostOnly: boolean,
): FigmaNodeChange {
  let fields = layer;
  let factor = 1;
  for (const [index, level] of levels.entries()) {
    factor *= level.factor;
    if (isOutermostOnly && index < levels.length - 1) continue;
    fields = scaleLayer(fields, level.factor);
    const own = changeIn(level.changes);
    if (own?.fields || own?.resolved)
      fields = mergeFields(fields, {
        ...scaleLayer(own.fields ?? {}, factor),
        ...own.resolved,
      });
  }
  return fields;
}

/** The look `instance` has with `next` in place of `previous`. */
function lookOf(
  instance: FigmaNodeChange,
  previous: FigmaNodeChange,
  next: FigmaNodeChange,
): FigmaNodeChange {
  const look = { ...instance } as Record<string, unknown>;
  for (const field of COMPONENT_LOOK_FIELDS) {
    if (!jsonEqual(instance[field], previous[field])) continue;
    if (next[field] === undefined) delete look[field];
    else look[field] = next[field];
  }
  return look as FigmaNodeChange;
}

/** The change of an instance's own root: it can name the instance layer, or one
 *  step further the component shown. */
export function rootChange(
  changes: InstanceChanges | undefined,
  component: FigmaTreeNode | undefined,
): InstanceChanges | undefined {
  const inside = component && changesAt(changes, component);
  return inside
    ? mergeInstanceChanges(
        { ...changes, layers: undefined },
        { ...inside, layers: undefined },
      )
    : changes;
}

/** An INSTANCE that leaves its content to its component. Old files can spell the
 *  content out as children instead. */
export function isInstance({ type, children }: FigmaTreeNode): boolean {
  return type === 'INSTANCE' && children.length === 0;
}

export function changesAt(
  changes: InstanceChanges | undefined,
  layer: FigmaTreeNode,
): InstanceChanges | undefined {
  if (!changes?.layers) return undefined;
  const source = layer.copyOf ?? layer;
  const key = layerKey(source);
  const named = key ? changes.layers.get(key) : undefined;
  if (named) return named;
  const guid = guidKey(source.node.guid);
  return guid && guid !== key ? changes.layers.get(guid) : undefined;
}

/** The component an override swaps its instance to. */
export function swapTarget(
  fields: Partial<FigmaNodeChange> | undefined,
): FigmaGUID | undefined {
  return fields?.overriddenSymbolID ?? fields?.symbolData?.symbolID;
}

/** The guid of the property that decides one field of a layer. */
export function boundProperty(
  node: FigmaNodeChange,
  field: FigmaComponentPropNodeField,
): string | null {
  const reference = node.componentPropRefs?.find(
    (candidate) =>
      candidate.componentPropNodeField === field && !candidate.isDeleted,
  );
  return guidKey(reference?.defID);
}

function assignmentOf(
  level: ChangeLevel,
  property: string,
): FigmaComponentPropAssignment | undefined {
  return level.assignments?.find(({ defID }) => guidKey(defID) === property);
}

export type AssignedValue = Pick<
  FigmaComponentPropAssignment,
  'value' | 'varValue'
>;

export function assignedComponent(
  assigned: AssignedValue | undefined,
): FigmaGUID | undefined {
  return (
    assigned?.value?.guidValue ?? assigned?.varValue?.value?.symbolIdValue?.guid
  );
}

/** The frame an assignment puts in a slot, when its property is one. */
export function slotContent({
  varValue,
}: FigmaComponentPropAssignment): FigmaGUID | undefined {
  return varValue?.dataType === 'SLOT_CONTENT_ID'
    ? varValue.value?.slotContentIdValue?.guid
    : undefined;
}

export function assignedText(
  assigned: AssignedValue | undefined,
): FigmaTextData | undefined {
  return assigned?.value?.textValue ?? assigned?.varValue?.value?.textDataValue;
}

export function assignedVisibility(
  assigned: AssignedValue | undefined,
): boolean | undefined {
  return assigned?.value?.boolValue ?? assigned?.varValue?.value?.boolValue;
}

function propertyValue(
  assigned: AssignedValue,
  field: 'VISIBLE' | 'TEXT_DATA',
): boolean | FigmaTextData | undefined {
  return field === 'VISIBLE'
    ? assignedVisibility(assigned)
    : assignedText(assigned);
}
