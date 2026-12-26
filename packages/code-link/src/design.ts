// Reading what the DESIGN currently claims, with Crystal's own parser.
//
// Instances do not repeat their layers in the document; a layer inside one
// is the component's layer, with the instance's property values applied —
// exactly how the canvas resolves it.

import { parse } from '@repo/crystal-format';
import type { Contract } from './contract';
import { fillOf, textOf } from './designLayer';
import { tokenValues } from './designTokens';
import { instanceShowing } from './instance';
import { statedLayout } from './layout';
import { looksOf, tokenSetsOf, type Looks, type TokenSets } from './look';
import { radiusOf } from './radius';

type Attrs = Record<string, string | number>;

export interface DesignState {
  tokens: Map<string, string>;
  values: Map<string, Attrs>;
  /** how every layer looks, for what is not compared; absent: nothing is said of it */
  layers?: Looks;
  tokenSets?: TokenSets;
}

/** What a design (its .crystal text) claims about every node the contract knows. */
export function designState(text: string, contract: Contract): DesignState {
  const parsed = parse(text, { mode: 'lenient' });
  const doc = parsed.doc;
  const known = tokenValues(doc);
  const tokens = new Map([...known].map(([path, t]) => [path, t.value]));
  const raw = new Map<string, Attrs>();
  for (const [id, n] of doc.nodes) {
    const a: Attrs = {};
    const attrs = n.attrs as Record<string, unknown>;
    if (typeof attrs.w === 'number') a.w = attrs.w;
    if (typeof attrs.h === 'number') a.h = attrs.h;
    const fill = fillOf(attrs.fill);
    if (fill) a.fill = fill;
    // no radius is a square corner, and nothing else can be meant by it
    const radius = attrs.radius === undefined ? 0 : radiusOf(attrs.radius);
    if (radius !== undefined) a.radius = radius;
    Object.assign(a, statedLayout(attrs, known));
    if (n.text) {
      const { text, size, weight } = textOf(n.text);
      a.text = text;
      if (size) a.fontSize = size;
      if (weight) a.fontWeight = weight;
    }
    // a bound attribute shows its token's value, as the canvas would; what a
    // token that takes computing comes to is not known here, so no claim is made
    const bind = attrs.bind as Record<string, { source?: string }> | undefined;
    const fillTok = bind?.['fill:fill:paint']?.source?.match(/^\{(.+)\}$/)?.[1];
    const boundFill = fillTok ? known.get(fillTok) : undefined;
    const drawn = boundFill?.plain && fillOf(attrs.fill, boundFill.value);
    if (drawn) a.fill = drawn;
    else if (boundFill) delete a.fill;
    const radTok = bind?.['cornerRadius:all']?.source?.match(/^\{(.+)\}$/)?.[1];
    const boundRadius = radTok ? known.get(radTok) : undefined;
    if (boundRadius?.plain) a.radius = parseFloat(boundRadius.value);
    else if (boundRadius) delete a.radius;
    raw.set(id, a);
    if (attrs.props && typeof attrs.props === 'object')
      raw.set(`${id}#props`, attrs.props as Attrs);
  }
  const propRefOf = new Map<string, string>();
  for (const [id, n] of doc.nodes) {
    const refs = (n.attrs as Record<string, unknown>).propRefs as
      { characters?: string } | undefined;
    if (refs?.characters) propRefOf.set(id, refs.characters);
  }
  // resolve every contract node to the design value it currently has
  const values = new Map<string, Attrs>();
  for (const [id, info] of Object.entries(contract.nodes)) {
    if (info.master && info.instance) {
      // the component's layer speaks for this one only while an instance shows
      // it; else its own values would pass for new ones of what is gone
      const instance = instanceShowing(doc, id, info);
      const m = raw.get(info.master);
      if (!instance || !m) continue;
      const v = { ...m };
      const prop = propRefOf.get(info.master);
      const props = raw.get(`${instance.id}#props`) as
        Record<string, string> | undefined;
      if (prop && props?.[prop] !== undefined) v.text = props[prop];
      if (id === info.instance) {
        // the instance's own box is the instance's
        const own = raw.get(instance.id);
        if (own?.w !== undefined) v.w = own.w;
        if (own?.h !== undefined) v.h = own.h;
      } else {
        // a layer inside an instance is sized by the component's layout for
        // THIS instance's content ("Studio" is narrower than "Starter"); the
        // master's box is not a claim about it
        delete v.w;
        delete v.h;
      }
      values.set(id, v);
    } else {
      const v = raw.get(id);
      if (v) values.set(id, v);
    }
  }
  return {
    tokens,
    values,
    layers: looksOf(doc),
    tokenSets: tokenSetsOf(doc),
  };
}
