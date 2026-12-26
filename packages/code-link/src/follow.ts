// Code → design: what the code changed, carried into the design document.
//
// A token the code changed changes in the design, so every layer bound to it
// follows at once. What an instance shows belongs to its component, except the
// size of the instance and a text the component takes as a property. One layer
// of the design then speaks for all that show it, so it changes only when they
// all did, and the same way; a change of one card stays listed. Nothing the
// designer moved is touched: only `code-ahead` verdicts are carried.

import type { CrystalDocument, CrystalNode } from '@repo/crystal-format';
import type { Contract } from './contract';
import { same, shownIn, type Item, type Report } from './check';
import { instanceShowing } from './instance';
import { bindKey, isLayoutAttr, withLayoutValue } from './layout';
import { radiusAttr } from './radius';

type Attrs = Record<string, unknown>;
type TextJson = {
  type?: string;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: TextJson[];
};

function withMark(doc: TextJson, mark: string, value: number): TextJson {
  const walk = (n: TextJson): TextJson => ({
    ...n,
    ...(n.marks
      ? {
          marks: n.marks.map((m) =>
            m.type === mark ? { ...m, attrs: { ...m.attrs, value } } : m,
          ),
        }
      : {}),
    ...(n.content ? { content: n.content.map(walk) } : {}),
  });
  return walk(doc);
}

function withText(doc: TextJson, text: string): TextJson {
  // the text stays set as its first words were: their marks, their paragraph
  let first: TextJson = { type: 'text' };
  const find = (n: TextJson): boolean => {
    if (n.type === 'text') first = n;
    return n.type === 'text' || (n.content ?? []).some(find);
  };
  find(doc);
  const paragraph = doc.content?.[0] ?? { type: 'paragraph' };
  return {
    ...doc,
    content: [{ ...paragraph, content: [{ ...first, text }] }],
  };
}

/** The layer of a design that says what a layer of the contract shows. */
interface Owner {
  id: string;
  /** the property of that instance which is its text */
  prop?: string;
}

function ownerOf(
  doc: CrystalDocument,
  contract: Contract,
  { node, attr }: Pick<Item, 'node' | 'attr'>,
): Owner | undefined {
  const { instance, master } = contract.nodes[node] ?? {};
  if (!instance || !master) return { id: node };
  // `outer/inner` is an instance in the component that `outer` shows
  const own = instance.slice(instance.lastIndexOf('/') + 1);
  // a layer in an instance has the size the component's layout gives it there
  if (attr === 'w' || attr === 'h')
    return node === instance ? { id: own } : undefined;
  const refs = doc.nodes.get(master)?.attrs.propRefs as
    { characters?: string } | undefined;
  return attr === 'text' && refs?.characters
    ? { id: own, prop: refs.characters }
    : { id: master };
}

/** The design document with every `code-ahead` change of `report` carried in. */
export function designFollowsCode(
  doc: CrystalDocument,
  contract: Contract,
  report: Report,
): CrystalDocument {
  const nodes = new Map(doc.nodes);
  const edit = (id: string, change: (n: CrystalNode) => CrystalNode) => {
    const n = nodes.get(id);
    if (n) nodes.set(id, change(n));
  };
  const setAttrs = (id: string, patch: Attrs, unbind: string[] = []) =>
    edit(id, (n) => {
      const attrs = { ...(n.attrs as Attrs), ...patch };
      const bind = attrs.bind as Record<string, unknown> | undefined;
      if (bind && unbind.length) {
        const kept = Object.fromEntries(
          Object.entries(bind).filter(
            ([k]) => !unbind.some((u) => k.startsWith(u)),
          ),
        );
        if (Object.keys(kept).length) attrs.bind = kept;
        else delete attrs.bind;
      }
      return { ...n, attrs: attrs as CrystalNode['attrs'] };
    });

  // tokens first: a bound layer follows its token
  const movedTokens = new Map(
    report.tokens
      .filter((t) => t.verdict === 'code-ahead' && t.code !== undefined)
      .map((t) => [t.path, t.code!]),
  );
  const tokenSets = doc.tokenSets.map((set) => ({
    ...set,
    tokens: set.tokens.map((t) =>
      movedTokens.has(t.path)
        ? {
            ...t,
            value: {
              ...t.value,
              source: movedTokens.get(t.path)!,
            } as typeof t.value,
          }
        : t,
    ),
  }));

  /** By layer of the design and attribute: what the code shows wherever it speaks. */
  const shown = shownIn(contract, report.frame);
  const said = new Map<string, Array<string | number>>();
  const at = ({ id }: Owner, attr: string) => `${id}|${attr}`;
  for (const item of report.items) {
    const info = contract.nodes[item.node];
    const owner = ownerOf(doc, contract, item);
    const code = shown(item.node, item.attr);
    // a card that is gone changes neither the component nor what took its place
    if (!info || !owner || code === undefined) continue;
    if (info.master && info.instance && !instanceShowing(doc, item.node, info))
      continue;
    const key = at(owner, item.attr);
    said.set(key, [...(said.get(key) ?? []), code]);
  }

  for (const item of report.items) {
    if (item.verdict !== 'code-ahead' || item.code === undefined) continue;
    const binding = contract.bindings.find(
      (b) => b.node === item.node && b.attr === item.attr,
    );
    if (binding?.token && movedTokens.has(binding.token)) continue;
    const owner = ownerOf(doc, contract, item);
    const all = owner && said.get(at(owner, item.attr));
    if (!all?.every((code) => same(code, item.code))) continue;
    const { id: target, prop } = owner!;
    const node = nodes.get(target);
    if (!node) continue;
    const value = item.code;
    if (isLayoutAttr(item.attr)) {
      // the design took the row or column apart: there is nothing to space
      if (node.attrs.layout === undefined) continue;
      setAttrs(
        target,
        withLayoutValue(node.attrs as Attrs, item.attr, Number(value)),
        [bindKey(item.attr)],
      );
      continue;
    }
    switch (item.attr) {
      case 'fill':
        setAttrs(target, { fill: value }, ['fill:']);
        break;
      case 'radius':
        setAttrs(target, { radius: radiusAttr(value) }, ['cornerRadius']);
        break;
      case 'w':
      case 'h':
        setAttrs(target, { [item.attr]: value });
        break;
      case 'fontSize':
      case 'fontWeight':
        if (node.text)
          edit(target, (n) => ({
            ...n,
            text: withMark(
              n.text as TextJson,
              item.attr,
              Number(value),
            ) as CrystalNode['text'],
          }));
        break;
      case 'text':
        if (prop)
          setAttrs(target, {
            props: {
              ...((node.attrs as Attrs).props as Attrs | undefined),
              [prop]: String(value),
            },
          });
        else if (node.text)
          edit(target, (n) => ({
            ...n,
            text: withText(
              n.text as TextJson,
              String(value),
            ) as CrystalNode['text'],
          }));
        break;
    }
  }
  return { ...doc, nodes, tokenSets };
}
