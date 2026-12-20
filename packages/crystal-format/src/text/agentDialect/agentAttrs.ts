import type { NodeType } from '@repo/engine/nodes';
import { sameCanonical } from '../../model/canonical';
import type { CrystalAttrs } from '../../model/types';
import { withAgentDefaults, withoutAgentDefaults } from './defaults';
import type { AgentAttrError } from './diagnostics';
import {
  lowerSizeKeywords,
  printLaidOutGeometry,
  type SizeAxis,
} from './geometry';
import { lowerAgentKeywords, printAgentKeywords } from './keywords';
import { lowerLayoutValues, printLayoutValues } from './layoutValues';
import {
  printAgentPaints,
  readAgentPaints,
  type PaintRead,
} from './paints/paintAttrs';
import { AGENT_STROKE_ATTRS } from './paints/strokes';
import {
  isPathDataAttr,
  lowerPathData,
  printPathData,
  stripPathData,
  withoutTypeDefaultPaints,
} from './pathData';
import { reconcileWithSource } from './reconcile';

/** Whether `attr` on a `type` node is a name only the agent dialect reads (v1 reports it as unknown). */
export function isAgentOnlyAttr(type: NodeType, attr: string): boolean {
  return AGENT_STROKE_ATTRS.includes(attr) || isPathDataAttr(type, attr);
}

/** Where a node is written: its tag, and whether its parent has a layout. */
export interface AgentNodePlace {
  readonly tag: string;
  /** `undefined`: unknown (a fragment's anchor no document holds). */
  readonly parentLayout: boolean | undefined;
  /** The axis the parent's wrapped layout gives no Fill (`wrappedCrossAxis`). */
  readonly parentCrossAxis?: SizeAxis;
}

/** The node an agent-dialect line is read for: its place, id and the node the writer read. */
export interface AgentNodeContext extends AgentNodePlace {
  readonly id: string;
  /** The attributes of the node the writer read under this id, when it read one. */
  readonly source?: CrystalAttrs;
}

/**
 * One node's written attributes read through the agent dialect: v1 `attrs`, the diagnostics
 * of refused dialect values (each left out of `attrs`), the notes of values read but not
 * exactly as written, the attributes `spelled` in a dialect-only form (CSS paints, `subPaths`
 * as `d`), which alone are reconciled with source, and what to apply once composite
 * references are lowered.
 */
export interface AgentAttrsRead {
  readonly attrs: CrystalAttrs;
  readonly diagnostics: readonly AgentAttrError[];
  readonly notes: PaintRead['notes'];
  readonly spelled: ReadonlySet<string>;
  readonly afterLowering?: PaintRead['afterLowering'];
}

/**
 * Parse side of the agent dialect for one node's written attributes: keywords and CSS
 * layout values lowered to the v1 values they stand for, size keywords to item and
 * container sizing, CSS paint spellings to v1 paints, path data to `subPaths`, then the
 * omitted `AGENT_DEFAULTS` filled in (they depend on the tag, on the path having been
 * written as `d`, and compare v1 paints). What needs the rest of the document (laid-out
 * geometry from the source, components) and source reconciliation run after.
 */
export function readAgentAttrs(
  type: NodeType,
  attrs: CrystalAttrs,
  node: AgentNodeContext,
): AgentAttrsRead {
  const layout = lowerLayoutValues(lowerAgentKeywords(attrs));
  const sizes = lowerSizeKeywords(
    type,
    layout.attrs,
    node.parentLayout,
    node.parentCrossAxis,
  );
  const paints = readAgentPaints(sizes.attrs, {
    nodeId: node.id,
    ...(node.source ? { source: node.source } : {}),
  });
  const path = lowerPathData(type, paints.attrs);
  const spelled = new Set(paints.spelled);
  if (path.attrs.d !== undefined && path.problems.length === 0)
    spelled.add('subPaths');
  const read = stripPathData(
    type,
    withAgentDefaults(type, node.tag, path.attrs),
  );
  return {
    attrs: spelled.has('subPaths')
      ? withoutTypeDefaultPaints(type, read, node.source)
      : read,
    diagnostics: [
      ...layout.errors,
      ...sizes.errors,
      ...paints.diagnostics,
      ...path.problems,
    ],
    notes: paints.notes,
    spelled,
    ...(paints.afterLowering ? { afterLowering: paints.afterLowering } : {}),
  };
}

/**
 * Print side, the exact inverse of `readAgentAttrs`: path data and paints spelled, defaults
 * left out, laid-out geometry left out or spelled as its keyword, layout values and
 * keywords spelled.
 */
export function printAgentAttrs(
  type: NodeType,
  attrs: CrystalAttrs,
  node: {
    readonly id: string;
    readonly inlineReferences: boolean;
    readonly tag: string;
    readonly parentLayout: boolean;
    readonly parentCrossAxis?: SizeAxis;
  },
): CrystalAttrs {
  const painted = printAgentPaints(exactPathData(type, attrs, node), {
    type,
    nodeId: node.id,
    inlineReferences: node.inlineReferences,
  });
  return printAgentKeywords(
    printLayoutValues(
      printLaidOutGeometry(
        type,
        withoutAgentDefaults(type, node.tag, painted),
        node.parentLayout,
        node.parentCrossAxis,
      ),
    ),
  );
}

/**
 * `printPathData`'s spelling when reading it back, reconciled with the node it was printed
 * from as the writer's source, gives exactly `attrs`; otherwise `attrs` as they are. It runs
 * before paints and sizes are spelled, so what it reads back besides `d` is still v1.
 */
function exactPathData(
  type: NodeType,
  attrs: CrystalAttrs,
  node: { readonly id: string } & AgentNodePlace,
): CrystalAttrs {
  const spelled = printPathData(type, attrs);
  if (spelled === attrs) return attrs;
  const read = readAgentAttrs(type, spelled, {
    id: node.id,
    source: attrs,
    tag: node.tag,
    parentLayout: node.parentLayout,
    ...(node.parentCrossAxis ? { parentCrossAxis: node.parentCrossAxis } : {}),
  });
  if (read.diagnostics.length > 0 || read.notes.length > 0) return attrs;
  const back = reconcileWithSource(
    type,
    read.attrs,
    { type, attrs },
    undefined,
    read.spelled,
  );
  const keys = new Set([...Object.keys(back), ...Object.keys(attrs)]);
  for (const key of keys)
    if (!sameCanonical(back[key], attrs[key])) return attrs;
  return spelled;
}
