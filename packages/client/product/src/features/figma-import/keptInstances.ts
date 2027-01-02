/**
 * Which instances of a `.fig` file stay instances.
 *
 * An instance keeps its link to a component that is imported with it. It is
 * written out as plain layers when the engine could not draw the same thing:
 * - its component is not in the import, or ends up inside itself;
 * - its component is mirrored or skewed itself, which the engine shows in every
 *   instance and Figma in none;
 * - it fills a slot, which the engine has no notion of;
 * - it is more visible than its component, whose opacity and visibility the
 *   engine applies to every instance;
 * - it turns, skews or flips a layer of its component;
 * - it has another size than its component, and the file does not say where the
 *   layers went that follow it;
 * - it shows a vector with a contour its component lacks, such as the area of
 *   a line that it fills;
 * - it gives another shape to a layer that a combined shape is worked out from,
 *   or combines them in another way;
 * - it shows a text that needs more than one style (see `canShowText`).
 */
import { parseTransformGeometry } from '@repo/engine/nodes';
import type { FigmaTreeNode } from './buildTree';
import { convertTransform, type TransformResult } from './convertTransform';
import {
  assignedComponent,
  boundProperty,
  changesAt,
  isInstance,
  slotContent,
  swapTarget,
  type ComponentScope,
  type FigmaComponents,
} from './figmaComponents';
import {
  authoredChangesOf,
  instanceChangesOf,
  layerKey,
  statesBoxes,
  type InstanceChanges,
  type ResolvedFields,
} from './instanceChanges';
import { canShowText, isPlain, TEXT_FIELDS } from './instanceText';
import { LayerBudget, MAX_VISITS } from './layerBudget';
import { CORNER_FIELDS } from './layerFields';
import { followsSize } from './layOutCopies';
import { mapNodeType } from './layerType';
import type {
  FigmaComponentPropAssignment,
  FigmaMatrix,
  FigmaNodeChange,
  FigmaPaint,
  FigmaTextData,
} from './parseFigFile';
import { guidKey } from './resolveInstances';
import { scaleBox, scaleFactorOf } from './scaleLayer';
import { copyLayer } from './writeOutInstance';

const CONTOURS = ['fillGeometry', 'strokeGeometry'] as const;
type Contour = (typeof CONTOURS)[number];
const PAINTS_OF = {
  fillGeometry: 'fillPaints',
  strokeGeometry: 'strokePaints',
} as const;

export class KeptInstances {
  readonly #components: FigmaComponents;
  /** Components that are imported, where they stand in the file. */
  readonly #placed = new Set<FigmaTreeNode>();
  /** Components that are mirrored or skewed themselves. */
  readonly #distorted = new Set<FigmaTreeNode>();
  /** Variants other than the one their set shows by default. */
  readonly #otherVariants = new Set<FigmaTreeNode>();
  /** Swap properties with a value the engine cannot hold. */
  readonly #unheldSwaps = new Set<string>();
  /** Layers that are turned, skewed or flipped where they stand in the file. */
  readonly #turned = new Map<string, FigmaMatrix>();
  /** The contours that vectors have none of there. */
  readonly #lacking = new Map<string, readonly Contour[]>();
  /** Combined shapes the file has no contour of. */
  readonly #combining = new Set<FigmaTreeNode>();
  /** The layers that only show in those. */
  readonly #combined = new Set<FigmaTreeNode>();
  /** Components shown inside each component; none for those holding themselves. */
  readonly #inside = new Map<FigmaTreeNode, ReadonlySet<FigmaTreeNode>>();
  readonly #kept = new Map<FigmaTreeNode, boolean>();
  readonly #budget = new LayerBudget(MAX_VISITS);

  constructor(
    components: FigmaComponents,
    canvases: readonly (readonly FigmaTreeNode[])[],
  ) {
    this.#components = components;
    const instances: FigmaTreeNode[] = [];
    for (const children of canvases)
      for (const layer of children) this.#survey(layer, instances);
    this.#collectInside();
    this.#collectUnheldSwaps(instances);
  }

  isKept(instance: FigmaTreeNode): boolean {
    let kept = this.#kept.get(instance);
    if (kept === undefined)
      this.#kept.set(instance, (kept = this.#canKeep(instance)));
    return kept;
  }

  #canKeep(instance: FigmaTreeNode): boolean {
    // A new shape is in the layout Figma resolved, which is costly to read.
    const scope = this.#canReshape(instance)
      ? this.#components.scopeOf(instance)
      : this.#components.authoredScopeOf(instance);
    return (
      scope !== undefined &&
      this.#canShow(scope.component) &&
      !isMoreVisible(() => instance.node, scope.component.node) &&
      !this.#losesLayout(instance, scope) &&
      !this.#fillsSlot(instance.node.componentPropAssignments) &&
      this.#canChange(scope, [scope.component])
    );
  }

  /** Whether shown layers of the component follow the size of the instance to a
   *  place the source does not state. */
  #losesLayout(instance: FigmaTreeNode, scope: ComponentScope): boolean {
    const { size } = instance.node;
    const { node, children } = scope.component;
    const before = scaleBox(node, scaleFactorOf(instance.node)).size;
    if (!size || !before) return false;
    const isWider = Math.abs(size.x - before.x) > SIZE_TOLERANCE;
    const isTaller = Math.abs(size.y - before.y) > SIZE_TOLERANCE;
    const isShown = (layer: FigmaTreeNode) =>
      this.#components.layerShown(scope, layer).visible !== false;
    return (
      (isWider || isTaller) &&
      followsSize(children, node, { isWider, isTaller, isShown }) &&
      !statesBoxes(instanceChangesOf(instance))
    );
  }

  /** Whether a swap property carries over. The engine's always shows the default
   *  variant of a set, so one that ever shows another variant does not: its
   *  swaps are written on the instances instead. */
  holdsSwap(property: string): boolean {
    return !this.#unheldSwaps.has(property);
  }

  #canShow(component: FigmaTreeNode): boolean {
    return (
      this.#placed.has(component) &&
      this.#inside.has(component) &&
      !this.#distorted.has(component)
    );
  }

  /** Whether the engine can show everything the outermost level changes. The
   *  component itself can be written out in the one around it, `isCopy`. */
  #canChange(
    scope: ComponentScope,
    around: readonly FigmaTreeNode[],
    isCopy = false,
  ): boolean {
    this.#budget.spend();
    const level = scope.levels.at(-1)!;
    const inner = { ...scope, levels: scope.levels.slice(0, -1) };
    if (!this.#canShowTexts(scope, inner, isCopy)) return false;
    if (
      !level.changes?.layers &&
      !level.assignments?.length &&
      level.factor === 1
    )
      return true;
    if (this.#reshapes(scope, inner) || this.#recombines(scope, inner))
      return false;
    for (const layer of this.#components.layersOf(scope.component).instances) {
      const change = changesAt(level.changes, layer);
      if (
        !change &&
        level.factor === 1 &&
        !boundProperty(layer.node, 'OVERRIDDEN_SYMBOL_ID')
      )
        continue;
      if (this.#fillsSlot(change?.fields?.componentPropAssignments))
        return false;
      const component = this.#components.componentShown(scope, layer);
      if (!component) continue;
      const isSwapped =
        component !== this.#components.componentShown(inner, layer);
      if (!change && !isSwapped && level.factor === 1) continue;
      const isKept = isCopy
        ? this.#canKeep(copyLayer(this.#components, inner, layer))
        : this.isKept(layer);
      if (
        isKept &&
        isMoreVisible(
          () => this.#components.instanceShown(scope, layer, component),
          component.node,
        )
      )
        return false;
      if (isSwapped) {
        if (!this.#canShow(component) || !isKept) return false;
        // The engine refuses a component that shows up again inside itself.
        const shown = this.#inside.get(component)!;
        if (around.some((other) => other === component || shown.has(other)))
          return false;
      }
      // Copies have the layout Figma resolved for them.
      const layers = this.#components.scopeInside(
        isKept ? scope : { ...scope, isAuthoredOnly: false },
        layer,
      )!;
      if (!this.#canChange(layers, [...around, component], !isKept))
        return false;
    }
    return true;
  }

  /** Whether the engine can show the labels the outermost level has a say in. */
  #canShowTexts(
    scope: ComponentScope,
    inner: ComponentScope,
    isCopy: boolean,
  ): boolean {
    const components = this.#components;
    const { byKey, bound, styledTexts } = components.layersOf(scope.component);
    const { changes, factor } = scope.levels.at(-1)!;
    const labels = new Set<FigmaTreeNode>(factor === 1 ? [] : styledTexts);
    for (const layer of bound) {
      if (!boundProperty(layer.node, 'TEXT_DATA')) continue;
      const text = components.propertyShown(scope, layer, 'TEXT_DATA') as
        FigmaTextData | undefined;
      if (isCopy || !isPlain(layer.node.textData) || !isPlain(text))
        labels.add(layer);
    }
    for (const [key, { fields }] of changes?.layers ?? []) {
      const layer = byKey.get(key);
      if (layer && fields && hasAny(fields, TEXT_FIELDS)) labels.add(layer);
    }
    for (const label of labels) {
      if (label.type !== 'TEXT') continue;
      const from = isCopy ? components.layerShown(inner, label) : label.node;
      const shown = components.layerShown(scope, label);
      const isBound =
        !isCopy &&
        components.propertyShown(scope, label, 'TEXT_DATA') !== undefined;
      if (!canShowText(from, shown, isBound)) return false;
    }
    return true;
  }

  /** Whether the outermost level turns a layer, or gives one a new contour. */
  #reshapes(scope: ComponentScope, inner: ComponentScope): boolean {
    const components = this.#components;
    const { byKey } = components.layersOf(scope.component);
    const { changes } = scope.levels.at(-1)!;
    for (const [key, { fields, resolved }] of changes?.layers ?? []) {
      const isPlaced = fields?.transform || resolved?.transform;
      const gained = this.#gained(key, resolved);
      const layer = isPlaced || gained.length > 0 ? byKey.get(key) : undefined;
      if (!layer) continue;
      const before = components.fieldsShown(inner, layer);
      const after = components.fieldsShown(scope, layer, before);
      if (isPlaced && !isSameTurn(before, after)) return true;
      // The engine draws the line of an area by itself.
      if (before.fillGeometry?.length) continue;
      if (
        gained.some(
          (contour) =>
            !before[contour]?.length && isPainted(after[PAINTS_OF[contour]]),
        )
      )
        return true;
    }
    return false;
  }

  /** Whether the outermost level changes what a combined shape is made of. */
  #recombines(scope: ComponentScope, inner: ComponentScope): boolean {
    if (this.#combined.size === 0) return false;
    const components = this.#components;
    const { byKey, bound } = components.layersOf(scope.component);
    const isCombined = (layer: FigmaTreeNode | undefined) =>
      layer !== undefined && this.#combined.has(layer);
    for (const [key, { fields, layers }] of scope.levels.at(-1)!.changes
      ?.layers ?? []) {
      const layer = byKey.get(key);
      if (
        isCombined(layer) &&
        (layers || (fields && hasAny(fields, SHAPE_FIELDS)))
      )
        return true;
      if (layer && this.#combining.has(layer) && fields?.booleanOperation)
        return true;
    }
    return bound.some(
      (layer) =>
        isCombined(layer) &&
        (components.propertyShown(scope, layer, 'VISIBLE') !==
          components.propertyShown(inner, layer, 'VISIBLE') ||
          components.componentShown(scope, layer) !==
            components.componentShown(inner, layer)),
    );
  }

  #gained(
    key: string,
    resolved: ResolvedFields | undefined,
  ): readonly Contour[] {
    const lacking = resolved ? this.#lacking.get(key) : undefined;
    return lacking?.filter((contour) => resolved?.[contour]?.length) ?? [];
  }

  /** The same at first sight, for the layers at any depth. */
  #canReshape({ node }: FigmaTreeNode): boolean {
    return (
      node.derivedSymbolData?.some((entry) => {
        const { transform, guidPath } = entry;
        const key = guidKey(guidPath?.guids?.at(-1));
        return (
          key !== null &&
          ((transform && isTurned(transform, this.#turned.get(key))) ||
            this.#gained(key, entry).length > 0)
        );
      }) ?? false
    );
  }

  #fillsSlot(
    assignments: readonly FigmaComponentPropAssignment[] | undefined,
  ): boolean {
    return (
      assignments?.some(
        (assigned) => this.#components.get(slotContent(assigned)) !== undefined,
      ) ?? false
    );
  }

  /** Mirrors what the conversion skips: a layer without an engine type or a
   *  valid box takes everything in it along. */
  #survey(layer: FigmaTreeNode, instances: FigmaTreeNode[]): boolean {
    const type = mapNodeType(layer);
    if (!type) return false;
    const box = convertTransform(layer.node.transform, layer.node.size);
    if (!parseTransformGeometry(box, 'complete').ok) return false;
    if (isComponent(layer)) {
      this.#placed.add(layer);
      if (box.flipHorizontal || Math.abs(box.skew ?? 0) > TURN_TOLERANCE)
        this.#distorted.add(layer);
    }
    const keys = [layerKey(layer), guidKey(layer.node.guid)];
    for (const key of keys) {
      if (!key) continue;
      if (layer.node.transform && isTurned(layer.node.transform))
        this.#turned.set(key, layer.node.transform);
      if (type === 'path' && !layer.node.fillGeometry?.length)
        this.#lacking.set(
          key,
          layer.node.strokeGeometry?.length ? ['fillGeometry'] : CONTOURS,
        );
    }
    if (isInstance(layer)) instances.push(layer);
    if (type === 'path') {
      const { fillGeometry, strokeGeometry } = layer.node;
      if (!fillGeometry?.length && !strokeGeometry?.length) {
        this.#combining.add(layer);
        this.#collectCombined(layer);
      }
      return true;
    }
    let hasDefault = false;
    for (const child of layer.children) {
      const converts = this.#survey(child, instances);
      if (layer.type !== 'COMPONENT_SET' || !converts || !isComponent(child))
        continue;
      if (hasDefault) this.#otherVariants.add(child);
      hasDefault = true;
    }
    return true;
  }

  #collectCombined(shape: FigmaTreeNode): void {
    for (const layer of shape.children) {
      this.#combined.add(layer);
      this.#collectCombined(layer);
    }
  }

  /** Components are settled from the innermost out; what is never settled holds
   *  itself, or a component that does. */
  #collectInside(): void {
    const direct = new Map<FigmaTreeNode, ReadonlySet<FigmaTreeNode>>();
    const shownBy = new Map<FigmaTreeNode, FigmaTreeNode[]>();
    const pending = [...this.#placed];
    while (pending.length > 0) {
      const component = pending.pop()!;
      if (direct.has(component)) continue;
      const shown = new Set<FigmaTreeNode>();
      for (const layer of this.#components.layersOf(component).instances)
        this.#collectShown(layer, shown);
      direct.set(component, shown);
      for (const inner of shown) {
        pending.push(inner);
        const outer = shownBy.get(inner);
        if (outer) outer.push(component);
        else shownBy.set(inner, [component]);
      }
    }
    const waiting = new Map<FigmaTreeNode, number>();
    const settled: FigmaTreeNode[] = [];
    for (const [component, { size }] of direct) {
      waiting.set(component, size);
      if (size === 0) settled.push(component);
    }
    for (const component of settled) {
      const inside = new Set(direct.get(component));
      for (const shown of direct.get(component)!)
        for (const deeper of this.#inside.get(shown)!) inside.add(deeper);
      this.#inside.set(component, inside);
      for (const outer of shownBy.get(component) ?? []) {
        const left = waiting.get(outer)! - 1;
        waiting.set(outer, left);
        if (left === 0) settled.push(outer);
      }
    }
  }

  /** Every component an instance, or a change it makes, can bring in. */
  #collectShown(instance: FigmaTreeNode, shown: Set<FigmaTreeNode>): void {
    const components = this.#components;
    const add = (component: FigmaTreeNode | undefined) => {
      if (component) shown.add(component);
    };
    const addAssigned = (
      assignments: readonly FigmaComponentPropAssignment[] | undefined,
    ) => {
      for (const assigned of assignments ?? []) {
        add(components.get(assignedComponent(assigned)));
        const content = components.get(slotContent(assigned));
        if (content)
          for (const layer of components.layersOf(content).instances)
            this.#collectShown(layer, shown);
      }
    };
    const visit = ({ fields, layers }: InstanceChanges): void => {
      add(components.get(swapTarget(fields)));
      addAssigned(fields?.componentPropAssignments);
      for (const deeper of layers?.values() ?? []) visit(deeper);
    };
    add(components.authoredScopeOf(instance)?.component);
    addAssigned(instance.node.componentPropAssignments);
    visit(authoredChangesOf(instance));
  }

  #collectUnheldSwaps(instances: readonly FigmaTreeNode[]): void {
    const { definitions } = this.#components;
    const defaults = new Map<string, FigmaTreeNode>();
    for (const [property, { type, initialValue, varValue }] of definitions) {
      if (type !== 'INSTANCE_SWAP') continue;
      const component = this.#components.get(
        assignedComponent({ value: initialValue, varValue }),
      );
      if (component && this.#isHeldSwapValue(component))
        defaults.set(property, component);
      else this.#unheldSwaps.add(property);
    }
    const check = (
      assignments: readonly FigmaComponentPropAssignment[] | undefined,
    ) => {
      for (const assigned of assignments ?? []) {
        const component = this.#components.get(assignedComponent(assigned));
        if (component && !this.#isHeldSwapValue(component))
          this.#unheldSwaps.add(guidKey(assigned.defID) ?? '');
      }
    };
    const visit = (scope: ComponentScope): void => {
      const level = scope.levels.at(-1)!;
      check(level.assignments);
      if (!level.changes?.layers) return;
      const { instances: layers } = this.#components.layersOf(scope.component);
      for (const layer of layers) {
        const change = changesAt(level.changes, layer);
        if (!change) continue;
        const property = boundProperty(layer.node, 'OVERRIDDEN_SYMBOL_ID');
        const target = this.#components.get(swapTarget(change.fields));
        if (property && target) {
          const assigned = level.assignments?.find(
            ({ defID }) => guidKey(defID) === property,
          );
          const chosen =
            this.#components.get(assignedComponent(assigned)) ??
            defaults.get(property);
          if (chosen !== target) this.#unheldSwaps.add(property);
        }
        const inside = this.#components.scopeInside(scope, layer);
        if (inside) visit(inside);
      }
    };
    for (const instance of instances) {
      // A layer that shows something else than its property says by default.
      const property = boundProperty(instance.node, 'OVERRIDDEN_SYMBOL_ID');
      const scope = this.#components.authoredScopeOf(instance);
      if (property && scope?.component !== defaults.get(property))
        this.#unheldSwaps.add(property);
      if (scope) visit(scope);
    }
  }

  #isHeldSwapValue(component: FigmaTreeNode): boolean {
    return this.#placed.has(component) && !this.#otherVariants.has(component);
  }
}

/** The opacity of the engine is a share of the component's, never more. Most
 *  components are opaque, and then the instance need not be worked out. */
function isMoreVisible(
  instance: () => FigmaNodeChange,
  component: FigmaNodeChange,
): boolean {
  if (component.visible === false) return true;
  const most = (component.opacity ?? 1) + OPACITY_TOLERANCE;
  return most < 1 && (instance().opacity ?? 1) > most;
}

/** What decides the shape a layer adds to a combined one. */
const SHAPE_FIELDS: ReadonlySet<string> = new Set([
  'visible',
  'size',
  'transform',
  'booleanOperation',
  'arcData',
  'vectorData',
  'overriddenSymbolID',
  'symbolData',
  ...CORNER_FIELDS,
]);

const SIZE_TOLERANCE = 0.01;
const OPACITY_TOLERANCE = 1e-3;
const TURN_TOLERANCE = 0.01;

const UPRIGHT = { m00: 1, m01: 0, m10: 0, m11: 1 };

/** Whether two matrices differ in more than the place. */
function isTurned(
  matrix: FigmaMatrix,
  from: Omit<FigmaMatrix, 'm02' | 'm12'> = UPRIGHT,
): boolean {
  return (['m00', 'm01', 'm10', 'm11'] as const).some(
    (part) => Math.abs(matrix[part] - from[part]) > 1e-5,
  );
}

function isSameTurn(a: FigmaNodeChange, b: FigmaNodeChange): boolean {
  const [from, to] = [a, b].map(({ transform, size }) =>
    convertTransform(transform, size),
  ) as [TransformResult, TransformResult];
  const turn = Math.abs(from.rotation - to.rotation) % 360;
  return (
    Math.min(turn, 360 - turn) <= TURN_TOLERANCE &&
    Math.abs((from.skew ?? 0) - (to.skew ?? 0)) <= TURN_TOLERANCE &&
    from.flipHorizontal === to.flipHorizontal
  );
}

function isPainted(paints: readonly FigmaPaint[] | undefined): boolean {
  return paints?.some(({ visible }) => visible !== false) ?? false;
}

function hasAny(fields: object, among: ReadonlySet<string>): boolean {
  for (const field in fields) if (among.has(field)) return true;
  return false;
}

function isComponent({ type }: FigmaTreeNode): boolean {
  return type === 'COMPONENT' || type === 'SYMBOL';
}
