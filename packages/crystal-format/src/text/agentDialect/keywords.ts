import type { CrystalAttrValue, CrystalAttrs } from '../../model/types';

/**
 * Whole-value keywords of the agent dialect, as in SVG: `fill="none"` and `stroke="none"`
 * are the empty paint list (`fill={[]}` / `stroke={[]}`). v1 refuses both spellings, so
 * reading them gives meaning to text that had none.
 */
const NONE = 'none';
const NONE_ATTRS: readonly string[] = ['fill', 'stroke'];

function emptyList(value: CrystalAttrValue | undefined): boolean {
  return Array.isArray(value) && value.length === 0;
}

/** Parse side: every keyword in `attrs` as the value it stands for. */
export function lowerAgentKeywords(attrs: CrystalAttrs): CrystalAttrs {
  let result: Record<string, CrystalAttrValue> | undefined;
  for (const attr of NONE_ATTRS) {
    if (attrs[attr] !== NONE) continue;
    result ??= { ...attrs };
    result[attr] = [];
  }
  return result ?? attrs;
}

/** Print side: every value that has a keyword spelled as that keyword. */
export function printAgentKeywords(attrs: CrystalAttrs): CrystalAttrs {
  let result: Record<string, CrystalAttrValue> | undefined;
  for (const attr of NONE_ATTRS) {
    if (!emptyList(attrs[attr])) continue;
    result ??= { ...attrs };
    result[attr] = NONE;
  }
  return result ?? attrs;
}

/** What an attribute accepts in the agent dialect, given what it accepts in v1. */
export function agentExpected(attr: string, expected: string): string {
  return NONE_ATTRS.includes(attr) ? `${expected} or "${NONE}"` : expected;
}
