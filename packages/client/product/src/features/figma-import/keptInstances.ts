/**
 * Which instances of a `.fig` file stay instances.
 *
 * An instance keeps its link to a component that is imported with it. It is
 * written out as plain layers when the engine could not show the same thing:
 * its component is not in the import or ends up inside itself, or the instance
 * fills a slot, which the engine has no notion of.
 */
import { parseTransformGeometry } from '@repo/engine/nodes';
import type { FigmaTreeNode } from './buildTree';
import { convertTransform } from './convertTransform';
import {
  assignedComponent,
  boundProperty,
  changesAt,
  isInstance,
  swapTarget,
  type ComponentScope,
  type FigmaComponents,
} from './figmaComponents';
import { authoredChangesOf, type InstanceChanges } from './instanceChanges';
import { mapNodeType } from './layerType';
import type { FigmaComponentPropAssignment, FigmaGUID } from './parseFigFile';
import { guidKey } from './resolveInstances';

export class KeptInstances {
  readonly #components: FigmaComponents;
  /** Components that are imported, where they stand in the file. */
  readonly #placed = new Set<FigmaTreeNode>();
  /** Variants other than the one their set shows by default. */
  readonly #otherVariants = new Set<FigmaTreeNode>();
  /** Swap properties with a value the engine cannot hold. */
  readonly #unheldSwaps = new Set<string>();
  /** Components shown inside each component; none for those holding themselves. */
  readonly #inside = new Map<FigmaTreeNode, ReadonlySet<FigmaTreeNode>>();
  readonly #kept = new Map<FigmaTreeNode, boolean>();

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
    const known = this.#kept.get(instance);
    if (known !== undefined) return known;
    const scope = this.#components.authoredScopeOf(instance);
    const kept =
      scope !== undefined &&
      this.#canShow(scope.component) &&
      !this.#fillsSlot(instance.node.componentPropAssignments) &&
      this.#canChange(scope, [scope.component]);
    this.#kept.set(instance, kept);
    return kept;
  }

  /** Whether a swap property carries over. The engine's always shows the default
   *  variant of a set, so one that ever shows another variant does not: its
   *  swaps are written on the instances instead. */
  holdsSwap(property: string): boolean {
    return !this.#unheldSwaps.has(property);
  }

  #canShow(component: FigmaTreeNode): boolean {
    return this.#placed.has(component) && this.#inside.has(component);
  }

  /** Whether the engine can show everything the outermost level changes. */
  #canChange(scope: ComponentScope, around: readonly FigmaTreeNode[]): boolean {
    const level = scope.levels.at(-1)!;
    if (!level.changes?.layers && !level.assignments?.length) return true;
    const inner = { ...scope, levels: scope.levels.slice(0, -1) };
    for (const layer of this.#components.layersOf(scope.component).instances) {
      const change = changesAt(level.changes, layer);
      if (this.#fillsSlot(change?.fields?.componentPropAssignments))
        return false;
      const inside = this.#components.scopeInside(scope, layer);
      if (!inside) continue;
      const { component } = inside;
      if (component !== this.#components.componentShown(inner, layer)) {
        if (!this.#canShow(component) || !this.isKept(layer)) return false;
        // The engine refuses a component that shows up again inside itself.
        const shown = this.#inside.get(component)!;
        if (around.some((other) => other === component || shown.has(other)))
          return false;
      }
      if (change && !this.#canChange(inside, [...around, component]))
        return false;
    }
    return true;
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
    if (isComponent(layer)) this.#placed.add(layer);
    if (isInstance(layer)) instances.push(layer);
    if (type === 'path') return true;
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

/** The frame an assignment puts in a slot, when its property is one. */
export function slotContent({
  varValue,
}: FigmaComponentPropAssignment): FigmaGUID | undefined {
  return varValue?.dataType === 'SLOT_CONTENT_ID'
    ? varValue.value?.slotContentIdValue?.guid
    : undefined;
}

function isComponent({ type }: FigmaTreeNode): boolean {
  return type === 'COMPONENT' || type === 'SYMBOL';
}
