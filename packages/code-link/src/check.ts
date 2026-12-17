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
import type { Frame, FrameNode } from './frame';
import type { Binding } from './derive';
import { colorHex } from './literals';

export type Verdict =
  'ok' | 'code-ahead' | 'design-ahead' | 'agreed' | 'conflict' | 'missing';

export interface Item {
  verdict: Verdict;
  node: string;
  attr: string;
  base: string | number | undefined;
  design: string | number | undefined;
  code: string | number | undefined;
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

export interface Report {
  items: Item[];
  tokens: TokenItem[];
  violations: Item[];
  frame: Frame;
}

function rgbToHex(css: string): string {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(css);
  if (!m) return css;
  const h = (n: string) => Number(n).toString(16).padStart(2, '0');
  const a =
    m[4] !== undefined && Number(m[4]) < 1
      ? Math.round(Number(m[4]) * 255)
          .toString(16)
          .padStart(2, '0')
      : '';
  return `#${h(m[1] ?? '0')}${h(m[2] ?? '0')}${h(m[3] ?? '0')}${a}`;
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
      return typeof v === 'string' ? rgbToHex(v) : undefined;
    }
    case 'radius':
      return typeof n.paint.radius === 'number' ? n.paint.radius : undefined;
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

export function same(
  a: string | number | undefined,
  b: string | number | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (typeof a === 'number' && typeof b === 'number')
    return Math.abs(a - b) < 0.5;
  return String(a).toLowerCase() === String(b).toLowerCase();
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
  const index = new LiteralIndex(sources);
  const byKey = new Map(frame.nodes.map((n) => [n.key, n]));
  const items: Item[] = [];
  for (const [node, asserted] of Object.entries(contract.assertions)) {
    const info = contract.nodes[node];
    for (const [attr, base] of Object.entries(asserted)) {
      // geometry of layers is the layout's business unless the design changed it
      const d = design.values.get(node)?.[attr];
      if (!info) continue;
      const c = codeValue(byKey.get(info.frameKey), info.tag, attr);
      const v = verdict(base, d, c);
      const literals = [];
      for (const b of contract.bindings.filter(
        (x) => x.node === node && x.attr === attr,
      )) {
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
      items.push({
        verdict: v,
        node,
        attr,
        base,
        design: d,
        code: c,
        literals,
      });
    }
  }
  const tokens: TokenItem[] = [];
  for (const t of contract.tokens) {
    const now = index.relocate(t.literal);
    const codeVal = now
      ? t.type === 'color'
        ? colorHex(now.value as number)
        : t.type === 'fontWeight'
          ? String(now.value)
          : `${now.value}px`
      : undefined;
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
  const violations = items.filter(
    (i) => i.verdict !== 'ok' && i.verdict !== 'agreed',
  );
  return { items, tokens, violations, frame };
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
    missing: 'MISSING — the layer is no longer rendered',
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
  const okCount = r.items.filter((i) => i.verdict === 'ok').length;
  out.push(`${okCount}/${r.items.length} attributes in agreement`);
  return out.join('\n');
}
