// The contract: what design and code last AGREED on, and how every design
// attribute is tied to the literal that decides it. Stored in the project as
// `.crystal/contract.json`, next to the code it describes.

import type { AgreedLines } from './anchor';
import {
  layoutChildren,
  MOST_ALSO_DECIDES,
  type Binding,
  type Derivation,
  type DesignNode,
} from './derive';
import {
  CONTRACT_VERSION,
  ContractFormatError,
  requireFormat,
} from './contractFormat';
import { emitCrystal } from './emit';
import { LAYOUT_ATTRS, layoutValue } from './layout';
import { renamed } from './details';
import { looksIn, type LayerLook, type Looks, type TokenSets } from './look';

export { CONTRACT_VERSION, ContractFormatError };

export interface Contract {
  version: typeof CONTRACT_VERSION;
  boundary: string;
  viewport: { w: number; h: number };
  /**
   * design node → where it is in the rendered output. A layer inside an
   * instance reads its design value from the component's layer (`master`)
   * with the instance's properties applied.
   */
  nodes: Record<
    string,
    {
      frameKey: string;
      tag: DesignNode['tag'];
      component?: string;
      instance?: string;
      master?: string;
      /** the frame keys of the boxes its gap and padding are measured between */
      children?: string[];
    }
  >;
  /** design attribute → the literal that determines it */
  bindings: Binding[];
  /**
   * The lines of the bound files as they were agreed on, as hashes: a literal is
   * found again by matching them to today's text. None of the text is here, so
   * the file can be committed whatever the sources hold.
   */
  lines: AgreedLines;
  tokens: Derivation['tokens'];
  components: Array<{
    id: string;
    name: string;
    instances: string[];
    source: string;
    props: string[];
  }>;
  /** what the design asserts, checked against every capture */
  assertions: Record<string, Record<string, string | number>>;
  /** how every layer looked, for what the design says that is not compared (`Report.notCarried`) */
  layers: Looks;
  /** the token sets of the design as they were, for the same: a file has others beside them */
  tokenSets: TokenSets;
  /** observables (`frameKey|property`) that move on their own, run to run */
  unstable: string[];
  unbound: Derivation['unbound'];
  /** where the design lives: the page of the file, and the code project it was read from */
  link?: { pageId: string; projectId: string };
  /** the live-channel tier (CHANNEL_TIERS) the project was mapped at; null or absent: no channel */
  channelTier?: string | null;
}

export function buildContract(
  der: Derivation,
  boundary: string,
  viewport: { w: number; h: number },
  /** the id its token set has in the design (`EmitOptions.tokenSet`) */
  tokenSetId = 'code',
): Contract {
  const nodes: Contract['nodes'] = {};
  const assertions: Contract['assertions'] = {};
  const compBySet = new Map(der.components.map((c) => [c.setId, c]));
  const walk = (
    d: DesignNode,
    ctx?: {
      set: string;
      instance: string;
      master: DesignNode;
      isRoot: boolean;
    },
  ) => {
    if (d.instanceOf && !ctx) {
      const comp = compBySet.get(d.instanceOf.set)!;
      ctx = {
        set: comp.setId,
        instance: d.id,
        master: comp.master,
        isRoot: true,
      };
    }
    nodes[d.id] = {
      frameKey: d.frameKey,
      tag: d.tag,
      ...(d.layout ? { children: layoutChildren(d) } : {}),
      ...(ctx
        ? {
            component: ctx.set,
            instance: ctx.instance,
            master: ctx.isRoot
              ? compBySet.get(ctx.set)!.variantId
              : ctx.master.id,
          }
        : {}),
    };
    const a: Record<string, string | number> = { w: d.w, h: d.h };
    if (d.attrs.fill !== undefined) a.fill = d.attrs.fill;
    if (d.attrs.radius !== undefined) a.radius = d.attrs.radius;
    if (d.text !== undefined) a.text = d.text;
    if (d.textStyle?.size) a.fontSize = d.textStyle.size;
    if (d.textStyle?.weight) a.fontWeight = d.textStyle.weight;
    for (const attr of d.layout ? LAYOUT_ATTRS : []) {
      const value = layoutValue(d.layout!, attr);
      // the space a text leaves free differs per instance, and only the
      // component's layer states it
      const stated = ctx?.master.layout;
      if (!stated || Math.abs(layoutValue(stated, attr) - value) < 0.5)
        a[attr] = value;
    }
    assertions[d.id] = a;
    d.children.forEach((c, i) => {
      const master = ctx?.master.children[i];
      walk(c, ctx && master ? { ...ctx, master, isRoot: false } : undefined);
    });
  };
  walk(der.root);
  return {
    version: CONTRACT_VERSION,
    boundary,
    viewport,
    nodes,
    bindings: der.bindings,
    lines: der.lines,
    tokens: der.tokens,
    components: der.components.map((c) => ({
      id: c.setId,
      name: c.name,
      instances: c.instances,
      source: c.source,
      props: c.propDefs.map((p) => p.id),
    })),
    assertions,
    ...looksIn(
      emitCrystal(der, {
        title: '',
        viewport,
        tokenSet: { id: tokenSetId, name: '' },
      }),
    ),
    unstable: der.unstable,
    unbound: der.unbound,
  };
}

/** A contract as its file holds it. Throws `ContractFormatError` on one of another version. */
export function readContract(text: string): Contract {
  let contract: unknown;
  try {
    contract = JSON.parse(text);
  } catch {
    throw new ContractFormatError(
      'The file that links this design to its code is damaged',
    );
  }
  requireFormat(contract);
  return contract as Contract;
}

/**
 * `kept`, whose constants also decide what the bindings left out of the
 * contract (`dropped`) say: nothing else in the contract remembers it.
 */
export function withoutBindings(
  kept: readonly Binding[],
  dropped: readonly Binding[],
): Binding[] {
  const lost = new Map<string, string[]>();
  for (const b of dropped)
    lost.set(b.literal.id, [
      ...(lost.get(b.literal.id) ?? []),
      `${b.node}.${b.attr}`,
    ]);
  return kept.map((b) => {
    const also = lost.get(b.literal.id);
    return also
      ? {
          ...b,
          literal: {
            ...b.literal,
            alsoDecides: [...(b.literal.alsoDecides ?? []), ...also].slice(
              0,
              MOST_ALSO_DECIDES,
            ),
          },
        }
      : b;
  });
}

/**
 * The same contract over a copy of its design whose layers have other ids — a
 * variant of a page (`idOf`: original layer id → the copy's, `undefined` when
 * the copy has no such layer). Every reference moves with the layer; a layer
 * the copy lacks leaves the contract, so its attributes are simply not held.
 */
export function retargetContract(
  contract: Contract,
  idOf: (id: string) => string | undefined,
): Contract {
  const keep = (id: string) => idOf(id) ?? id;
  const nodes: Contract['nodes'] = {};
  const assertions: Contract['assertions'] = {};
  for (const [id, node] of Object.entries(contract.nodes)) {
    // a layer inside an instance is read through its instance and master, so
    // it needs no id of its own in the copy — only both of those
    const inside =
      !idOf(id) &&
      node.instance &&
      node.master &&
      idOf(node.instance) &&
      idOf(node.master);
    const to = idOf(id) ?? (inside ? id : undefined);
    if (!to) continue;
    nodes[to] = {
      ...node,
      ...(node.component ? { component: keep(node.component) } : {}),
      ...(node.instance ? { instance: keep(node.instance) } : {}),
      ...(node.master ? { master: keep(node.master) } : {}),
    };
    if (contract.assertions[id]) assertions[to] = contract.assertions[id];
  }
  // a layer the copy lacks stays here under its old id: it was deleted there
  const layers: Record<string, LayerLook> = {};
  const masters = new Set(Object.values(nodes).map((n) => n.master));
  const outermost = (id: string): string => {
    const around = contract.layers[id]?.in;
    return around ? outermost(around) : id;
  };
  for (const [id, look] of Object.entries(contract.layers)) {
    // of the components, those the copy still shows
    const top = outermost(id);
    const shows = (layer: string) => masters.has(keep(layer));
    if (!contract.nodes[top] && !look.onPage && !shows(top))
      if (!look.set || !look.holds?.some(shows)) continue;
    layers[keep(id)] = {
      ...look,
      details: renamed(look.details, keep),
      ...(look.in ? { in: keep(look.in) } : {}),
      ...(look.of ? { of: keep(look.of) } : {}),
      ...(look.holds ? { holds: look.holds.map(keep) } : {}),
      ...(look.overrides
        ? {
            overrides: Object.fromEntries(
              Object.entries(look.overrides).map(([path, said]) => [
                path.split('/').map(keep).join('/'),
                { ...said, details: renamed(said.details, keep) },
              ]),
            ),
          }
        : {}),
    };
  }
  const moved = (id: string) =>
    nodes[id] ? id : idOf(id) && nodes[idOf(id)!] ? idOf(id)! : undefined;
  return {
    ...contract,
    nodes,
    assertions,
    layers,
    bindings: withoutBindings(
      contract.bindings.flatMap((b) =>
        moved(b.node) ? [{ ...b, node: moved(b.node)! }] : [],
      ),
      contract.bindings.filter((b) => !moved(b.node)),
    ),
    unbound: contract.unbound.flatMap((u) =>
      moved(u.node) ? [{ ...u, node: moved(u.node)! }] : [],
    ),
    components: contract.components.map((c) => ({
      ...c,
      id: keep(c.id),
      instances: c.instances.map(keep),
    })),
  };
}
