// Reading what the DESIGN currently claims, with Crystal's own parser.
//
// Instances do not repeat their layers in the document; a layer inside one
// is the component's layer, with the instance's property values applied —
// exactly how the canvas resolves it.

import { parse } from '@repo/crystal-format';
import type { Contract } from './contract';
import { tokenValues } from './designTokens';
import { statedLayout } from './layout';
import { radiusOf } from './radius';

type Attrs = Record<string, string | number>;

export interface DesignState {
  tokens: Map<string, string>;
  values: Map<string, Attrs>;
}

function plainText(doc: unknown): string {
  let out = '';
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    const o = n as { type?: string; text?: string; content?: unknown[] };
    if (o.type === 'text' && typeof o.text === 'string') out += o.text;
    o.content?.forEach(walk);
  };
  walk(doc);
  return out;
}

function hexOf(fill: unknown): string | undefined {
  if (typeof fill === 'string') return fill.toLowerCase();
  if (Array.isArray(fill) && fill[0]?.paint?.type === 'solid') {
    const c = fill[0].paint.color;
    const h = (v: number) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0');
    return `#${h(c.r)}${h(c.g)}${h(c.b)}${c.a < 1 ? h(c.a) : ''}`;
  }
  return undefined;
}

function textStyle(doc: unknown): { size?: number; weight?: number } {
  const out: { size?: number; weight?: number } = {};
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    const o = n as {
      marks?: Array<{ type: string; attrs?: { value?: unknown } }>;
      content?: unknown[];
    };
    for (const m of o.marks ?? []) {
      if (m.type === 'fontSize' && typeof m.attrs?.value === 'number')
        out.size ??= m.attrs.value;
      if (m.type === 'fontWeight' && typeof m.attrs?.value === 'number')
        out.weight ??= m.attrs.value;
    }
    o.content?.forEach(walk);
  };
  walk(doc);
  return out;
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
    const fill = hexOf(attrs.fill);
    if (fill) a.fill = fill;
    const radius = radiusOf(attrs.radius);
    if (radius !== undefined) a.radius = radius;
    Object.assign(a, statedLayout(attrs, known));
    if (n.text) {
      a.text = plainText(n.text);
      const s = textStyle(n.text);
      if (s.size) a.fontSize = s.size;
      a.fontWeight = s.weight ?? 400;
    }
    // a bound attribute shows its token's value, as the canvas would; what a
    // token that takes computing comes to is not known here, so no claim is made
    const bind = attrs.bind as Record<string, { source?: string }> | undefined;
    const fillTok = bind?.['fill:fill:paint']?.source?.match(/^\{(.+)\}$/)?.[1];
    const boundFill = fillTok ? known.get(fillTok) : undefined;
    if (boundFill?.plain) a.fill = boundFill.value;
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
      const m = raw.get(info.master);
      if (!m) continue;
      const v = { ...m };
      const prop = propRefOf.get(info.master);
      const props = raw.get(`${info.instance}#props`) as
        Record<string, string> | undefined;
      if (prop && props?.[prop] !== undefined) v.text = props[prop];
      if (id === info.instance) {
        // the instance's own box is the instance's
        const own = raw.get(id);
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
  return { tokens, values };
}
