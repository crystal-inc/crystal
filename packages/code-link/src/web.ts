// The web boundary as code a host runs in a page: what the browser engine
// holds about a document — resolved boxes and computed paint — read the same
// way whatever framework produced the document.
//
// Two pieces, both self-contained (they are serialized into the page):
// - `pageScript(...)` runs in the PAGE world before the page's own scripts:
//   it freezes the clock and hands the program its literal overrides;
// - `captureFrameInPage` runs afterwards (any world sharing the DOM) and
//   answers the frame once it has held still.

import type { Frame, FrameNode } from './frame';
import type { Instrumented } from './channel';

/** The instant every run starts at. Time is an input of the program. */
export const FROZEN_AT_MS = Date.UTC(2026, 0, 1, 12);

/**
 * The page-world script of one run: a frozen clock (`Date`, `performance.now`
 * and animation-frame timestamps stand still at `FROZEN_AT_MS`) and the
 * overrides, spelled per region — a JS table read by instrumented lookups,
 * CSS custom properties read by instrumented `var()`s.
 */
export function pageScript(
  meta: Instrumented['meta'],
  values: ReadonlyMap<string, string>,
): string {
  const js: Record<string, string | number> = {};
  const css: string[] = [];
  for (const [id, raw] of values) {
    const m = meta.get(id);
    if (!m) continue;
    if (m.region === 'css') css.push(`--crystal-${id}: ${raw}${m.unit};`);
    else js[id] = m.kind === 'number' ? Number(raw) : raw;
  }
  return `(() => {
  const T = ${FROZEN_AT_MS};
  const RealDate = Date;
  class FrozenDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [T])); }
    static now() { return T; }
  }
  globalThis.Date = FrozenDate;
  performance.now = () => 0;
  const raf = globalThis.requestAnimationFrame;
  if (raf) globalThis.requestAnimationFrame = (cb) => raf.call(globalThis, () => cb(0));
  globalThis.__crystalLit = ${JSON.stringify(js)};
  const css = ${JSON.stringify(css.length ? `:root { ${css.join(' ')} }` : '')};
  if (!css) return;
  const apply = () => {
    if (!document.documentElement) return false;
    const s = document.createElement('style');
    s.textContent = css;
    document.documentElement.appendChild(s);
    return true;
  };
  if (!apply()) new MutationObserver((_, o) => { if (apply()) o.disconnect(); }).observe(document, { childList: true });
})();`;
}

export interface CaptureArg {
  /** consecutive identical reads that make a frame settled */
  readonly still: number;
  /** most reads before giving up */
  readonly attempts: number;
}

/**
 * Reads the document until it holds still and answers its nodes. Animations
 * are pinned (finite ones at their end, endless ones at their start) before
 * every read, so an animated page shows the same frame on every run.
 * Self-contained: serialized into the page.
 */
export async function captureFrameInPage(
  arg: CaptureArg,
): Promise<{ nodes: FrameNode[]; settled: boolean }> {
  const q = (v: number) => Math.round(v * 64) / 64;
  const pin = () => {
    for (const a of document.getAnimations()) {
      const t = a.effect?.getComputedTiming();
      a.pause();
      a.currentTime =
        t && Number.isFinite(Number(t.endTime)) ? Number(t.endTime) : 0;
    }
  };
  const read = (): FrameNode[] => {
    const out: FrameNode[] = [];
    // the four corners as they are drawn: a share resolved against the box, all
    // of them shrunk together where two would overlap
    const radiusOf = (cs: CSSStyleDeclaration, box: DOMRect) => {
      const written = [
        cs.borderTopLeftRadius,
        cs.borderTopRightRadius,
        cs.borderBottomRightRadius,
        cs.borderBottomLeftRadius,
      ];
      if (written.some((v) => v.includes('('))) return written.join(' ');
      const px = (v: string, side: number) =>
        v.endsWith('%') ? (parseFloat(v) / 100) * side : parseFloat(v) || 0;
      const corners = written.map((v) => {
        const [x = '0', y = x] = v.split(' ');
        return [px(x, box.width), px(y, box.height)] as const;
      });
      const fit = Math.min(
        1,
        ...corners.map(([x, y], i) => {
          // the corner beside it: along the width for one, the height for the next
          const next = corners[(i + 1) % 4]!;
          const [side, both] =
            i % 2 === 0 ? [box.width, x + next[0]] : [box.height, y + next[1]];
          return both > side ? side / both : 1;
        }),
      );
      const all = corners.map(([x, y]) => [x * fit, y * fit] as const);
      const [first] = all[0]!;
      if (all.every((c) => c.every((v) => Math.abs(v - first) < 0.01)))
        return first;
      const short = (v: number) => String(Math.round(v * 100) / 100);
      return all
        .map(([x, y]) =>
          Math.abs(x - y) < 0.01 ? short(x) : `${short(x)}/${short(y)}`,
        )
        .join(' ');
    };
    // what a box is given, as far as the engine tells it from what came of it
    const SPACES = [
      ...['top', 'right', 'bottom', 'left'].map((side) => `padding-${side}`),
      'row-gap',
      'column-gap',
    ];
    const SIZES = [
      ...['', 'min-', 'max-'].flatMap((s) => [`${s}width`, `${s}height`]),
      'flex-basis',
      ...['top', 'right', 'bottom', 'left'].flatMap((s) => [`margin-${s}`, s]),
    ];
    const statedOf = (el: Element, cs: CSSStyleDeclaration) => {
      const stated: Record<string, string> = {};
      const styles = el.computedStyleMap?.();
      const put = (prop: string, value: unknown) => {
        const text = String(value ?? '');
        if (text && !/^(?:auto|none|normal|content|0(?:px|%)?)$/.test(text))
          stated[`css.${prop}`] = text;
      };
      if (styles)
        for (const prop of [...SPACES, ...SIZES]) put(prop, styles.get(prop));
      else for (const prop of SPACES) put(prop, cs.getPropertyValue?.(prop));
      for (const { name, value } of Array.from(el.attributes))
        if (
          /^(?:href|id|data-.+|aria-.+)$/.test(name) &&
          // where the code of an element stands moves with the code
          !/^data-(?:crystal|astro-source|inspector)/.test(name)
        )
          stated[`@${name}`] = value;
      return stated;
    };
    // nothing of the colour is left, whatever its colour space
    const transparent = (c: string) =>
      c === 'transparent' || /^rgba\(.*, 0\)$|\/ 0\)$/.test(c);
    const walk = (el: Element, parentKey: string | null, key: string) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      const r = el.getBoundingClientRect();
      const paint: Record<string, string | number> = {};
      if (!transparent(cs.backgroundColor)) paint.fill = cs.backgroundColor;
      const radius = radiusOf(cs, r);
      if (radius) paint.radius = radius;
      const bw = parseFloat(cs.borderTopWidth);
      if (bw > 0 && cs.borderTopStyle !== 'none') {
        paint.strokeWidth = bw;
        paint.stroke = cs.borderTopColor;
      }
      const [top, ...sides] = (['Top', 'Right', 'Bottom', 'Left'] as const).map(
        (side) =>
          parseFloat(cs[`border${side}Width`]) > 0 &&
          cs[`border${side}Style`] !== 'none'
            ? `${cs[`border${side}Width`]} ${cs[`border${side}Style`]} ${cs[`border${side}Color`]}`
            : '',
      );
      const uneven =
        sides.some((side) => side !== top) ||
        (top !== '' && cs.borderTopStyle !== 'solid');
      if (cs.opacity !== '1') paint.opacity = Number(cs.opacity);
      let text = '';
      for (const c of Array.from(el.childNodes))
        if (c.nodeType === 3)
          text += (c.textContent ?? '').replace(/\s+/g, ' ');
        else if (c.nodeName === 'BR') text += '\n';
      text = text
        .replace(/ *\n */g, '\n')
        .replace(/ +/g, ' ')
        .trim();
      if (text) {
        paint.color = cs.color;
        paint.fontSize = parseFloat(cs.fontSize);
        paint.fontWeight = Number(cs.fontWeight);
        paint.fontFamily = (cs.fontFamily.split(',')[0] ?? '')
          .replace(/["']/g, '')
          .trim();
        paint.lineHeight =
          cs.lineHeight === 'normal' ? 'auto' : parseFloat(cs.lineHeight);
      }
      const stated = statedOf(el, cs);
      const classes = Array.from(el.classList);
      out.push({
        key,
        parent: parentKey,
        role: el.tagName.toLowerCase(),
        box: {
          x: q(r.left + scrollX),
          y: q(r.top + scrollY),
          w: q(r.width),
          h: q(r.height),
        },
        paint,
        ...(text ? { text } : {}),
        ...(Object.keys(stated).length > 0 ? { stated } : {}),
        ...(uneven ? { border: 'uneven' as const } : {}),
        ...(classes.length > 0 ? { classes } : {}),
      });
      let i = 0;
      for (const child of Array.from(el.children)) {
        if (child.tagName === 'SCRIPT' || child.tagName === 'STYLE') continue;
        walk(child, key, `${key}/${child.tagName.toLowerCase()}${i++}`);
      }
    };
    walk(document.body, null, 'body');
    return out;
  };
  const frame = () => new Promise<void>((done) => setTimeout(done, 16));
  await document.fonts?.ready;
  let prev = '';
  let still = 0;
  let nodes: FrameNode[] = [];
  for (let i = 0; i < arg.attempts; i++) {
    pin();
    nodes = read();
    // a class alone shows nothing, and a page may turn one on and off for ever
    const sig = JSON.stringify(nodes, (name, value: unknown) =>
      name === 'classes' ? undefined : value,
    );
    still = sig === prev ? still + 1 : 0;
    if (still >= arg.still) return { nodes, settled: true };
    prev = sig;
    await frame();
  }
  return { nodes, settled: false };
}

/** The frame a capture answered, with the viewport it was taken at. */
export function webFrame(
  nodes: FrameNode[],
  viewport: Frame['viewport'],
): Frame {
  return { boundary: 'web', viewport, nodes };
}
