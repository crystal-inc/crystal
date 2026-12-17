// A design as the canvas would draw it: every layer with an absolute box and
// resolved values, instances expanded into their component's layers with the
// instance's properties applied. This is what a running program is held to.

import { parse } from '@repo/crystal-format';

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
  radius?: number;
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
  tokens: Map<string, { type: string; value: string }>;
  text: string;
}

function hexOf(fill: unknown): string | undefined {
  if (typeof fill === 'string') return fill.toLowerCase();
  if (
    Array.isArray(fill) &&
    fill[0]?.paint?.type === 'solid' &&
    fill[0].visible !== false
  ) {
    const c = fill[0].paint.color;
    const h = (v: number) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0');
    return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
  }
  return undefined;
}

function textInfo(doc: unknown): {
  text: string;
  size?: number;
  weight?: number;
} {
  let text = '';
  let size: number | undefined;
  let weight: number | undefined;
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    const o = n as {
      type?: string;
      text?: string;
      marks?: Array<{ type: string; attrs?: { value?: unknown } }>;
      content?: unknown[];
    };
    if (o.type === 'text' && typeof o.text === 'string') {
      text += o.text;
      for (const m of o.marks ?? []) {
        if (m.type === 'fontSize' && typeof m.attrs?.value === 'number')
          size ??= m.attrs.value;
        if (m.type === 'fontWeight' && typeof m.attrs?.value === 'number')
          weight ??= m.attrs.value;
      }
    }
    o.content?.forEach(walk);
  };
  walk(doc);
  return { text, size, weight: weight ?? 400 };
}

export function designTree(source: string): DesignTree {
  const { doc } = parse(source, { mode: 'lenient' });
  const tokens = new Map<string, { type: string; value: string }>();
  for (const s of doc.tokenSets)
    for (const t of s.tokens) {
      const v = t.value as { source?: string };
      if (typeof v.source === 'string')
        tokens.set(t.path, { type: t.type, value: v.source });
    }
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
      else if (k === 'layout:gap') out.gap = m[1];
    }
    return out;
  };
  const resolvedFill = (a: Record<string, unknown>) => {
    const t = tokenRefs(a).fill;
    return t && tokens.has(t)
      ? tokens.get(t)!.value.toLowerCase()
      : hexOf(a.fill);
  };
  // a bound radius draws its token's value, whatever value is stored beside the binding
  const resolvedRadius = (a: Record<string, unknown>) => {
    const t = tokenRefs(a).radius;
    const bound = t && tokens.has(t) ? parseFloat(tokens.get(t)!.value) : NaN;
    return Number.isFinite(bound)
      ? bound
      : typeof a.radius === 'number'
        ? a.radius
        : undefined;
  };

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
      radius: resolvedRadius(a),
      parent,
      tokens: tokenRefs(a),
      ...(inst ? { instance: inst.instance, master: id } : {}),
    };
    if (n.text) {
      const t = textInfo(n.text);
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
      base.radius = resolvedRadius(va);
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
