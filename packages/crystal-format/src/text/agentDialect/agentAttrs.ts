import type { NodeType } from '@repo/engine/nodes';
import type { CrystalAttrs } from '../../model/types';
import { withAgentDefaults, withoutAgentDefaults } from './defaults';
import { lowerAgentKeywords, printAgentKeywords } from './keywords';

/**
 * Parse side of the agent dialect for one node's written attributes: keywords lowered to
 * the values they stand for, then the omitted `AGENT_DEFAULTS` filled in. The result is v1
 * attributes; source reconciliation runs after inline references are lowered.
 */
export function readAgentAttrs(
  type: NodeType,
  attrs: CrystalAttrs,
): CrystalAttrs {
  return withAgentDefaults(type, lowerAgentKeywords(attrs));
}

/** Print side, the exact inverse of `readAgentAttrs`: defaults left out, keywords spelled. */
export function printAgentAttrs(
  type: NodeType,
  attrs: CrystalAttrs,
): CrystalAttrs {
  return printAgentKeywords(withoutAgentDefaults(type, attrs));
}
