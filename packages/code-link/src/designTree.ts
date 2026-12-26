// A design as the canvas would draw it: every layer with an absolute box and
// resolved values, instances expanded into their component's layers with the
// instance's properties applied. This is what a running program is held to.

import { parse } from '@repo/crystal-format';
import { fillKind, fillOf, textOf } from './designLayer';
import { tokenValues, type TokenValue } from './designTokens';
import { bindKey, LAYOUT_ATTRS, statedLayout, type LayoutAttr } from './layout';
import { radiusOf } from './radius';

export interface DesignLayer {
  /** design node id; a layer inside an instance is `${instance}/${masterLayer}` */
  id: string;
  tag: 'Frame' | 'Text' | 'Instance' | 'Other';
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fill?: string;
  /** it is filled with nothing: not only with what is no colour */
  bare?: true;
  /** one number, or `"tl tr br bl"`; 0 where a frame states none */
  radius?: number | string;
  /** the gap and padding it states */
  layout: Partial<Record<LayoutAttr, number>>;
  text?: string;
  fontSize?: number;
  fontWeight?: number;
  instance?: string;
  master?: string;
  parent: string | null;
  /** token paths this layer's attributes are bound to */
  tokens: Record<string, string>;
}

export interface DesignTree {
  layers: DesignLayer[];
  tokens: Map<string, TokenValue>;
  text: string;
}

export function designTree(source: string): DesignTree {
  const { doc } = parse(source, { mode: 'lenient' });
  const tokens = tokenValues(doc);
  const order = (parent: string | null): string[] => [
    ...(doc.childOrder.get(
      parent === null ? `page:${doc.pages[0]?.id}` : `node:${parent}`,
    ) ?? []),
  ];
  const layers: DesignLayer[] = [];
  const attrsOf = (id: string) =>
    doc.nodes.get(id)!.attrs as Record<string, unknown>;
  const tokenRefs = (a: Record<string, unknown>) => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(
      (a.bind as Record<string, { source?: string }>) ?? {},
    )) {
      const m = v.source?.match(/^\{(.+)\}$/);
      if (!m?.[1]) continue;
      if (k.startsWith('fill:')) out.fill = m[1];
      else if (k.startsWith('cornerRadius')) out.radius = m[1];
      const attr = LAYOUT_ATTRS.find((x) => bindKey(x) === k);
      if (attr) out[attr] = m[1];
    }
    return out;
  };
  // a bound attribute draws its token's value, whatever value is stored beside
  // the binding; the stored one stands in for a token that takes computing
  const plainToken = (path: string | undefined) => {
    const t = path === undefined ? undefined : tokens.get(path);
    return t?.plain ? t.value : undefined;
  };
  const resolvedFill = (a: Record<string, unknown>) =>
    fillOf(a.fill, plainToken(tokenRefs(a).fill));
  const resolvedRadius = (a: Record<string, unknown>, isFrame: boolean) => {
    const bound = parseFloat(plainToken(tokenRefs(a).radius) ?? '');
    if (Number.isFinite(bound)) return bound;
    return a.radius === undefined && isFrame ? 0 : radiusOf(a.radius);
  };
  const isBare = (a: Record<string, unknown>) =>
    a.fill !== undefined &&
    fillKind(a.fill) === 'nothing' &&
    !tokenRefs(a).fill;

  const emit = (
    id: string,
    ox: number,
    oy: number,
    parent: string | null,
    inst?: {
      instance: string;
      props: Record<string, string>;
      propRefs: Map<string, string>;
    },
    layerId?: string,
  ) => {
    const n = doc.nodes.get(id)!;
    const a = attrsOf(id);
    const x = ox + (Number(a.x) || 0);
    const y = oy + (Number(a.y) || 0);
    const outId = layerId ?? id;
    const base: DesignLayer = {
      id: outId,
      tag:
        n.type === 'text'
          ? 'Text'
          : a.of
            ? 'Instance'
            : n.type === 'frame'
              ? 'Frame'
              : 'Other',
      name: String(a.name ?? ''),
      x,
      y,
      w: Number(a.w) || 0,
      h: Number(a.h) || 0,
      fill: resolvedFill(a),
      ...(isBare(a) ? { bare: true as const } : {}),
      radius: resolvedRadius(a, n.type === 'frame'),
      layout: statedLayout(a, tokens),
      parent,
      tokens: tokenRefs(a),
      ...(inst ? { instance: inst.instance, master: id } : {}),
    };
    if (n.text) {
      const t = textOf(n.text);
      base.text = t.text;
      base.fontSize = t.size;
      base.fontWeight = t.weight;
      const pid = inst?.propRefs.get(id);
      if (pid && inst?.props[pid] !== undefined) base.text = inst.props[pid];
    }
    if (a.of) {
      // expand: the instance is the variant's box, its layers are the variant's children
      const variant = String(a.of);
      const va = attrsOf(variant);
      const propRefs = new Map<string, string>();
      for (const m of doc.nodes.values()) {
        const r = (m.attrs as Record<string, unknown>).propRefs as
          { characters?: string } | undefined;
        if (r?.characters) propRefs.set(m.id, r.characters);
      }
      base.fill = resolvedFill(va);
      delete base.bare;
      if (isBare(va)) base.bare = true;
      base.radius = resolvedRadius(va, true);
      base.layout = statedLayout(va, tokens);
      base.tokens = tokenRefs(va);
      base.instance = outId;
      base.master = variant;
      layers.push(base);
      const props = (a.props as Record<string, string>) ?? {};
      for (const c of order(variant))
        emit(
          c,
          x,
          y,
          outId,
          { instance: outId, props, propRefs },
          `${outId}/${c}`,
        );
      return;
    }
    layers.push(base);
    for (const c of order(id))
      emit(c, x, y, outId, inst, inst ? `${inst.instance}/${c}` : undefined);
  };

  // the page's own content: everything that is not a component definition
  for (const root of order(null)) {
    const a = attrsOf(root);
    if (Array.isArray(a.axes) || (a.axes && typeof a.axes === 'object'))
      continue;
    emit(root, -(Number(a.x) || 0), -(Number(a.y) || 0), null);
  }
  return { layers, tokens, text: source };
}
