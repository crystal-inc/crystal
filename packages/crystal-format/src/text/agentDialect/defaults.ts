import type { NodeType } from '@repo/engine/nodes';
import { defaultNodeName } from '../../model/attrs';
import { sameCanonical } from '../../model/canonical';
import type { CrystalAttrValue, CrystalAttrs } from '../../model/types';

/**
 * What decides an agent-dialect default: the node's type, the tag it is written with
 * (`ComponentSet`, `Variant`, … for frames) and the attributes it carries.
 */
export interface AgentDefaultContext {
  readonly type: NodeType;
  readonly tag: string;
  readonly attrs: CrystalAttrs;
}

/**
 * One attribute the agent dialect lets a writer leave out. `value` is what the omitted
 * attribute means for this node, or `undefined` when the entry does not apply to it.
 */
export interface AgentDefault {
  readonly attr: string;
  value(context: AgentDefaultContext): CrystalAttrValue | undefined;
}

/**
 * THE table of the agent dialect's omitted-attribute defaults. Parse fills an entry in when
 * the text leaves its attribute out (`withAgentDefaults`); the agent view leaves the
 * attribute out when the node holds exactly that value (`withoutAgentDefaults`). Both read
 * this one table, so a printed view always parses back to the node it was printed from.
 *
 * An entry may only state what v1 already means by the omission, or give a meaning to
 * syntax v1 never had: a valid v1 text must mean the same in the dialect.
 */
export const AGENT_DEFAULTS: readonly AgentDefault[] = [
  // The creation name of the node's type, the name v1 parse gives an unnamed node.
  { attr: 'name', value: ({ type, attrs }) => defaultNodeName(type, attrs) },
  // A `Path` written as SVG path data means SVG's paint: black fill when the text states
  // neither paint (read before the stroke entry below fills one in), and no stroke.
  {
    attr: 'fill',
    value: ({ type, attrs }) =>
      writtenAsPathData(type, attrs) && attrs.stroke === undefined
        ? '#000000'
        : undefined,
  },
  {
    attr: 'stroke',
    value: ({ type, attrs }) =>
      writtenAsPathData(type, attrs) ? [] : undefined,
  },
  // The tag is the marker: `<ComponentSet>` with no axes has none, `<Variant>` sits on no
  // axis coordinate. v1 reads either tag without its marker as a plain frame, so neither
  // entry changes what a v1 text means.
  {
    attr: 'axes',
    value: ({ tag }) => (tag === 'ComponentSet' ? [] : undefined),
  },
  { attr: 'variant', value: ({ tag }) => (tag === 'Variant' ? {} : undefined) },
];

function writtenAsPathData(type: NodeType, attrs: CrystalAttrs): boolean {
  return type === 'path' && attrs.d !== undefined;
}

/** Parse side: `attrs` with every applicable default the text left out filled in, in table order. */
export function withAgentDefaults(
  type: NodeType,
  tag: string,
  attrs: CrystalAttrs,
  table: readonly AgentDefault[] = AGENT_DEFAULTS,
): CrystalAttrs {
  let result: Record<string, CrystalAttrValue> | undefined;
  for (const entry of table) {
    const current = result ?? attrs;
    if (current[entry.attr] !== undefined) continue;
    const value = entry.value({ type, tag, attrs: current });
    if (value === undefined) continue;
    result ??= { ...attrs };
    result[entry.attr] = value;
  }
  return result ?? attrs;
}

/**
 * Print side: `attrs` without the attributes that equal their default. Exact or unchanged:
 * when filling the defaults back in would not reproduce `attrs` (an entry decided by an
 * attribute the view also leaves out), the attributes print as they are.
 */
export function withoutAgentDefaults(
  type: NodeType,
  tag: string,
  attrs: CrystalAttrs,
  table: readonly AgentDefault[] = AGENT_DEFAULTS,
): CrystalAttrs {
  let shown: Record<string, CrystalAttrValue> | undefined;
  for (const entry of table) {
    const value = attrs[entry.attr];
    if (value === undefined) continue;
    const fallback = entry.value({ type, tag, attrs });
    if (fallback === undefined || !sameCanonical(value, fallback)) continue;
    shown ??= { ...attrs };
    delete shown[entry.attr];
  }
  if (!shown) return attrs;
  const restored = withAgentDefaults(type, tag, shown, table);
  for (const entry of table) {
    if (!sameCanonical(restored[entry.attr], attrs[entry.attr])) return attrs;
  }
  return shown;
}
