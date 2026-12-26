// Which element of a page shows a layer of the contract.
//
// An element is known by its place among its siblings. A layer that was taken
// out on both sides moves the ones after it one place up, and each would be
// compared with its neighbour.

import type { Contract } from './contract';
import type { DesignState } from './design';
import type { Frame, FrameNode } from './frame';

type Nodes = Contract['nodes'];

/** The layers that are the text of a painted box: they have no element of their own. */
export function labelsOf(nodes: Nodes): ReadonlySet<string> {
  const all = Object.entries(nodes);
  const boxes = new Set(
    all.filter(([, n]) => n.tag !== 'Text').map(([, n]) => n.frameKey),
  );
  return new Set(
    all
      .filter(([, n]) => n.tag === 'Text' && boxes.has(n.frameKey))
      .map(([id]) => id),
  );
}

/** The element that shows a layer; none when the page does not show the layer. */
export function elementsOf(
  nodes: Nodes,
  frame: Frame,
): (node: string) => FrameNode | undefined {
  const byKey = new Map(frame.nodes.map((n) => [n.key, n]));
  const labels = labelsOf(nodes);
  return (node) => {
    const element = byKey.get(nodes[node]?.frameKey ?? '');
    return labels.has(node) && element?.text === undefined
      ? undefined
      : element;
  };
}

/** `parent`, and the place in it, of the element `parent/div2` or of one in it. */
function placeIn(parent: string, key: string) {
  if (!key.startsWith(`${parent}/`)) return null;
  const segment = key.slice(parent.length + 1).split('/', 1)[0]!;
  const [, tag, index] = /^(.*?)(\d+)$/.exec(segment) ?? [];
  return index === undefined
    ? null
    : { tag: tag!, index: Number(index), key: `${parent}/${segment}` };
}
const parentOf = (key: string) => key.slice(0, key.lastIndexOf('/'));

/**
 * The layers of the contract where the page has them now. They only move when
 * layers the design took out are missing in the page as well and the ones after
 * them show, one place up each, what they are known by: their text, or their
 * size where there is none.
 */
export function relocated(
  { nodes, assertions }: Pick<Contract, 'nodes' | 'assertions'>,
  design: DesignState,
  frame: Frame,
): Nodes {
  const gone = Object.keys(nodes).filter((id) => !design.values.has(id));
  const parents = [...new Set(gone.map((id) => parentOf(nodes[id]!.frameKey)))]
    // the outer ones first: what is in them moves along
    .sort((a, b) => a.length - b.length);
  let now = nodes;
  const byKey = new Map(frame.nodes.map((n) => [n.key, n]));
  for (const parent of parents) {
    const siblings = new Map<
      number,
      { key: string; tag: string; layers: string[] }
    >();
    for (const [id, { frameKey }] of Object.entries(now)) {
      const place = placeIn(parent, frameKey);
      if (!place) continue;
      const known = siblings.get(place.index) ?? { ...place, layers: [] };
      siblings.set(place.index, { ...known, layers: [...known.layers, id] });
    }
    const taken = [...siblings]
      .filter(([, { layers }]) => layers.every((id) => !design.values.has(id)))
      .map(([index]) => index);
    const shown = frame.nodes.flatMap((n) => placeIn(parent, n.key) ?? []);
    const last = Math.max(...siblings.keys());
    if (Math.max(-1, ...shown.map((p) => p.index)) !== last - taken.length)
      continue;
    const moves = new Map(
      [...siblings].flatMap(([index, { key, tag }]) => {
        const before = taken.filter((t) => t < index).length;
        // where one was taken out stands the next: nothing shows it any more
        if (taken.includes(index)) return [[key, `${parent}/-${tag}${index}`]];
        return before > 0 ? [[key, `${parent}/${tag}${index - before}`]] : [];
      }),
    );
    const move = (key: string) => {
      const from = placeIn(parent, key)?.key ?? '';
      const to = moves.get(from);
      return to === undefined ? key : to + key.slice(from.length);
    };
    const fits = [...siblings].every(([index, { key, layers }]) => {
      if (taken.includes(index) || !moves.has(key)) return true;
      const element = byKey.get(moves.get(key)!);
      const texts = layers.filter((id) => assertions[id]?.text !== undefined);
      if (!element || texts.length > 0)
        return (
          !!element &&
          texts.every((id) => {
            const text = byKey.get(move(now[id]!.frameKey))?.text;
            return (
              text !== undefined &&
              (text === assertions[id]!.text ||
                text === design.values.get(id)?.text)
            );
          })
        );
      return layers.some((id) => {
        const { w, h } = assertions[id] ?? {};
        return (
          now[id]!.frameKey === key &&
          Math.abs(Number(w) - element.box.w) < 0.5 &&
          Math.abs(Number(h) - element.box.h) < 0.5
        );
      });
    });
    if (!fits || moves.size === taken.length) continue;
    now = Object.fromEntries(
      Object.entries(now).map(([id, node]) => [
        id,
        {
          ...node,
          frameKey: move(node.frameKey),
          ...(node.children
            ? {
                children: node.children
                  .map(move)
                  .filter((key) => !key.startsWith(`${parent}/-`)),
              }
            : {}),
        },
      ]),
    );
  }
  return now;
}
