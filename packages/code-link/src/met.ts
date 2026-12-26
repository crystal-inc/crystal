// What a design changed that nothing compares, and that the page of the code
// shows as well by now.
//
// Most of what a design says is not carried, but some of it can be seen: a
// layer that is not there, an opacity, an even border, a font, a place. When
// both sides made the same change it is agreed on, and what comes after is held
// against that (`reagree`). Of the rest (an alignment, an order, a value of one
// instance) the page tells nothing: only linking again agrees on it.

import { cssHex } from './color';
import type { Contract } from './contract';
import type { DesignState } from './design';
import { elementsOf, labelsOf } from './elements';
import type { Frame, FrameNode } from './frame';
import type { LayerLook } from './look';

export interface Met {
  /** what was changed on both sides, for people */
  changes: Array<{
    node: string;
    attr: string;
    base: string | number;
    now: string | number;
  }>;
  /** how the layers are agreed to look now; null for one that is gone on both sides */
  layers: Record<string, LayerLook | null>;
  /** attributes that are compared from now on, or (undefined) are no more */
  values: Record<string, Record<string, string | number | undefined>>;
}

/** What a border comes to when it is one line of one colour all round. */
export const borderText = (width: unknown, color: unknown) => {
  const [w, hex] = [Number(width), cssHex(color)];
  return hex && w > 0 ? `${Math.round(w * 100) / 100} ${hex}` : undefined;
};

/** The part of a look that says in so many words what the attribute came to. */
const SAID_AS: Readonly<Record<string, keyof LayerLook>> = {
  visible: 'hidden',
  stroke: 'border',
  fontFamily: 'font',
  opacity: 'opacity',
  fill: 'fill',
  at: 'at',
};
/** Attributes that `check` compares as soon as both sides state them. */
const COMPARABLE = /^(?:fill|radius|fontSize|fontWeight|gap|padding\..*)$/;

/** What a look says of an attribute, for people. */
function saidOf(look: LayerLook, key: string): string | number {
  if (key === 'opacity') return look.opacity ?? 1;
  if (key === 'visible') return look.hidden ? 'hidden' : 'shown';
  const said = SAID_AS[key];
  return (
    (said && (look[said] as string)) ?? (look.details[key] ? 'set' : 'none')
  );
}

const lastOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** The nodes of the contract that only these layers showed. */
export const nodesOf = (
  nodes: Contract['nodes'],
  layers: ReadonlySet<string>,
): string[] =>
  Object.entries(nodes)
    .filter(([id, { instance = '', master = '' }]) =>
      [id, master, ...id.split('/'), ...instance.split('/')].some((layer) =>
        layers.has(layer),
      ),
    )
    .map(([id]) => id);

export function meeting(
  contract: Pick<Contract, 'layers'>,
  nodes: Contract['nodes'],
  design: DesignState,
  frame: Frame,
  /** whether both say the same of an attribute, or both nothing */
  same: (node: string, attr: string) => boolean,
) {
  const met: Met = { changes: [], layers: {}, values: {} };
  const now = design.layers ?? {};
  const elementOf = elementsOf(nodes, frame);
  const labels = labelsOf(nodes);
  const showing = (layer: string) =>
    Object.entries(nodes)
      .filter(
        ([id, { instance, master }]) =>
          id === layer ||
          master === layer ||
          (instance === id && lastOf(id) === layer),
      )
      .map(([id]) => id)
      .filter((id) => design.values.has(id));

  /** Whether the page shows what a layer is in: one that came up blank lacks every layer. */
  const isAround = (layer: string) => {
    const holder = showing(contract.layers[layer]?.in ?? '');
    return (holder.length > 0 ? holder : Object.keys(nodes)).some(
      (id) => elementOf(id) !== undefined,
    );
  };

  /** Whether the page shows the change as well; undefined: it cannot tell. */
  const alike = (
    layer: string,
    key: string,
    was: LayerLook,
    is: LayerLook,
  ): boolean | undefined => {
    const ids = showing(layer);
    if (ids.length === 0) return undefined;
    // one layer of a component speaks for every card, so all have to show it
    const each = (see: (element: FrameNode, id: string) => boolean) =>
      ids.every((id) => {
        const element = elementOf(id);
        return element !== undefined && see(element, id);
      });
    if (key === 'visible')
      return (
        isAround(layer) &&
        ids.every((id) => !elementOf(id) === (is.hidden === true))
      );
    if (COMPARABLE.test(key)) {
      const stated = ids.every((id) => key in design.values.get(id)!);
      const known = stated || (key === 'fill' && !is.fill);
      return known ? each((_, id) => same(id, key)) : undefined;
    }
    if (key === 'fontFamily')
      return is.font && is.font !== was.font && !is.mixed
        ? each(
            ({ paint }) =>
              String(paint.fontFamily).toLowerCase() === is.font!.toLowerCase(),
          )
        : undefined;
    // the element is that of the box around the text
    if (ids.some((id) => labels.has(id))) return undefined;
    if (key === 'opacity')
      return is.opacity === undefined && is.details.opacity
        ? undefined
        : each(
            ({ paint }) =>
              Math.abs(Number(paint.opacity ?? 1) - (is.opacity ?? 1)) < 0.005,
          );
    if (key === 'stroke') {
      const [before, border] = [was, is].map((l) =>
        l.details.stroke ? l.border : 'none',
      );
      // how it lies on the edge is all that changed, and CSS has one way only
      return border === undefined || border === before
        ? undefined
        : each(
            ({ paint, border: uneven }) =>
              !uneven &&
              (borderText(paint.strokeWidth, paint.stroke) ?? 'none') ===
                border,
          );
    }
    if (key === 'at') {
      const [parent, own] = [is.in, layer].map((id) =>
        id !== undefined && nodes[id] && !nodes[id].instance
          ? elementOf(id)?.box
          : undefined,
      );
      const [x, y] = (is.at ?? '').split(' ').map(Number);
      return parent && own && !Number.isNaN(x! + y!)
        ? Math.abs(own.x - parent.x - x!) < 0.5 &&
            Math.abs(own.y - parent.y - y!) < 0.5
        : undefined;
    }
    return undefined;
  };

  return {
    met,
    /** Whether the page shows a change of a layer as well; it is agreed on then. */
    changed(
      layer: string,
      key: string,
      was: LayerLook,
      is: LayerLook,
    ): boolean | undefined {
      const shows = alike(layer, key, was, is);
      if (!shows) return shows;
      const at = met.layers[layer] ?? { ...was, details: { ...was.details } };
      const details = { ...at.details };
      delete details[key];
      if (is.details[key] !== undefined) details[key] = is.details[key];
      const next = { ...at, details };
      const said = SAID_AS[key];
      if (said) {
        delete next[said];
        Object.assign(next, is[said] === undefined ? {} : { [said]: is[said] });
      }
      met.layers[layer] = next;
      met.changes.push({
        node: layer,
        attr: key,
        base: saidOf(was, key),
        now: saidOf(is, key),
      });
      if (COMPARABLE.test(key))
        for (const id of showing(layer))
          met.values[id] = {
            ...met.values[id],
            [key]: design.values.get(id)![key],
          };
      return true;
    },
    /** Whether the page has a deleted layer no more; nor what was in it, then. */
    deleted(layer: string): boolean | undefined {
      const gone = new Set([layer]);
      for (let size = 0; size !== gone.size;) {
        size = gone.size;
        for (const [id, look] of Object.entries(contract.layers))
          if (look.in && gone.has(look.in)) gone.add(id);
      }
      const dead = nodesOf(nodes, gone);
      // an instance that outlived its component shows layers of its own
      const detached = dead.some(
        (id) => nodes[id]!.instance === id && now[lastOf(id)],
      );
      if (dead.length === 0 || detached) return undefined;
      if (!isAround(layer) || dead.some((id) => elementOf(id))) return false;
      for (const id of gone) met.layers[id] = null;
      met.changes.push({
        node: layer,
        attr: 'layer',
        base: 'there',
        now: 'deleted',
      });
      return true;
    },
  };
}

export type Meeting = ReturnType<typeof meeting>;
