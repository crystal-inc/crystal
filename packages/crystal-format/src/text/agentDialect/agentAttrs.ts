import type { NodeType } from '@repo/engine/nodes';
import { sameCanonical } from '../../model/canonical';
import type { CrystalAttrs } from '../../model/types';
import { withAgentDefaults, withoutAgentDefaults } from './defaults';
import { lowerAgentKeywords, printAgentKeywords } from './keywords';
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

export interface AgentNodeContext {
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
export type AgentAttrsRead = PaintRead;

/**
 * Parse side of the agent dialect for one node's written attributes: keywords lowered to
 * the values they stand for, CSS paint spellings lowered to v1 values, path data lowered to
 * `subPaths`, then the omitted `AGENT_DEFAULTS` filled in (they may depend on the path
 * having been written as `d`, and compare v1 paints). Source reconciliation runs after
 * inline references are lowered.
 */
export function readAgentAttrs(
  type: NodeType,
  attrs: CrystalAttrs,
  node: AgentNodeContext,
): AgentAttrsRead {
  const paints = readAgentPaints(lowerAgentKeywords(attrs), {
    nodeId: node.id,
    ...(node.source ? { source: node.source } : {}),
  });
  const path = lowerPathData(type, paints.attrs);
  const spelled = new Set(paints.spelled);
  if (path.attrs.d !== undefined && path.problems.length === 0)
    spelled.add('subPaths');
  const read = stripPathData(type, withAgentDefaults(type, path.attrs));
  return {
    ...paints,
    attrs: spelled.has('subPaths')
      ? withoutTypeDefaultPaints(type, read)
      : read,
    diagnostics: [...paints.diagnostics, ...path.problems],
    spelled,
  };
}

/**
 * Print side, the exact inverse of `readAgentAttrs`: path data, values spelled, defaults
 * left out, keywords spelled.
 */
export function printAgentAttrs(
  type: NodeType,
  attrs: CrystalAttrs,
  node: { readonly id: string; readonly inlineReferences: boolean },
): CrystalAttrs {
  const painted = printAgentPaints(exactPathData(type, attrs, node.id), {
    type,
    nodeId: node.id,
    inlineReferences: node.inlineReferences,
  });
  return printAgentKeywords(withoutAgentDefaults(type, painted));
}

/**
 * `printPathData`'s spelling when reading it back, reconciled with the node it was printed
 * from as the writer's source, gives exactly `attrs`; otherwise `attrs` as they are. It runs
 * before paints are spelled, so the paints it reads back are still v1 values.
 */
function exactPathData(
  type: NodeType,
  attrs: CrystalAttrs,
  id: string,
): CrystalAttrs {
  const spelled = printPathData(type, attrs);
  if (spelled === attrs) return attrs;
  const read = readAgentAttrs(type, spelled, { id, source: attrs });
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
