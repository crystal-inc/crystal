import type { BaseNode, TransformComponent } from '../../nodes/types';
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

/** One answer, beside all it was worked out from. */
interface KnownSolve {
  readonly parentLayout: FlexLayout | null;
  /** What {@link inputsOf} lists of the container and then of each child. */
  readonly inputs: readonly unknown[];
  readonly solve: FlexContainerSolve;
}

/** Answers kept for one layout: enough for the passes of one settlement. */
const SOLVES_KEPT = 8;
/** Answers after which those not asked for since the last time are let go. */
const SOLVES_PER_AGE = 4_096;

type SolvesByLayout = WeakMap<FlexLayout, readonly KnownSolve[]>;

/**
 * Answers by the container's layout. Owner: that layout value, held weakly: a
 * scene hands out a new one for every change. A solve is a function of the
 * nodes it is given, and it is given only what {@link solverInput} keeps, so an
 * answer stands for as long as these are the same; nothing invalidates it.
 * Capacity: two ages of {@link SOLVES_PER_AGE} answers. An answer asked for
 * moves to the present age, the past one is dropped when the present is full.
 */
const solves: { present: SolvesByLayout; past: SolvesByLayout; size: number } =
  { present: new WeakMap(), past: new WeakMap(), size: 0 };

const NO_SOLVES: readonly KnownSolve[] = [];

function knownSolves(layout: FlexLayout): readonly KnownSolve[] {
  const present = solves.present.get(layout);
  if (present !== undefined) return present;
  const past = solves.past.get(layout);
  if (past === undefined) return NO_SOLVES;
  keepSolves(layout, past, past.length);
  return past;
}

function keepSolves(
  layout: FlexLayout,
  known: readonly KnownSolve[],
  added: number,
): void {
  if (solves.size + added > SOLVES_PER_AGE) {
    solves.past = solves.present;
    solves.present = new WeakMap();
    solves.size = 0;
  }
  solves.present.set(layout, known);
  solves.size += added;
}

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

/** Values {@link inputsOf} lists of one node. */
const INPUTS_PER_NODE = 6;

/** The same as {@link solverInput} keeps of each node, one value after another:
 * an answer is kept for long, and should hold no nodes. */
function inputsOf(nodes: readonly BaseNode[]): readonly unknown[] {
  return nodes.flatMap(({ type, components }): unknown[] => [
    type,
    components.appearance.visible,
    components.children?.flexLayout,
    components.layoutChild,
    components.strokes,
    components.transform,
  ]);
}

/** Whether a solve reads the same of `node` as of the one listed at `at`. */
function sameInputs(
  inputs: readonly unknown[],
  at: number,
  { type, components }: BaseNode,
): boolean {
  if (
    inputs[at] !== type ||
    inputs[at + 1] !== components.appearance.visible ||
    inputs[at + 2] !== components.children?.flexLayout ||
    inputs[at + 3] !== components.layoutChild ||
    inputs[at + 4] !== components.strokes
  )
    return false;
  const s = inputs[at + 5] as TransformComponent;
  const t = components.transform;
  return (
    s === t ||
    (s.width === t.width &&
      s.height === t.height &&
      s.x === t.x &&
      s.y === t.y &&
      s.rotation === t.rotation &&
      s.skew === t.skew &&
      s.flipHorizontal === t.flipHorizontal)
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
  const known = knownSolves(layout);
  const found = known.find(
    ({ inputs, parentLayout: priorParent }) =>
      priorParent === parentLayout &&
      inputs.length === (children.length + 1) * INPUTS_PER_NODE &&
      sameInputs(inputs, 0, container) &&
      children.every((child, index) =>
        sameInputs(inputs, (index + 1) * INPUTS_PER_NODE, child),
      ),
  );
  if (found !== undefined) return found.solve;
  const solve = solveOnce(
    solverInput(container, -1),
    children.map(solverInput),
    parentLayout,
    provenance,
  );
  const inputs = inputsOf([container, ...children]);
  keepSolves(
    layout,
    [{ parentLayout, inputs, solve }, ...known.slice(0, SOLVES_KEPT - 1)],
    1,
  );
  return solve;
}

function solveOnce(
  container: BaseNode,
  children: readonly BaseNode[],
  parentLayout: FlexLayout | null,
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
