// Code → design: what the code changed, carried into the design document.
//
// A token the code changed changes in the design, so every layer bound to it
// follows at once. A property of a layer inside a component changes on the
// component (where the design states it), except a text the component takes
// as a property, which changes on that instance. Nothing the designer moved
// is touched: only `code-ahead` verdicts are carried.

import type { CrystalDocument, CrystalNode } from '@repo/crystal-format';
import type { Contract } from './contract';
import type { Report } from './check';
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

  for (const item of report.items) {
    if (item.verdict !== 'code-ahead' || item.code === undefined) continue;
    const binding = contract.bindings.find(
      (b) => b.node === item.node && b.attr === item.attr,
    );
    if (binding?.token && movedTokens.has(binding.token)) continue;
    const info = contract.nodes[item.node];
    if (!info) continue;
    // a card that is gone changes neither the component nor what took its place
    if (info.master && info.instance && !instanceShowing(doc, item.node, info))
      continue;
    const inInstance =
      info.instance !== undefined && info.instance !== item.node;
    const target = inInstance ? (info.master ?? item.node) : item.node;
    const node = nodes.get(target);
    if (!node) continue;
    const value = item.code;
    if (isLayoutAttr(item.attr)) {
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
        if (!inInstance) setAttrs(target, { [item.attr]: value });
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
      case 'text': {
        const prop = (node.attrs as Attrs).propRefs as
          { characters?: string } | undefined;
        if (inInstance && prop?.characters && info.instance) {
          const instance = nodes.get(info.instance);
          const props = {
            ...((instance?.attrs as Attrs | undefined)?.props as
              Record<string, unknown> | undefined),
            [prop.characters]: String(value),
          };
          setAttrs(info.instance, { props });
        } else if (node.text)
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
  }
  return { ...doc, nodes, tokenSets };
}
