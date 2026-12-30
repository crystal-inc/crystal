// Design first: a design with no code yet, then "connect project".
//
// The design is the spec. Whatever writes the code (an agent, a developer)
// writes it in the stack the project chooses; the program is run and
// captured at its system boundary, and each design layer is found in what it
// shows — by text, colour and box, never by an id the code had to carry.
// Every design value the program does not show yet is reported, for the next
// round of work. Once none is left, the program is probed and the EXISTING
// design — the designer's own ids and token names — is bound to the literals
// that now decide it: the contract starts agreed.

import { cssHex } from './color';
import { CONTRACT_VERSION, withoutBindings, type Contract } from './contract';
import { same, shownIn } from './check';
import { layoutChildren, type Binding, type Derivation } from './derive';
import { isLayoutAttr } from './layout';
import { digest } from './details';
import { looksIn, type LayerLook } from './look';
import type { DesignLayer, DesignTree } from './designTree';
import type { Frame, FrameNode } from './frame';

export interface Unmet {
  readonly layer: string;
  readonly name: string;
  readonly attr: string;
  readonly design: string | number | undefined;
  readonly code: string | number | undefined;
}

export interface Match {
  /** design layer → the element the program shows for it */
  readonly byLayer: ReadonlyMap<string, FrameNode>;
  readonly unmet: readonly Unmet[];
  readonly matched: number;
  readonly total: number;
}

type Box = { x: number; y: number; w: number; h: number };

const hex = (v: unknown): string | undefined => cssHex(v) ?? undefined;

const iou = (a: Box, b: Box) => {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = ix * iy;
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
};

const center = (b: Box): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];
const distance = (a: Box, b: Box) =>
  Math.hypot(center(a)[0] - center(b)[0], center(a)[1] - center(b)[1]);

/**
 * Finds every design layer in what the running program shows, and what it shows
 * too differently to be connected. The tolerances are for finding a layer: what
 * they let pass is no agreement, `bindDesign` keeps it as a change of the design.
 */
export function matchDesign(tree: DesignTree, frame: Frame): Match {
  const root = tree.layers.find((l) => l.parent === null);
  if (!root || frame.nodes.length === 0)
    return {
      byLayer: new Map(),
      unmet: [],
      matched: 0,
      total: tree.layers.length,
    };
  // the design's root is the program's last (innermost) node of its size
  const rootNode =
    frame.nodes
      .filter(
        (n) =>
          Math.abs(n.box.w - root.w) <= 1 &&
          Math.abs(n.box.h - root.h) <= 1 &&
          (!root.fill || hex(n.paint.fill) === root.fill),
      )
      .at(-1) ??
    frame.nodes.filter((n) => Math.abs(n.box.w - root.w) <= 1).at(-1) ??
    frame.nodes[0]!;
  const ox = rootNode.box.x - root.x;
  const oy = rootNode.box.y - root.y;
  const placed = (l: DesignLayer): Box => ({
    x: l.x + ox,
    y: l.y + oy,
    w: l.w,
    h: l.h,
  });
  const byLayer = new Map<string, FrameNode>([[root.id, rootNode]]);
  const taken = new Set<string>([rootNode.key]);
  const unmet: Unmet[] = [];

  for (const l of tree.layers) {
    if (l === root) continue;
    const box = placed(l);
    let best: FrameNode | undefined;
    if (l.text !== undefined) {
      // text: the same copy, nearest to where the design puts it
      best = frame.nodes
        .filter((n) => n.text === l.text && !taken.has(`${n.key}#t`))
        .sort((a, b) => distance(a.box, box) - distance(b.box, box))[0];
      if (best) taken.add(`${best.key}#t`);
    } else {
      // a box: the element covering the same area, its colour as a tie-break
      best = frame.nodes
        .filter((n) => !taken.has(n.key))
        .map((n) => ({
          n,
          s:
            iou(box, n.box) +
            (l.fill && hex(n.paint.fill) === l.fill ? 0.5 : 0),
        }))
        .filter((x) => x.s > (l.fill ? 0.9 : 0.8))
        .sort((a, b) => b.s - a.s)[0]?.n;
      if (best) taken.add(best.key);
    }
    if (best) byLayer.set(l.id, best);
    else if (l.text !== undefined || l.fill)
      unmet.push({
        layer: l.id,
        name: l.name,
        attr: 'present',
        design: l.text ?? l.fill,
        code: undefined,
      });
  }

  for (const l of tree.layers) {
    const n = byLayer.get(l.id);
    if (!n) continue;
    const want = (
      attr: string,
      d: string | number | undefined,
      c: string | number | undefined,
      tol = 0,
    ) => {
      if (d === undefined) return;
      const ok =
        typeof d === 'number' && typeof c === 'number'
          ? Math.abs(d - c) <= tol
          : String(d).toLowerCase() === String(c ?? '').toLowerCase();
      if (!ok)
        unmet.push({ layer: l.id, name: l.name, attr, design: d, code: c });
    };
    const b = placed(l);
    if (l.text !== undefined) {
      want('text', l.text, n.text);
      want('color', l.fill, hex(n.paint.color));
      want('fontSize', l.fontSize, n.paint.fontSize as number);
      want('fontWeight', l.fontWeight, n.paint.fontWeight as number, 100);
      // a text box's size belongs to the font engine's metrics; its place does not
      want('x', Math.round(b.x), Math.round(n.box.x), 2);
    } else {
      want('fill', l.fill, hex(n.paint.fill));
      // square corners are found with any: they may be of a box nobody sees
      want('radius', l.radius || undefined, n.paint.radius as number, 0.5);
      want('x', b.x, n.box.x, 1);
      want('y', b.y, n.box.y, 1);
      want('w', b.w, n.box.w, 1);
      want('h', b.h, n.box.h, 1);
    }
  }
  return { byLayer, unmet, matched: byLayer.size, total: tree.layers.length };
}

export function formatUnmet(m: Match): string {
  if (!m.unmet.length) return `all ${m.matched} design layers are shown`;
  return [
    `${m.unmet.length} design value(s) the program does not show yet (${m.matched}/${m.total} layers found):`,
    ...m.unmet.map(
      (u) =>
        `- ${u.name || u.layer} ${u.attr}: design ${u.design}, program ${u.code ?? '(not found)'}`,
    ),
  ].join('\n');
}

/**
 * The brief for whoever writes the code (an agent). It states the design as
 * the contract the running program is checked against, and — after a round —
 * exactly what the program does not show yet.
 */
export function connectBrief(
  tree: DesignTree,
  stack: string,
  unmet: Match | null,
): string {
  return [
    `Implement this design as a working app. Stack: ${stack}.`,
    '',
    'The design is a contract the running app is checked against:',
    '- Every colour, size, radius, spacing and text in the design must come out exactly (CSS px = design units, origin at the top-left of the page).',
    "- Each token in <Tokens> is a named constant in one theme module, named after the token's last segment (color.accent → accent). Use it everywhere the design binds it.",
    '- Each ComponentSet is one component in code; its text properties (propDefs) are its props, named exactly like the prop ids; each Instance is one use of it with its props.',
    "- Use the design's auto layout (layout, gap, padding) as the platform's flow layout (flexbox on the web); do not position by absolute coordinates.",
    '',
    'The design (.crystal):',
    '```',
    tree.text.trim(),
    '```',
    ...(unmet && unmet.unmet.length
      ? [
          '',
          'The app was run and compared with the design. Fix exactly these and change nothing else:',
          formatUnmet(unmet),
        ]
      : []),
  ].join('\n');
}

/** How far a space may be from the one the design states and still be that one. */
const NEAR = 1;

/** Whether a box shows anything of itself. */
const isPainted = ({ paint, border }: FrameNode) =>
  paint.fill !== undefined || paint.stroke !== undefined || !!border;

/**
 * How far a text is from where the design has it along one axis. Two engines
 * give the same text boxes of other sizes: one that starts, ends or is centred
 * where the design's does is in its place.
 */
const drift = (moved: number, grown: number) =>
  [moved, moved + grown / 2, moved + grown].reduce((a, b) =>
    Math.abs(b) < Math.abs(a) ? b : a,
  );

/** The numbers of a look (`at`, `size`), moved; one that a token or its content decides stays. */
const movedBy = (said: string, by: readonly number[]) =>
  said
    .split(' ')
    .map((value, i) =>
      Math.abs(by[i]!) < 0.5 || Number.isNaN(Number(value))
        ? value
        : String(Math.round((Number(value) + by[i]!) * 64) / 64),
    )
    .join(' ');

/**
 * The looks of a design, with what its page shows otherwise as the page has it:
 * the place of a layer, the size of a box in a component, a fill the design
 * took away. The others are in `assertions`, or the match did not ask for them.
 */
function asShown(
  looks: Readonly<Record<string, LayerLook>>,
  { layers }: DesignTree,
  byLayer: Match['byLayer'],
): Record<string, LayerLook> {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const offset = (l: DesignLayer) => {
    const { box } = byLayer.get(l.id)!;
    return [box.x - l.x, box.y - l.y] as const;
  };
  const isInstance = (l: DesignLayer) => l.instance === l.id;
  /** a layer of a component is shown once in each of its instances */
  const uses = new Map<string, DesignLayer[]>();
  for (const l of layers) {
    if (!byLayer.has(l.id)) continue;
    // the place and size of an instance are its own, wherever it is
    const own = isInstance(l)
      ? l.id.slice(l.id.lastIndexOf('/') + 1)
      : (l.master ?? l.id);
    uses.set(own, [...(uses.get(own) ?? []), l]);
  }
  const out = { ...looks };
  for (const [own, shownAs] of uses) {
    const look = looks[own];
    if (!look) continue;
    // what one of them shows as the design has it is no change of the design
    const least = (by: Array<readonly number[]>) =>
      [0, 1].map((i) =>
        by.reduce(
          (a, b) => (Math.abs(b[i]!) < Math.abs(a) ? b[i]! : a),
          by[0]?.[i] ?? 0,
        ),
      );
    const grown = shownAs.map((l) => {
      const { box } = byLayer.get(l.id)!;
      return [box.w - l.w, box.h - l.h] as const;
    });
    const moved = shownAs.flatMap((l, n) => {
      let around = byId.get(l.parent ?? '');
      while (around && !byLayer.has(around.id))
        around = byId.get(around.parent ?? '');
      if (!around) return [];
      const [here, there] = [offset(l), offset(around)];
      return [
        [0, 1].map((i) => {
          const by = here[i]! - there[i]!;
          return l.text === undefined ? by : drift(by, grown[n]![i]!);
        }),
      ];
    });
    const isText = shownAs[0]!.text !== undefined;
    out[own] = {
      ...look,
      ...(look.at && !look.flows ? { at: movedBy(look.at, least(moved)) } : {}),
      ...(look.size && !isText
        ? { size: movedBy(look.size, least(grown)) }
        : {}),
    };
  }
  for (const l of layers) {
    const fill = l.bare ? byLayer.get(l.id)?.paint.fill : undefined;
    const own = l.master ?? l.id;
    const look = out[own];
    if (fill === undefined || !look) continue;
    out[own] = {
      ...look,
      fill: 'a colour',
      details: { ...look.details, fill: digest(fill) },
    };
  }
  return out;
}

/**
 * The contract of an existing design over a program that now shows it: the
 * designer's layer ids and token names, bound to the literals the probe found
 * deciding them (`derived` is the program's own derivation; only its bindings
 * are used, re-addressed to the design's layers). What is agreed on is what the
 * program shows: where the design says something else, that is its own change.
 */
export function bindDesign(
  tree: DesignTree,
  derived: Derivation,
  frame: Frame,
  viewport: { w: number; h: number },
  channelTier: string | null,
): Contract {
  const m = matchDesign(tree, frame);
  const derivedNodes = new Map<string, { frameKey: string; tag: string }>();
  const boxesIn = new Map<string, string[]>();
  const walk = (d: Derivation['root']) => {
    derivedNodes.set(d.id, { frameKey: d.frameKey, tag: d.tag });
    if (d.layout) boxesIn.set(d.frameKey, layoutChildren(d));
    d.children.forEach(walk);
  };
  walk(derived.root);
  const nodes: Contract['nodes'] = {};
  for (const l of tree.layers) {
    const n = m.byLayer.get(l.id);
    if (!n) continue;
    nodes[l.id] = {
      frameKey: n.key,
      tag: l.text !== undefined ? 'Text' : 'Frame',
      ...(l.instance ? { instance: l.instance, master: l.master } : {}),
      ...(boxesIn.has(n.key) ? { children: boxesIn.get(n.key)! } : {}),
    };
  }
  const shown = shownIn({ nodes }, frame);
  const assertions: Contract['assertions'] = {};
  for (const l of tree.layers) {
    const n = m.byLayer.get(l.id);
    if (!n) continue;
    const a: Record<string, string | number> = {};
    if (l.text !== undefined) {
      a.text = l.text;
      if (l.fontSize) a.fontSize = l.fontSize;
      if (l.fontWeight) a.fontWeight = l.fontWeight;
    } else if (!l.instance || l.id === l.instance) {
      a.w = l.w;
      a.h = l.h;
    }
    if (l.fill) a.fill = l.fill;
    // nobody sees the corners of a box that is not painted
    if (l.radius || (l.radius === 0 && (l.fill || isPainted(n))))
      a.radius = l.radius;
    for (const attr of Object.keys(a)) a[attr] = shown(l.id, attr) ?? a[attr]!;
    assertions[l.id] = a;
  }
  const decided = new Set(
    derived.bindings.map(
      (b) => `${derivedNodes.get(b.node)?.frameKey}|${b.attr}`,
    ),
  );
  for (const l of tree.layers)
    for (const [attr, value] of Object.entries(l.layout)) {
      const code = shown(l.id, attr);
      if (!assertions[l.id] || typeof code !== 'number') continue;
      // a space that is nearly the one of the design is that one. Any other is
      // what the boxes leave free, on the far sides even then, unless a constant
      // decides it
      const isMeant =
        Math.abs(code - value) <= NEAR &&
        !['padding.right', 'padding.bottom'].includes(attr);
      if (
        same(code, value) ||
        isMeant ||
        decided.has(`${nodes[l.id]!.frameKey}|${attr}`)
      )
        assertions[l.id]![attr] = code;
    }
  const layersByKey = new Map<string, DesignLayer[]>();
  for (const l of tree.layers) {
    const n = m.byLayer.get(l.id);
    if (n) layersByKey.set(n.key, [...(layersByKey.get(n.key) ?? []), l]);
  }
  const held: Binding[] = [];
  const dropped: Binding[] = [];
  for (const b of derived.bindings) {
    const d = derivedNodes.get(b.node);
    const candidates = (d && layersByKey.get(d.frameKey)) ?? [];
    const layer =
      candidates.find((l) => (d?.tag === 'Text') === (l.text !== undefined)) ??
      (b.attr === 'text' ? undefined : candidates[0]);
    const compared =
      !isLayoutAttr(b.attr) || assertions[layer?.id ?? '']?.[b.attr];
    if (layer && compared !== undefined)
      held.push({
        node: layer.id,
        attr: b.attr,
        literal: b.literal,
        relation: b.relation,
      });
    else dropped.push(b);
  }
  const bindings = withoutBindings(held, dropped);
  // the designer's token names, bound to the constants that now decide them
  const tokens: Contract['tokens'] = [];
  for (const [path, t] of tree.tokens) {
    // an expression is not a constant: following the code would replace it
    if (!t.plain) continue;
    const user = tree.layers.find((l) =>
      Object.values(l.tokens).includes(path),
    );
    const attr =
      user && Object.entries(user.tokens).find(([, p]) => p === path)?.[0];
    const b =
      user &&
      bindings.find(
        (x) =>
          x.node === user.id && x.attr === attr && x.relation.kind === 'equals',
      );
    if (!b) continue;
    // the constant as it is, before what is measured: that is rounded
    const constant = parseFloat(
      derived.tokens.find((x) => x.literal.id === b.literal.id)?.value ??
        String(shown(user.id, b.attr)),
    );
    const isSize = b.literal.kind === 'number' && Number.isFinite(constant);
    tokens.push({
      path,
      type: t.type as Contract['tokens'][number]['type'],
      value:
        isSize && constant !== parseFloat(t.value)
          ? t.value.replace(/^\s*-?[\d.]+/, String(constant))
          : t.value,
      literal: b.literal,
    });
    for (const x of bindings)
      if (x.literal.id === b.literal.id && x.relation.kind === 'equals')
        x.token = path;
  }
  // the page's own layers and those of the components on it, with the set that
  // holds them; an instance in a component is a layer of that one (`outer/inner`)
  const drawn = new Set(
    tree.layers.flatMap((l) => [
      l.id,
      l.id.slice(l.id.lastIndexOf('/') + 1),
      ...(l.master ? [l.master] : []),
    ]),
  );
  const looks = looksIn(tree.text);
  const layers = Object.fromEntries(
    Object.entries(looks.layers).filter(
      ([id, { set, holds }]) =>
        drawn.has(id) || (set && holds?.some((x) => drawn.has(x))),
    ),
  );
  return {
    version: CONTRACT_VERSION,
    boundary: frame.boundary,
    viewport,
    nodes,
    bindings,
    lines: derived.lines,
    tokens,
    components: [],
    assertions,
    layers: asShown(layers, tree, m.byLayer),
    tokenSets: looks.tokenSets,
    unstable: derived.unstable,
    unbound: [],
    channelTier,
  };
}
