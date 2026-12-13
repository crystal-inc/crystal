import type { NodeType } from '@repo/engine/nodes';
import type { CrystalAttrs } from '../../model/types';
import { withAgentDefaults, withoutAgentDefaults } from './defaults';
import { lowerAgentKeywords, printAgentKeywords } from './keywords';
import {
  printAgentPaints,
  readAgentPaints,
  type PaintRead,
} from './paints/paintAttrs';
import { AGENT_STROKE_ATTRS } from './paints/strokes';

/** Attribute names only the agent dialect reads (v1 reports them as unknown). */
export const AGENT_ONLY_ATTRS: ReadonlySet<string> = new Set(
  AGENT_STROKE_ATTRS,
);

export interface AgentNodeContext {
  readonly id: string;
  /** The attributes of the node the writer read under this id, when it read one. */
  readonly source?: CrystalAttrs;
}

/**
 * Parse side of the agent dialect for one node's written attributes: keywords lowered to
 * the values they stand for, CSS paint spellings lowered to v1 values, then the omitted
 * `AGENT_DEFAULTS` filled in. The result is v1 attributes, with the diagnostics of refused
 * values and what to reconcile; source reconciliation runs after inline references are lowered.
 */
export function readAgentAttrs(
  type: NodeType,
  attrs: CrystalAttrs,
  node: AgentNodeContext,
): PaintRead {
  const paints = readAgentPaints(lowerAgentKeywords(attrs), {
    nodeId: node.id,
    ...(node.source ? { source: node.source } : {}),
  });
  return { ...paints, attrs: withAgentDefaults(type, paints.attrs) };
}

/** Print side, the exact inverse of `readAgentAttrs`: defaults left out, values spelled. */
export function printAgentAttrs(
  type: NodeType,
  attrs: CrystalAttrs,
  node: { readonly id: string; readonly inlineReferences: boolean },
): CrystalAttrs {
  const painted = printAgentPaints(attrs, {
    type,
    nodeId: node.id,
    inlineReferences: node.inlineReferences,
  });
  return printAgentKeywords(withoutAgentDefaults(type, painted));
}
