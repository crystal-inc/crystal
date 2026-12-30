// From cause-and-effect to design.
//
// The provenance map says, for every constant in the source, exactly which
// visible properties it moves and by how much. Design structure is read off
// that evidence instead of being guessed from pixels:
//
// - a property whose value IS a literal is a direct binding — editing it on
//   the canvas means editing that literal;
// - a NAMED constant that binds design properties is a token;
// - sibling subtrees driven by the SAME literals are instances of one
//   component, and the literals that differ per sibling are its properties —
//   two cards that only look alike but are written twice stay two frames;
// - a literal that moves the i-th child of a row by i is that row's gap.
//
// Everything derived is recorded as a binding in the contract, so every
// attribute of the design can say which line of code it lives on.

import { colorHex, type Literal } from './literals';
import { agreedLines, LiteralIndex, type AgreedLines } from './anchor';
import { cssHex } from './color';
import {
  LAYOUT_ATTRS,
  laysOut,
  layoutValue,
  measureLayout,
  type Layout,
} from './layout';
import { radiusOf } from './radius';
import { constantAsToken } from './designTokens';
import { perturb, type ProvenanceMap, type Effect } from './probe';
import { isBox, staysRound, type FrameNode, type PaintValue } from './frame';
import { speaksFor } from './stated';
import { nameObservable } from './words';

export type Relation =
  { kind: 'equals' } | { kind: 'linear'; coefficient: number; offset: number };

export interface Binding {
  node: string;
  attr: string;
  literal: LiteralRef;
  relation: Relation;
  token?: string;
}

export interface LiteralRef {
  id: string;
  file: string;
  line: number;
  col: number;
  raw: string;
  unit: string;
  kind: Literal['kind'];
  /** the text it was read in (`textVersion`), which says what `line` and `ordinal` count in */
  seen: string;
  /** which literal of its line this is (0 = the first), names of a class list not counted */
  ordinal: number;
  /** the name it is written under on its line: it outlives a field added beside it */
  slot?: string;
  /**
   * What else it decides that no binding says: a colour made from it, a border,
   * a layer the design does not have. The design cannot say these moved too.
   * A few names: one is enough to know, and every reference repeats them.
   */
  alsoDecides?: string[];
}

/** How many names `alsoDecides` holds. */
export const MOST_ALSO_DECIDES = 3;

export interface DesignNode {
  id: string;
  name: string;
  tag: 'Frame' | 'Text' | 'Instance';
  frameKey: string;
  x: number;
  y: number;
  w: number;
  h: number;
  attrs: Record<string, PaintValue>;
  text?: string;
  textStyle?: { family?: string; size?: number; weight?: number };
  layout?: Layout;
  children: DesignNode[];
  instanceOf?: { set: string; variant: string; props: Record<string, string> };
}

export interface DerivedComponent {
  setId: string;
  variantId: string;
  name: string;
  master: DesignNode;
  propDefs: Array<{ id: string; name: string; defaultValue: string }>;
  /** relative design path in the master → prop id */
  textProps: Map<string, string>;
  instances: string[];
  /** literals shared by every instance — the component's own source */
  sharedLiterals: string[];
  source: string;
}

export interface Token {
  path: string;
  type: 'color' | 'dimension' | 'number' | 'fontWeight';
  value: string;
  literal: LiteralRef;
}

export interface Derivation {
  root: DesignNode;
  components: DerivedComponent[];
  tokens: Token[];
  bindings: Binding[];
  /** design attributes with no literal behind them (computed by layout, inherited, …) */
  unbound: Array<{ node: string; attr: string }>;
  /** observables that move on their own, run to run */
  unstable: string[];
  /** the lines of the texts the literal references were taken from */
  lines: AgreedLines;
}

/** Units that are a share of another size. */
const RELATIVE_UNITS = /^(?:%|vh|vw)$/;

const CSS_PROPERTIES = new Set(
  (
    'background color border borderRadius border-radius padding margin marginTop margin-top width height minHeight min-height gap ' +
    'fontSize font-size fontWeight font-weight fontFamily font-family display flexDirection flex-direction boxSizing box-sizing ' +
    'lineHeight line-height letterSpacing letter-spacing opacity top left right bottom ' +
    'minWidth min-width maxWidth max-width maxHeight max-height marginBottom margin-bottom marginLeft margin-left marginRight margin-right ' +
    'paddingTop padding-top paddingBottom padding-bottom paddingLeft padding-left paddingRight padding-right ' +
    'backgroundColor background-color borderColor border-color borderWidth border-width fontStyle font-style textAlign text-align ' +
    'zIndex z-index flex flexGrow flex-grow flexShrink flex-shrink inset transform x y size'
  ).split(' '),
);

function ref(l: Literal): LiteralRef {
  return {
    id: l.id,
    file: l.file,
    line: l.line,
    col: l.col,
    raw: l.raw,
    unit: l.unit,
    kind: l.kind,
    seen: '',
    ordinal: 0,
  };
}

/** What its line says before a literal; nothing when the line is cut before it. */
const textBefore = (l: Literal): string =>
  l.contextAt < l.context.length ? l.context.slice(0, l.contextAt) : '';

/**
 * The name the code gives this constant, if it gives one — the thing a
 * designer would call a token. Three spellings cover the C family and CSS:
 * a declaration (`let ink = Color(hex: 0x16141F)`, `const radius = 14`, with
 * or without a type), a custom property (`--accent: #5b3df5`), and a key that
 * opens its own line (`accent: '#5b3df5',` in a theme object). An argument
 * label or a style property (`size: 44`, `fontSize: 18`) names a PARAMETER,
 * not a constant, and is not a token.
 */
export function constantName(l: Literal): string | null {
  const before = textBefore(l);
  // the declared value itself, or a call around it — not a member of an
  // object or array literal (`const style = { fontSize: 18 }` names `style`, not 18)
  const decl =
    /\b(?:let|var|const|val|final|static)\s+(?:let\s+|var\s+)?([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=[^=;{}[\],]*$/.exec(
      before,
    );
  if (decl?.[1]) return decl[1];
  const custom = /--([\w-]+)\s*:\s*$/.exec(before);
  if (custom?.[1]) return custom[1];
  // a key of an object literal, opening its line or following `{` / `,` (a theme on one line)
  const key = /(?:^\s*|[{,]\s*)([A-Za-z_$][\w$]*)\s*:\s*['"`]?\s*$/.exec(
    before,
  )?.[1];
  if (key && !CSS_PROPERTIES.has(key)) return key;
  return null;
}

/** The field or argument a literal is written into (`name: 'Starter'` → name). */
export function fieldName(l: Literal): string | null {
  const before = textBefore(l);
  return /([A-Za-z_$][\w$]*)\s*[:=]\s*['"`]?\s*$/.exec(before)?.[1] ?? null;
}

/**
 * Hierarchy as it is SEEN. Some boundaries flatten what a program nests —
 * Core Animation hands SwiftUI's card and the text on it over as siblings —
 * so a node whose box lies inside an earlier-painted, filled box is moved
 * under the smallest such box. A node only ever moves deeper inside the tree
 * it came with, never out of it, so a boundary that already nests (the DOM)
 * is left as it was.
 */
function nestByPaint(nodes: FrameNode[]): Map<string, string | null> {
  const parent = new Map<string, string | null>(
    nodes.map((n) => [n.key, n.parent]),
  );
  const isUnder = (key: string, ancestor: string): boolean => {
    for (let k = parent.get(key); k; k = parent.get(k))
      if (k === ancestor) return true;
    return false;
  };
  const contains = (a: FrameNode, b: FrameNode) =>
    a.box.x <= b.box.x + 0.5 &&
    a.box.y <= b.box.y + 0.5 &&
    a.box.x + a.box.w >= b.box.x + b.box.w - 0.5 &&
    a.box.y + a.box.h >= b.box.y + b.box.h - 0.5 &&
    a.box.w * a.box.h > b.box.w * b.box.h;
  nodes.forEach((n, i) => {
    let best: FrameNode | null = null;
    for (const c of nodes.slice(0, i)) {
      if (c.paint.fill === undefined || !contains(c, n)) continue;
      const current = parent.get(n.key);
      // only deeper: the container must sit inside n's current parent
      if (!current || !isUnder(c.key, current)) continue;
      if (!best || c.box.w * c.box.h < best.box.w * best.box.h) best = c;
    }
    if (best) parent.set(n.key, best.key);
  });
  return parent;
}

function literalDelta(l: Literal): number {
  if (l.kind !== 'number') return NaN;
  // the nudged spelling may be hexadecimal (0x11) or carry a unit (1px)
  const next = perturb(l);
  return (
    (/^0[xX]/.test(next) ? Number(next) : parseFloat(next)) -
    (l.value as number)
  );
}

/**
 * `texts` are the program's sources; they name things (the component a set of
 * literals lives in). Without them the derivation still holds, names fall back.
 */
export function derive(
  map: ProvenanceMap,
  texts: ReadonlyMap<string, string> = new Map(),
): Derivation {
  const frame = map.baseline;
  const parentOf = nestByPaint(frame.nodes);
  const kids = new Map<string, FrameNode[]>();
  for (const n of frame.nodes) {
    const p = parentOf.get(n.key);
    if (p) kids.set(p, [...(kids.get(p) ?? []), n]);
  }

  // observable → literals that move it
  const sources = new Map<string, Array<{ lit: Literal; effect: Effect }>>();
  const litById = new Map(map.literals.map((l) => [l.id, l]));
  for (const [id, role] of map.roles) {
    if (role.kind !== 'visual') continue;
    for (const e of role.effects) {
      const arr = sources.get(e.obs) ?? [];
      arr.push({ lit: litById.get(id)!, effect: e });
      sources.set(e.obs, arr);
    }
  }

  // ---- design tree (collapse unpainted wrappers that coincide with their only child)
  const sameBox = (a: FrameNode, b: FrameNode) =>
    a.box.x === b.box.x &&
    a.box.y === b.box.y &&
    a.box.w === b.box.w &&
    a.box.h === b.box.h;
  const keyToId = new Map<string, string>();
  let counter = 0;
  const idFor = (n: FrameNode) => {
    const base =
      n.role +
      (n.text
        ? '-' +
          n.text
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .slice(0, 24)
            .replace(/-$/, '')
        : '');
    const id = `${base}-${++counter}`;
    keyToId.set(n.key, id);
    return id;
  };

  const build = (
    n: FrameNode,
    origin: { x: number; y: number },
  ): DesignNode => {
    let cur = n;
    // pass through bare wrappers
    for (;;) {
      const ch = kids.get(cur.key) ?? [];
      const only = ch.length === 1 ? ch[0] : undefined;
      if (
        only &&
        Object.keys(cur.paint).length === 0 &&
        !cur.text &&
        sameBox(cur, only)
      ) {
        keyToId.set(cur.key, '');
        cur = only;
      } else break;
    }
    const id = idFor(cur);
    const attrs: Record<string, PaintValue> = {};
    const fillHex = cssHex(cur.paint.fill);
    if (fillHex) attrs.fill = fillHex;
    const radius = radiusOf(cur.paint.radius);
    if (radius !== undefined) attrs.radius = radius;
    const node: DesignNode = {
      id,
      name: cur.text ? cur.text.slice(0, 40) : cur.role,
      tag: cur.text && !fillHex ? 'Text' : 'Frame',
      frameKey: cur.key,
      x: cur.box.x - origin.x,
      y: cur.box.y - origin.y,
      w: cur.box.w,
      h: cur.box.h,
      attrs,
      children: [],
    };
    const textStyle = cur.text
      ? {
          family: String(cur.paint.fontFamily),
          size: Number(cur.paint.fontSize),
          weight: Number(cur.paint.fontWeight),
        }
      : undefined;
    const textColor = cssHex(cur.paint.color);
    if (node.tag === 'Text') {
      node.text = cur.text;
      node.textStyle = textStyle;
      if (textColor) node.attrs.fill = textColor;
    } else if (cur.text) {
      // a painted box that also draws text: the text becomes its own layer
      const t: DesignNode = {
        id: `${id}-label`,
        name: cur.text.slice(0, 40),
        tag: 'Text',
        frameKey: cur.key,
        x: 0,
        y: 0,
        w: cur.box.w,
        h: cur.box.h,
        attrs: textColor ? { fill: textColor } : {},
        text: cur.text,
        textStyle,
        children: [],
      };
      node.children.push(t);
    }
    for (const c of kids.get(cur.key) ?? [])
      node.children.push(build(c, { x: cur.box.x, y: cur.box.y }));
    return node;
  };
  const body = frame.nodes.find((n) => n.parent === null)!;
  const root = build(body, { x: 0, y: 0 });
  root.name = 'Live view';

  // ---- bindings: every design attribute → the literal it equals or follows linearly
  const bindings: Binding[] = [];
  const unbound: Array<{ node: string; attr: string }> = [];
  const visit = (d: DesignNode, f: (d: DesignNode) => void) => {
    f(d);
    d.children.forEach((c) => visit(c, f));
  };
  const obsFor = (d: DesignNode, attr: string): string | null => {
    const isLabel = d.id.endsWith('-label');
    switch (attr) {
      case 'fill':
        return d.tag === 'Text' ? `${d.frameKey}|color` : `${d.frameKey}|fill`;
      case 'radius':
        return `${d.frameKey}|radius`;
      case 'fontSize':
      case 'fontWeight':
      case 'fontFamily':
        return `${d.frameKey}|${attr}`;
      case 'text':
        return `${d.frameKey}|text`;
      case 'w':
      case 'h':
        return isLabel ? null : `${d.frameKey}|${attr}`;
      default:
        return null;
    }
  };
  const observedValue = (
    d: DesignNode,
    attr: string,
  ): PaintValue | undefined => {
    if (attr === 'fill') return d.attrs.fill;
    if (attr === 'radius') return d.attrs.radius;
    if (attr === 'text') return d.text;
    if (attr === 'fontSize') return d.textStyle?.size;
    if (attr === 'fontWeight') return d.textStyle?.weight;
    if (attr === 'fontFamily') return d.textStyle?.family;
    if (attr === 'w') return d.w;
    if (attr === 'h') return d.h;
    return undefined;
  };

  const solve = (
    moving: ReadonlyArray<{ lit: Literal; effect: Effect }>,
    value: PaintValue | undefined,
  ): { lit: Literal; relation: Relation } | null => {
    // a share of something else is no size: it gives another one elsewhere
    const cands = moving.filter(({ lit }) => !RELATIVE_UNITS.test(lit.unit));
    if (cands.length < moving.length) return null;
    // exact value match wins: the literal IS this property
    for (const { lit } of cands) {
      if (lit.kind === 'color' && colorHex(lit) === value)
        return { lit, relation: { kind: 'equals' } };
      if (lit.kind === 'string' && lit.value === value)
        return { lit, relation: { kind: 'equals' } };
      if (lit.kind === 'number' && lit.value === value) {
        const e = cands.find((c) => c.lit === lit)!.effect;
        if (
          typeof e.after === 'number' &&
          typeof e.before === 'number' &&
          Math.abs(e.after - e.before - literalDelta(lit)) < 1e-6
        ) {
          return { lit, relation: { kind: 'equals' } };
        }
      }
    }
    // otherwise the only number that moves it, when it is a multiple of that
    // number (`1rem` drawn as 16). A property several numbers move, or one with
    // a part no number explains (a width made of its text, two paddings and a
    // gap), is computed: no single constant can be solved for it
    const [moved, ...others] = cands.filter(({ lit }) => lit.kind === 'number');
    if (!moved || others.length > 0) return null;
    const { lit, effect } = moved;
    if (typeof effect.before !== 'number' || typeof effect.after !== 'number')
      return null;
    const coefficient = (effect.after - effect.before) / literalDelta(lit);
    const offset = effect.before - coefficient * (lit.value as number);
    if (
      coefficient === 0 ||
      Math.abs(coefficient - Math.round(coefficient)) >= 1e-6 ||
      Math.abs(offset) >= 1e-6
    )
      return null;
    return { lit, relation: { kind: 'linear', coefficient, offset } };
  };

  visit(root, (d) => {
    for (const attr of [
      'fill',
      'radius',
      'text',
      'fontSize',
      'fontWeight',
      'fontFamily',
      'w',
    ]) {
      const value = observedValue(d, attr);
      if (value === undefined) continue;
      const obs = obsFor(d, attr);
      if (!obs) continue;
      const src = solve(sources.get(obs) ?? [], value);
      if (!src) {
        if (attr !== 'w') unbound.push({ node: d.id, attr });
        continue;
      }
      bindings.push({
        node: d.id,
        attr,
        literal: ref(src.lit),
        relation: src.relation,
      });
    }
  });

  // ---- auto layout read from geometry, confirmed by provenance
  const after = new Map<string, Map<string, PaintValue | undefined>>();
  for (const [id, role] of map.roles)
    if (role.kind === 'visual')
      after.set(id, new Map(role.effects.map((e) => [e.obs, e.after])));
  const boxOf = new Map(frame.nodes.map((n) => [n.key, n.box]));
  const EDGES = ['x', 'y', 'w', 'h'] as const;
  visit(root, (d) => {
    const keys = layoutChildren(d);
    const boxes = [d.frameKey, ...keys];
    /** What is measured when a literal has its other value (none: as it is). */
    const measured = (id?: string) => {
      const moved = id === undefined ? undefined : after.get(id);
      const [parent, ...children] = boxes.map((key) => {
        const box = { ...boxOf.get(key)! };
        for (const edge of EDGES) {
          const value = moved?.get(`${key}|${edge}`);
          if (typeof value === 'number') box[edge] = value;
        }
        return box;
      });
      return measureLayout(parent!, children);
    };
    const layout = measured();
    if (!layout) return;
    d.layout = layout;
    const moving = new Set(
      boxes.flatMap((key) =>
        EDGES.flatMap((edge) =>
          (sources.get(`${key}|${edge}`) ?? []).map(({ lit }) => lit),
        ),
      ),
    );
    const others = [...moving].map((lit) => [lit, measured(lit.id)] as const);
    for (const attr of LAYOUT_ATTRS) {
      const value = layoutValue(layout, attr);
      const hit = solve(
        others.flatMap(([lit, other]) => {
          const now = other && layoutValue(other, attr);
          return now === null || Math.abs(now - value) < 1e-6
            ? []
            : [
                {
                  lit,
                  effect: {
                    obs: `${d.frameKey}|${attr}`,
                    before: value,
                    after: now,
                  },
                },
              ];
        }),
        value,
      );
      if (hit)
        bindings.push({
          node: d.id,
          attr,
          literal: ref(hit.lit),
          relation: hit.relation,
        });
    }
  });

  // ---- components: siblings driven by the same literals
  const components: DerivedComponent[] = [];
  const shape = (d: DesignNode): string =>
    `${d.tag}(${d.children.map(shape).join(',')})`;
  const relPaths = (
    d: DesignNode,
    prefix = '',
  ): Array<[string, DesignNode]> => [
    [prefix, d],
    ...d.children.flatMap((c, i) => relPaths(c, `${prefix}/${i}`)),
  ];
  const bindingsOf = (id: string) => bindings.filter((b) => b.node === id);
  visit(root, (d) => {
    const groups = new Map<string, DesignNode[]>();
    for (const c of d.children)
      groups.set(shape(c), [...(groups.get(shape(c)) ?? []), c]);
    for (const group of groups.values()) {
      const lead = group[0];
      if (!lead || group.length < 2 || lead.children.length === 0) continue;
      // same shape: every instance has a node at every relative path of the lead
      const paths = group.map((g) => relPaths(g));
      const leadPaths = relPaths(lead);
      const shared = new Set<string>();
      const varying = new Map<string, string[]>(); // rel path → per-instance text
      let explained = true;
      leadPaths.forEach(([rel], p) => {
        const per = paths
          .map((ps) => ps[p]?.[1])
          .filter((n): n is DesignNode => n !== undefined);
        const litSets = per.map(
          (n) =>
            new Set(bindingsOf(n.id).map((b) => `${b.attr}=${b.literal.id}`)),
        );
        for (const s of litSets[0] ?? [])
          if (litSets.every((x) => x.has(s)))
            shared.add(s.slice(s.indexOf('=') + 1));
        const texts = per.map((n) => n.text ?? '');
        // a component states one value for all its instances; only texts are props
        if (per.some((n) => !sameLook(n, leadPaths[p]![1]))) explained = false;
        if (new Set(texts).size > 1) {
          // a varying text must come from a per-instance literal
          const own = per.every((n) =>
            bindingsOf(n.id).some(
              (b) => b.attr === 'text' && b.literal.kind === 'string',
            ),
          );
          if (!own) explained = false;
          varying.set(rel, texts);
        }
      });
      if (!explained || shared.size === 0) continue;
      const sharedLits = [...shared];
      const source =
        componentSourceName(
          sharedLits.map((id) => litById.get(id)!),
          texts,
        ) ?? lead.name;
      const setId = `component-${source.toLowerCase()}`;
      const variantId = `${setId}-default`;
      const textProps = new Map<string, string>();
      const propDefs: DerivedComponent['propDefs'] = [];
      for (const [rel, texts] of varying) {
        const masterNode = leadPaths.find(([r]) => r === rel)?.[1];
        if (!masterNode) continue;
        // the property is named after the field the varying literal is written into
        const textLit = bindingsOf(masterNode.id).find(
          (b) => b.attr === 'text',
        );
        const fromCode = textLit
          ? fieldName(litById.get(textLit.literal.id)!)
          : null;
        const pid =
          fromCode && !propDefs.some((p) => p.id === fromCode)
            ? fromCode
            : propNameFor(propDefs.length);
        textProps.set(rel, pid);
        propDefs.push({
          id: pid,
          name: pid.charAt(0).toUpperCase() + pid.slice(1),
          defaultValue: texts[0] ?? '',
        });
      }
      components.push({
        setId,
        variantId,
        name: source,
        master: lead,
        propDefs,
        textProps,
        instances: group.map((g) => g.id),
        sharedLiterals: sharedLits,
        source: sharedLits
          .map((id) => litById.get(id)!.file)
          .filter((f, i, a) => a.indexOf(f) === i)
          .join(', '),
      });
      group.forEach((g, i) => {
        g.name = `${source} ${i + 1}`;
        const props: Record<string, string> = {};
        for (const [rel, pid] of textProps)
          props[pid] = varying.get(rel)?.[i] ?? '';
        g.instanceOf = { set: setId, variant: variantId, props };
      });
    }
  });

  // ---- tokens: named constants that a design attribute is bound to
  const tokens: Token[] = [];
  const tokenByLiteral = new Map<string, string>();
  for (const b of bindings) {
    if (b.relation.kind !== 'equals' || tokenByLiteral.has(b.literal.id))
      continue;
    const lit = litById.get(b.literal.id)!;
    if (lit.kind === 'string') continue;
    const name = constantName(lit);
    if (!name) continue;
    // a plain number of a style sheet is no length there (`--lines: 3`)
    if (
      lit.region === 'css' &&
      lit.kind === 'number' &&
      lit.unit === '' &&
      lit.value !== 0 &&
      b.attr !== 'fontWeight'
    )
      continue;
    const kind =
      lit.kind === 'color'
        ? 'color'
        : b.attr === 'fontWeight'
          ? 'fontWeight'
          : 'dimension';
    const plain = `${kind === 'color' ? 'color' : kind === 'fontWeight' ? 'weight' : 'size'}.${name.replace(/^--/, '')}`;
    // two constants of one name (in two files) are two tokens
    let path = plain;
    for (let n = 2; tokens.some((t) => t.path === path); n++)
      path = `${plain}-${n}`;
    tokenByLiteral.set(lit.id, path);
    tokens.push({
      path,
      type: kind,
      value: constantAsToken(lit, kind),
      literal: ref(lit),
    });
  }
  for (const b of bindings) {
    const t = tokenByLiteral.get(b.literal.id);
    if (t && b.relation.kind === 'equals') b.token = t;
  }

  // what a bound literal decides beyond its bindings. Where one of them lays the
  // page out, boxes are left out: they follow from every value laid out in them
  const bound = new Map<string, Set<string>>();
  const drawnBy = new Map<string, DesignNode>();
  visit(root, (d) => drawnBy.set(d.id, d));
  for (const b of bindings) {
    const obs = obsFor(drawnBy.get(b.node)!, b.attr);
    bound.set(
      b.literal.id,
      (bound.get(b.literal.id) ?? new Set()).add(obs ?? ''),
    );
  }
  const nodeOf = new Map(frame.nodes.map((n) => [n.key, n]));
  /** Whether a radius moved only because the box, fully round, changed size. */
  const followsBox = (id: string, obs: string) => {
    const [key, prop] = obs.split('|');
    const node = nodeOf.get(key!);
    const moved = after.get(id);
    if (prop !== 'radius' || !node || !moved) return false;
    const at = (edge: string) => moved.get(`${key}|${edge}`);
    const { w, h } = node.box;
    return staysRound(node, {
      box: { ...node.box, w: Number(at('w') ?? w), h: Number(at('h') ?? h) },
      paint: { radius: at('radius') ?? node.paint.radius! },
    });
  };
  const boundAs = new Map<string, Array<{ key: string; attr: string }>>();
  for (const b of bindings)
    boundAs.set(b.literal.id, [
      ...(boundAs.get(b.literal.id) ?? []),
      { key: drawnBy.get(b.node)!.frameKey, attr: b.attr },
    ]);
  const alsoDecides = (id: string): string[] => {
    const role = map.roles.get(id);
    if (role?.kind !== 'visual') return [];
    const own = boundAs.get(id) ?? [];
    const relays = own.some((b) => laysOut(b.attr));
    const others = role.effects
      .map((e) => e.obs)
      .filter((obs) => {
        const at = obs.lastIndexOf('|');
        const [key, prop] = [obs.slice(0, at), obs.slice(at + 1)];
        return (
          prop !== 'lineHeight' &&
          !(relays && isBox(prop)) &&
          !bound.get(id)?.has(obs) &&
          !own.some((b) => speaksFor(nodeOf, b.key, b.attr, key, prop)) &&
          !followsBox(id, obs)
        );
      });
    // where a box came out says least of all, and one thing of a box is enough
    const boxesLast = (obs: string) =>
      Number(isBox(obs.slice(obs.lastIndexOf('|') + 1)));
    const byBox = new Map<string, string>();
    for (const obs of others.sort((a, b) => boxesLast(a) - boxesLast(b))) {
      const key = obs.slice(0, obs.lastIndexOf('|'));
      if (!byBox.has(key)) byBox.set(key, nameObservable(frame, obs));
    }
    return [...new Set(byBox.values())].slice(0, MOST_ALSO_DECIDES);
  };

  // every reference knows its place on its line, so editing a neighbour on the
  // same line (a theme written on one line) does not lose it
  const index = new LiteralIndex(texts);
  const placed = (r: LiteralRef): LiteralRef => {
    const also = alsoDecides(r.id);
    return {
      ...r,
      ...index.placeOf(litById.get(r.id)!),
      ...(also.length > 0 ? { alsoDecides: also } : {}),
    };
  };
  return {
    root,
    components,
    tokens: tokens.map((t) => ({ ...t, literal: placed(t.literal) })),
    bindings: bindings.map((b) => ({ ...b, literal: placed(b.literal) })),
    unbound,
    unstable: [...map.unstable],
    lines: agreedLines(
      bindings.map((b) => b.literal.file),
      texts,
    ),
  };
}

/** The layers whose boxes the layout of a layer is measured between. */
export function layoutChildren(d: DesignNode): string[] {
  return d.children
    .filter((c) => !c.id.endsWith('-label'))
    .map((c) => c.frameKey);
}

/** Whether two layers show the same but for their text and what it stretches. */
function sameLook(a: DesignNode, b: DesignNode): boolean {
  const look = (d: DesignNode) => {
    const [top, , , left] = d.layout?.padding ?? [];
    return [
      d.attrs.fill,
      d.attrs.radius,
      d.textStyle?.size,
      d.textStyle?.weight,
      d.textStyle?.family,
      d.layout?.dir,
      d.layout?.gap,
      top,
      left,
    ];
  };
  const other = look(b);
  return look(a).every((v, i) => {
    const w = other[i];
    if (typeof v !== 'number' || typeof w !== 'number') return v === w;
    // a value the capture lacks (NaN) is lacking in both
    return Object.is(v, w) || Math.abs(v - w) < 0.05;
  });
}

/** Name of the code unit the component's own literals live in: a function, or the file. */
function componentSourceName(
  lits: Literal[],
  texts: ReadonlyMap<string, string>,
): string | null {
  const files = [...new Set(lits.map((l) => l.file))];
  for (const f of files) {
    const base = f
      .split('/')
      .pop()!
      .replace(/\.[^.]+$/, '');
    if (/^[A-Z]/.test(base) && !/^(main|index|app)$/i.test(base)) return base;
  }
  return enclosingFunction(lits, texts) ?? null;
}

function enclosingFunction(
  lits: Literal[],
  texts: ReadonlyMap<string, string>,
): string | null {
  const counts = new Map<string, number>();
  for (const l of lits) {
    const text = texts.get(l.file);
    if (!text) continue;
    const before = text.slice(0, l.start);
    const all = [
      ...before.matchAll(
        /(?:\b(?:function|struct|class|func|fun|object)\s+([A-Z][\w$]*)|const\s+([A-Z][\w$]*)\s*=)/g,
      ),
    ];
    const last = all.at(-1);
    const name = last?.[1] ?? last?.[2];
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function propNameFor(i: number): string {
  const generic = ['title', 'value', 'detail', 'note'];
  return generic[i] ?? `text${i}`;
}

/**
 * The same derivation with every design id in a namespace, so it can join a
 * document that already has layers of its own. Ids are renamed everywhere at
 * once — layers, components and their variants, instances, bindings — so the
 * design and the contract built from it keep naming the same things.
 */
export function withIdPrefix(der: Derivation, prefix: string): Derivation {
  const rename = (id: string) => `${prefix}${id}`;
  const node = (d: DesignNode): DesignNode => ({
    ...d,
    id: rename(d.id),
    children: d.children.map(node),
    ...(d.instanceOf
      ? {
          instanceOf: {
            ...d.instanceOf,
            set: rename(d.instanceOf.set),
            variant: rename(d.instanceOf.variant),
          },
        }
      : {}),
  });
  return {
    root: node(der.root),
    components: der.components.map((c) => ({
      ...c,
      setId: rename(c.setId),
      variantId: rename(c.variantId),
      master: node(c.master),
      instances: c.instances.map(rename),
    })),
    tokens: der.tokens,
    bindings: der.bindings.map((b) => ({ ...b, node: rename(b.node) })),
    unbound: der.unbound.map((u) => ({ ...u, node: rename(u.node) })),
    unstable: der.unstable,
    lines: der.lines,
  };
}
