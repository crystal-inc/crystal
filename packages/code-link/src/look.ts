// What a design says that is not compared with the code.
//
// A few attributes of a layer can be carried into the code, and those are
// checked against what the program shows. The rest of a design says things too:
// a border, a hidden layer, a row turned into a column. The contract remembers
// how they were when design and code agreed, so that a change of one is said
// instead of passing for agreement.

import {
  parse,
  type CrystalDocument,
  type CrystalNode,
} from '@repo/crystal-format';
import { drawnItems, drawnStroke, fillKind, textOf } from './designLayer';
import { radiusOf } from './radius';

/** A layer as it was agreed on; what it has nothing of is left out. */
export interface LayerLook {
  name: string;
  /** the layer it is in */
  in?: string;
  /** the layers in it, in their order */
  holds?: string[];
  /** `x y` in the layer it is in */
  at?: string;
  /** the row or column it is in puts it exactly there */
  flows?: true;
  /** `w h` in a component, `-` for one its content decides; other layers have theirs compared */
  size?: string;
  layout?: 'row' | 'column';
  /** the component it is an instance of */
  of?: string;
  /** what it is filled with, when that is something */
  fill?: string;
  rounded?: true;
  stroke?: string;
  opacity?: number;
  /** its shadows and blurs */
  effects?: string;
  rotation?: number;
  hidden?: true;
  font?: string;
  /** what differs between parts of its text */
  mixed?: string;
}

export type Looks = Readonly<Record<string, LayerLook>>;

/** A change of the design that nothing compares, so neither an edit nor a task comes of it. */
export interface NotCarried {
  /** the layer, a component's own layer included; absent for a token */
  node?: string;
  /** the token's path; absent for a layer */
  token?: string;
  /** the layer's name when it was agreed on (it may be gone now) or added, or the token's path */
  name: string;
  /** what changed, in plain words */
  what: string;
}

type Attrs = Record<string, unknown>;

const layoutOf = ({ layout }: Attrs) =>
  layout === 'row' || layout === 'column' ? layout : undefined;

/** Whether a layer is where the row or column it is in puts it. */
function flowsIn(doc: CrystalDocument, node: CrystalNode, parent: CrystalNode) {
  const { x, y, absolute } = node.attrs as Attrs;
  const { align, justify, wrap } = parent.attrs as Attrs;
  const layout = layoutOf(parent.attrs as Attrs);
  if (!layout || absolute) return false;
  // where an aligned or a wrapped one goes depends on the size of all of them
  if (align ?? justify ?? wrap) return true;
  const siblings = doc.childOrder.get(`node:${parent.id}`) ?? [];
  const { padding = 0, gap = 0 } = parent.attrs as Attrs;
  const [top, , , left] = (
    Array.isArray(padding) ? padding : [padding, 0, 0, padding]
  ).map(Number);
  const before = siblings
    .slice(0, siblings.indexOf(node.id))
    .map((id) => doc.nodes.get(id)!.attrs as Attrs)
    .filter((a) => a.visible !== false && !a.absolute)
    .at(-1);
  const along =
    before &&
    (layout === 'row'
      ? Number(before.x) + Number(before.w)
      : Number(before.y) + Number(before.h)) + Number(gap);
  const [wantX, wantY] =
    layout === 'row' ? [along ?? left, top] : [left, along ?? top];
  return Math.abs(Number(x) - wantX!) < 1 && Math.abs(Number(y) - wantY!) < 1;
}

const isSet = (node: CrystalNode | undefined) => node?.attrs.axes !== undefined;

/** Every layer of a design as it looks now. */
export function looksOf(doc: CrystalDocument): Record<string, LayerLook> {
  const parentOf = (node: CrystalNode | undefined) =>
    node?.parentId ? doc.nodes.get(node.parentId) : undefined;
  const inComponent = (node: CrystalNode) => {
    for (let p = parentOf(node); p; p = parentOf(p)) if (isSet(p)) return true;
    return false;
  };
  const out: Record<string, LayerLook> = {};
  for (const [id, node] of doc.nodes) {
    // the box around the variants of a component is no part of the design
    if (isSet(node)) continue;
    const a = node.attrs as Attrs;
    const parent = parentOf(node);
    // a page and a set of components hold what somebody put there on the canvas
    const inside = isSet(parent) ? undefined : parent;
    const holds = doc.childOrder.get(`node:${id}`) ?? [];
    const layout = layoutOf(a);
    const fill = fillKind(a.fill);
    const stroke = drawnStroke(a.stroke);
    const effects = drawnItems(a.effects);
    const text = node.text ? textOf(node.text) : undefined;
    const fixed = (value: unknown, sizing: unknown) =>
      sizing !== undefined && sizing !== 'fixed' ? '-' : Number(value);
    out[id] = {
      name: String((inside ? a : (parent?.attrs ?? a)).name ?? ''),
      ...(inside ? { in: inside.id, at: `${Number(a.x)} ${Number(a.y)}` } : {}),
      ...(inside && flowsIn(doc, node, inside) ? { flows: true as const } : {}),
      ...(holds.length > 0 ? { holds: [...holds] } : {}),
      ...(!text && inComponent(node)
        ? { size: `${fixed(a.w, a.sizeW)} ${fixed(a.h, a.sizeH)}` }
        : {}),
      ...(layout ? { layout } : {}),
      ...(a.of === undefined ? {} : { of: String(a.of) }),
      ...(fill !== 'nothing' ? { fill } : {}),
      ...(radiusOf(a.radius) ? { rounded: true as const } : {}),
      ...(stroke
        ? { stroke: JSON.stringify([stroke, a.strokeWidth ?? 1]) }
        : {}),
      ...(typeof a.opacity === 'number' && a.opacity !== 1
        ? { opacity: a.opacity }
        : {}),
      ...(effects.length ? { effects: JSON.stringify(effects) } : {}),
      ...(a.rotation ? { rotation: Number(a.rotation) } : {}),
      ...(a.visible === false ? { hidden: true as const } : {}),
      ...(text?.family ? { font: text.family } : {}),
      ...(text?.mixed.length ? { mixed: text.mixed.join(' and ') } : {}),
    };
  }
  return out;
}

/** Every layer of a design's text as it looks now. */
export const looksIn = (text: string) =>
  looksOf(parse(text, { mode: 'lenient' }).doc);

/** What changed on one layer, without what is compared with the code. */
function changesOf(was: LayerLook, is: LayerLook): string[] {
  // all else about it comes from the component, or did
  if (was.of && was.of !== is.of)
    return [
      is.of
        ? 'it shows another component now'
        : 'it is no instance of its component any more',
    ];
  const out: string[] = [];
  const fromTo = (what: string, a: unknown, b: unknown) =>
    out.push(`${what} changed from ${a} to ${b}`);
  if (was.hidden !== is.hidden)
    out.push(is.hidden ? 'the layer is hidden' : 'the layer is shown again');
  const [size, sizeNow] = [was.size?.split(' '), is.size?.split(' ')];
  ['the width', 'the height'].forEach((what, i) => {
    const [a, b] = [Number(size?.[i]), Number(sizeNow?.[i])];
    if (Math.abs(a - b) >= 0.5) fromTo(what, a, b);
  });
  // where a page or a component stands on the canvas is nobody's business here
  if (was.in && was.in !== is.in) out.push('it was moved into another layer');
  else if (was.at && is.at && !is.flows) {
    const [a, b] = [was.at, is.at].map((at) => at.split(' ').map(Number));
    if (a!.some((v, i) => Math.abs(v - b![i]!) >= 0.5))
      fromTo('its position', a!.join(', '), b!.join(', '));
  }
  if (was.layout !== is.layout)
    out.push(
      is.layout
        ? `its layers stand in a ${is.layout}${was.layout ? ` instead of a ${was.layout}` : ' now'}`
        : `its layers do not stand in a ${was.layout} any more`,
    );
  if (was.fill !== is.fill)
    out.push(
      !was.fill
        ? 'a fill was added'
        : is.fill
          ? `the fill is ${is.fill} now, not ${was.fill}`
          : 'the fill was removed',
    );
  if (was.rounded !== is.rounded)
    out.push(`the rounded corners were ${is.rounded ? 'added' : 'removed'}`);
  if (was.stroke !== is.stroke)
    out.push(
      `the border ${!was.stroke ? 'was added' : is.stroke ? 'changed' : 'was removed'}`,
    );
  if (was.opacity !== is.opacity)
    fromTo('the opacity', was.opacity ?? 1, is.opacity ?? 1);
  if (was.effects !== is.effects)
    out.push(
      `the shadow or blur ${!was.effects ? 'was added' : is.effects ? 'changed' : 'was removed'}`,
    );
  if (was.rotation !== is.rotation)
    fromTo('the rotation', was.rotation ?? 0, is.rotation ?? 0);
  if (was.font && is.font && was.font !== is.font)
    fromTo('the font', was.font, is.font);
  if (was.mixed !== is.mixed && is.mixed)
    out.push(`parts of the text have a ${is.mixed} of their own`);
  const both = (a: LayerLook, b: LayerLook) =>
    (a.holds ?? []).filter((id) => b.holds?.includes(id));
  if (String(both(was, is)) !== String(both(is, was)))
    out.push('its layers are in another order');
  return out;
}

/** What `now` says otherwise than the design did when it was agreed on. */
export function notCarried(agreed: Looks, now: Looks): NotCarried[] {
  const changed = Object.entries(agreed).flatMap(([node, was]) => {
    const is = now[node];
    const { name } = was;
    if (is) return changesOf(was, is).map((what) => ({ node, name, what }));
    // what is gone took everything in it along
    return was.in && !now[was.in]
      ? []
      : [{ node, name, what: 'the layer was deleted' }];
  });
  // of what is new, the outermost layers of the page and of its components; what
  // an instance leaves when it is detached is no addition
  const added = Object.entries(now).flatMap(([node, is]) => {
    const parent = is.in ? agreed[is.in] : undefined;
    return agreed[node] || !parent || parent.of
      ? []
      : [{ node, name: is.name, what: 'the layer was added' }];
  });
  return [...changed, ...added];
}
