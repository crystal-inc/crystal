// The contract, checked three ways.
//
// The contract holds the last state design and code AGREED on. Against it,
// the current design and the current code each either stayed or moved:
//
//   design stayed, code moved   → code-ahead:   the design follows the code
//   design moved,  code stayed  → design-ahead: the code must follow the design
//   both moved to the same value → agreed:      the contract advances
//   both moved, differently      → conflict:     a person decides
//
// Every difference names the literal that decides it, so "out of sync" is
// never a vague state: it is a list of attributes, each with a line of code.

import type { Contract } from './contract';
import type { DesignState } from './design';
import { LiteralIndex } from './anchor';
import { requireFormat } from './contractFormat';
import type { Frame, FrameNode } from './frame';
import type { Binding } from './derive';
import { cssHex } from './color';
import { constantAsToken } from './designTokens';
import { isLayoutAttr, layoutValue, measureLayout } from './layout';
import { elementsOf, relocated } from './elements';
import { notCarried, type NotCarried } from './look';
import { meeting, type Met } from './met';
import { radiusOf } from './radius';

export type { NotCarried };

export type Verdict =
  'ok' | 'code-ahead' | 'design-ahead' | 'agreed' | 'conflict' | 'missing';

export interface Item {
  verdict: Verdict;
  node: string;
  attr: string;
  base: string | number | undefined;
  design: string | number | undefined;
  code: string | number | undefined;
  /**
   * a size of a layer in an instance that only results from the component's
   * layout: no design states it, and no constant is that size
   */
  laidOut?: true;
  /** literal(s) that decide this attribute, where they are NOW */
  literals: Array<{
    file: string;
    line: number;
    col: number;
    raw: string;
    token?: string;
    relation: Binding['relation'];
  }>;
}

export interface TokenItem {
  verdict: Verdict;
  path: string;
  base: string;
  design: string | undefined;
  code: string | undefined;
  where: string;
}

/** Whether design and code say different things now, in an attribute or a token. */
export const differs = (x: Pick<Item | TokenItem, 'verdict'>): boolean =>
  x.verdict !== 'ok' && x.verdict !== 'agreed';

export interface Report {
  items: Item[];
  tokens: TokenItem[];
  /** the items that `differs`; tokens are asked one by one */
  violations: Item[];
  /**
   * What the design changed that is not compared, so neither an edit nor a task
   * comes of it. Design and code agree only when this is empty as well.
   */
  notCarried: NotCarried[];
  /**
   * What else the design changed and the page shows as well by now; each is an
   * `agreed` item too. `reagree` takes it over.
   */
  met: Met;
  /** where `frame` shows the layers of the contract: not where it did when some were taken out on both sides */
  nodes: Contract['nodes'];
  frame: Frame;
}

export function codeValue(
  n: FrameNode | undefined,
  tag: string,
  attr: string,
): string | number | undefined {
  if (!n) return undefined;
  switch (attr) {
    case 'fill': {
      const v = tag === 'Text' ? n.paint.color : n.paint.fill;
      return typeof v === 'string' ? (cssHex(v) ?? v) : undefined;
    }
    case 'radius':
      // a page says nothing of corners that are square
      return n.paint.radius === undefined ? 0 : radiusOf(n.paint.radius);
    case 'text':
      return n.text;
    case 'fontSize':
      return typeof n.paint.fontSize === 'number'
        ? n.paint.fontSize
        : undefined;
    case 'fontWeight':
      return typeof n.paint.fontWeight === 'number'
        ? n.paint.fontWeight
        : undefined;
    case 'w':
      return n.box.w;
    case 'h':
      return n.box.h;
  }
  return undefined;
}

/** What a frame shows for an attribute of a layer; undefined when it shows no such thing. */
export function shownIn(
  contract: Pick<Contract, 'nodes'>,
  frame: Frame,
): (node: string, attr: string) => string | number | undefined {
  const byKey = new Map(frame.nodes.map((n) => [n.key, n]));
  const layers = new Set(Object.values(contract.nodes).map((n) => n.frameKey));
  const layoutOf = (info: Contract['nodes'][string]) => {
    const parent = byKey.get(info.frameKey);
    const known = info.children?.map((key) => byKey.get(key));
    if (!parent || !known || known.some((n) => !n)) return null;
    // what came between or after them since is part of the row or column too
    const added = known.every((n) => n!.parent === info.frameKey);
    const boxes = added
      ? frame.nodes.filter(
          (n) =>
            n.parent === info.frameKey &&
            (known.includes(n) || !layers.has(n.key)),
        )
      : known;
    return measureLayout(
      parent.box,
      boxes.map((n) => n!.box),
    );
  };
  const layouts = new Map<string, ReturnType<typeof layoutOf>>();
  return (node, attr) => {
    const info = contract.nodes[node];
    if (!info) return undefined;
    if (!isLayoutAttr(attr))
      return codeValue(byKey.get(info.frameKey), info.tag, attr);
    if (!layouts.has(node)) layouts.set(node, layoutOf(info));
    const layout = layouts.get(node);
    return layout ? layoutValue(layout, attr) : undefined;
  };
}

/** Same colour, whatever its case; the same text; a size within half a pixel. */
export function same(
  a: string | number | undefined,
  b: string | number | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (typeof a === 'number' && typeof b === 'number')
    return Math.abs(a - b) < 0.5;
  const [x, y] = [String(a), String(b)];
  return x === y || (/^#/.test(x) && x.toLowerCase() === y.toLowerCase());
}

function verdict(base: unknown, design: unknown, code: unknown): Verdict {
  const b = base as string | number | undefined;
  const d = design as string | number | undefined;
  const c = code as string | number | undefined;
  if (c === undefined) return 'missing';
  const dMoved = d !== undefined && !same(d, b);
  const cMoved = !same(c, b);
  if (!dMoved && !cMoved) return 'ok';
  if (!dMoved) return 'code-ahead';
  if (!cMoved) return 'design-ahead';
  return same(d, c) ? 'agreed' : 'conflict';
}

/** Whether the design keeps a layer from being seen: itself, or by one it is in. */
function hiddenIn(
  contract: Contract,
  { layers = {} }: DesignState,
): (node: string) => boolean {
  const isHidden = (layer: string): boolean => {
    for (let at: string | undefined = layer; at; at = layers[at]?.in)
      if (layers[at]?.hidden) return true;
    return false;
  };
  return (node) => {
    const { master = node, instance } = contract.nodes[node] ?? {};
    return [master, ...(instance?.split('/') ?? [])].some(isHidden);
  };
}

/**
 * The three-way verdicts. `contract` is what was agreed, `design` what the
 * design claims now, `frame` what the code shows now, and `sources` the code
 * now (to say where each deciding literal is today).
 */
export function check(
  contract: Contract,
  design: DesignState,
  frame: Frame,
  sources: ReadonlyMap<string, string>,
): Report {
  requireFormat(contract);
  const index = new LiteralIndex(sources, contract);
  const nodes = relocated(contract, design, frame);
  const shown = shownIn({ nodes }, frame);
  const page = meeting(contract, nodes, design, frame, (node, attr) =>
    same(design.values.get(node)?.[attr], shown(node, attr)),
  );
  const changes = notCarried(contract, design, page);
  const elementOf = elementsOf(nodes, frame);
  const hidden = hiddenIn(contract, design);
  const boundTo = new Map<string, Binding[]>();
  for (const b of contract.bindings) {
    const at = `${b.node}|${b.attr}`;
    boundTo.set(at, [...(boundTo.get(at) ?? []), b]);
  }
  const items: Item[] = [];
  for (const [node, asserted] of Object.entries(contract.assertions)) {
    const info = nodes[node];
    // neither of them shows the layer
    if (!elementOf(node) && (!design.values.has(node) || hidden(node)))
      continue;
    for (const [attr, base] of Object.entries(asserted)) {
      // geometry of layers is the layout's business unless the design changed it
      const d = design.values.get(node)?.[attr];
      if (!info || attr in (page.met.values[node] ?? {})) continue;
      const c = shown(node, attr);
      const v = verdict(base, d, c);
      const bound = boundTo.get(`${node}|${attr}`) ?? [];
      // a space no constant decides is whatever the content leaves free, and
      // one that cannot be measured says nothing: only the design can move it
      if (
        isLayoutAttr(attr) &&
        (bound.length === 0 || c === undefined) &&
        (d === undefined || same(d, base))
      )
        continue;
      const literals = [];
      for (const b of bound) {
        const now = index.relocate(b.literal);
        literals.push({
          file: b.literal.file,
          line: now?.line ?? b.literal.line,
          col: now?.col ?? b.literal.col,
          raw: now ? now.raw : '(gone)',
          token: b.token,
          relation: b.relation,
        });
      }
      const laidOut =
        (attr === 'w' || attr === 'h') &&
        info.instance !== undefined &&
        info.instance !== node &&
        design.values.has(node) &&
        !bound.some((b) => b.relation.kind === 'equals');
      items.push({
        verdict: v,
        node,
        attr,
        base,
        design: d,
        code: c,
        ...(laidOut ? { laidOut } : {}),
        literals,
      });
    }
  }
  for (const { node, attr, base, now } of page.met.changes)
    items.push({
      verdict: 'agreed',
      node,
      attr,
      base,
      design: now,
      code: now,
      literals: [],
    });
  const tokens: TokenItem[] = [];
  for (const t of contract.tokens) {
    const now = index.relocate(t.literal);
    const codeVal = now ? constantAsToken(now, t.type) : undefined;
    const d = design.tokens.get(t.path);
    tokens.push({
      verdict: verdict(t.value, d, codeVal),
      path: t.path,
      base: t.value,
      design: d,
      code: codeVal,
      where: `${t.literal.file}:${now?.line ?? t.literal.line}`,
    });
  }
  return {
    items,
    tokens,
    violations: items.filter(differs),
    notCarried: changes,
    met: page.met,
    nodes,
    frame,
  };
}

export function formatReport(r: Report): string {
  const out: string[] = [];
  const groups: Verdict[] = [
    'conflict',
    'design-ahead',
    'code-ahead',
    'missing',
    'agreed',
  ];
  const titles: Record<Verdict, string> = {
    conflict: 'CONFLICT — design and code both changed, differently',
    'design-ahead': 'DESIGN AHEAD — the code has to follow',
    'code-ahead': 'CODE AHEAD — the design follows',
    missing: 'MISSING — the code no longer shows it',
    agreed: 'AGREED — both moved the same way',
    ok: 'ok',
  };
  const tokenMoves = r.tokens.filter((t) => t.verdict !== 'ok');
  if (tokenMoves.length) {
    out.push('tokens');
    for (const t of tokenMoves)
      out.push(
        `  [${t.verdict}] ${t.path}: agreed ${t.base}, design ${t.design ?? '—'}, code ${t.code ?? '—'}   ${t.where}`,
      );
  }
  for (const g of groups) {
    const rows = r.items.filter((i) => i.verdict === g);
    if (!rows.length) continue;
    out.push(`${titles[g]} (${rows.length})`);
    for (const i of rows) {
      const where =
        i.literals
          .map(
            (l) =>
              `${l.file}:${l.line}:${l.col} ${l.raw}${l.token ? ` {${l.token}}` : ''}`,
          )
          .join('; ') || 'no literal: decided by layout';
      out.push(
        `  ${i.node}.${i.attr}: agreed ${i.base}, design ${i.design ?? '—'}, code ${i.code ?? '—'}   ← ${where}`,
      );
    }
  }
  if (r.notCarried.length) {
    out.push(
      `NOT CARRIED — the design changed, and it is yours to bring into the code (${r.notCarried.length})`,
    );
    for (const { name, what, unseen } of r.notCarried)
      out.push(`  ${unseen ? '*' : ' '} ${name}: ${what}`);
    if (r.notCarried.some((n) => !n.unseen))
      out.push('  Each is gone from this list once the code shows the same.');
    if (r.notCarried.some((n) => n.unseen))
      out.push(
        '  * The page does not show whether the code has it. Once it has, link the design and the code again.',
      );
  }
  const okCount = r.items.filter((i) => i.verdict === 'ok').length;
  out.push(`${okCount}/${r.items.length} attributes in agreement`);
  return out.join('\n');
}
