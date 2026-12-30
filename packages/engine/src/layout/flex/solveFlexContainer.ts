import type { BaseNode } from '../../nodes/types';
import { canonicalizeFlexState } from './canonicalizeFlexState';
import { createRuntimeFlexState } from './createAuthoredFlexState';
import { resolveFlexLayout } from './resolveFlexLayout';
import type { FlexGeometry, FlexLayout, FlexSourceProvenance } from './types';

/** Where a layout puts its container and children, or why it puts nothing. */
export type FlexContainerSolve =
  | {
      readonly status: 'solved';
      readonly container: Readonly<FlexGeometry>;
      /** By the child's place among the children, only those it lays out. */
      readonly items: ReadonlyMap<number, Readonly<FlexGeometry>>;
    }
  | { readonly status: 'no-layout' }
  /** The layout is malformed: nothing it gives may be used. */
  | { readonly status: 'refused' };

interface KnownSolve {
  readonly container: BaseNode;
  readonly children: readonly BaseNode[];
  readonly parentLayout: FlexLayout | null;
  readonly solve: FlexContainerSolve;
}

/** Answers kept for one layout: enough for the passes of one settlement. */
const SOLVES_KEPT = 8;

/**
 * Answers by the container's layout. Owner: that layout value, held weakly: a
 * scene hands out a new one for every change. A solve is a function of the
 * nodes it is given, and it is given only what {@link solverInput} keeps, so an
 * answer stands for as long as these are the same; nothing invalidates it.
 */
const solves = new WeakMap<FlexLayout, readonly KnownSolve[]>();

/** All a solve may read of a node. */
function solverInput(node: BaseNode, id: number): BaseNode {
  const { transform, appearance, children, layoutChild, strokes } =
    node.components;
  return {
    id: String(id),
    type: node.type,
    name: '',
    parentId: null,
    components: {
      transform,
      appearance: {
        opacity: 1,
        visible: appearance.visible,
        locked: false,
        blendMode: 'normal',
      },
      ...(children && { children: { flexLayout: children.flexLayout } }),
      ...(layoutChild && { layoutChild }),
      ...(strokes && { strokes }),
    },
  };
}

/** Whether a solve reads the same of both nodes. */
function sameInput(a: BaseNode, b: BaseNode): boolean {
  if (a === b) return true;
  const x = a.components;
  const y = b.components;
  const s = x.transform;
  const t = y.transform;
  return (
    (s === t ||
      (s.width === t.width &&
        s.height === t.height &&
        s.x === t.x &&
        s.y === t.y &&
        s.rotation === t.rotation &&
        s.skew === t.skew &&
        s.flipHorizontal === t.flipHorizontal)) &&
    x.layoutChild === y.layoutChild &&
    x.children?.flexLayout === y.children?.flexLayout &&
    x.strokes === y.strokes &&
    x.appearance.visible === y.appearance.visible &&
    a.type === b.type
  );
}

/**
 * Lay out one container of a component at the boxes its nodes have now. Copies
 * of the component, and repeated edits of one part of it, ask again and again
 * about containers in which nothing changed: those get the answer found before.
 */
export function solveFlexContainer(
  container: BaseNode,
  children: readonly BaseNode[],
  parentLayout: FlexLayout | null,
  provenance: FlexSourceProvenance,
): FlexContainerSolve {
  const layout = container.components.children?.flexLayout;
  if (!layout) return { status: 'no-layout' };
  const known = solves.get(layout) ?? [];
  const found = known.find(
    (prior) =>
      prior.parentLayout === parentLayout &&
      prior.children.length === children.length &&
      sameInput(prior.container, container) &&
      prior.children.every((child, index) =>
        sameInput(child, children[index]!),
      ),
  );
  if (found !== undefined) return found.solve;
  const next: Omit<KnownSolve, 'solve'> = {
    container: solverInput(container, -1),
    children: children.map(solverInput),
    parentLayout,
  };
  const solve = solveOnce(next, provenance);
  solves.set(layout, [{ ...next, solve }, ...known.slice(0, SOLVES_KEPT - 1)]);
  return solve;
}

function solveOnce(
  { container, children, parentLayout }: Omit<KnownSolve, 'solve'>,
  provenance: FlexSourceProvenance,
): FlexContainerSolve {
  try {
    const authored = createRuntimeFlexState(
      container,
      children,
      provenance,
      container.components.appearance.visible,
      undefined,
      parentLayout,
    );
    if (authored === null) return { status: 'no-layout' };
    const canonical = canonicalizeFlexState(authored);
    if (
      canonical.diagnostics.length > 0 ||
      canonical.truncatedDiagnosticCount > 0
    )
      return { status: 'refused' };
    const resolution = resolveFlexLayout(canonical.state);
    if (resolution.diagnostics.length > 0) return { status: 'refused' };
    return {
      status: 'solved',
      container: resolution.container,
      items: new Map(
        [...resolution.items].map(([id, box]) => [Number(id), box]),
      ),
    };
  } catch {
    return { status: 'refused' };
  }
}
