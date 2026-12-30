// The literal override channel.
//
// A one-time source rewrite turns every VISUAL literal (as the probe found
// them) into a lookup with the original value as fallback. With no override
// the program is byte-for-byte the same program in behaviour; with one, the
// literal takes another value WITHOUT rebuilding or restarting anything:
//
//   JS / TS        24          → (globalThis.__crystalLit?.["L7"] ?? 24)
//   template       `24px`      → `${(globalThis.__crystalLit?.["L7"] ?? 24)}px`
//   JSX attribute  label="…"   → label={(globalThis.__crystalLit?.["L9"] ?? "…")}
//   markup copy    >Choose…<   → >{(globalThis.__crystalLit?.["L9"] ?? "Choose…")}<
//   CSS            48px        → var(--crystal-L3, 48px)
//   number in a JS string '12px 22px' → `${(…["L4"] ?? 12)}px 22px`
//
// Xcode Previews does the same for Swift (`__designTimeString(id, fallback)`);
// this is that idea generalized to a literal table any boundary can drive.
// Only the spelling of a lookup is per language; nothing is per framework.

import type { Literal, Region } from './literals';
import { withLivePrelude } from './live';
import { SiteIndex, type Site } from './sites';

const js = (id: string, fallback: string) =>
  `(globalThis.__crystalLit?.[${JSON.stringify(id)}] ?? ${fallback})`;

export interface Instrumented {
  files: Map<string, string>;
  /** literal id → channel id */
  channel: Map<string, string>;
  /** channel id → where the lookup lives, so an override is spelled for it */
  meta: Map<string, { region: Region; unit: string; kind: Literal['kind'] }>;
}

/**
 * A literal that can go on the channel WITHOUT first being probed by
 * rebuilding: a number or colour in the value of a CSS declaration. There
 * `var(--x, value)` is valid wherever the value was, so the rewrite cannot
 * change what the program is. Not in an at-rule prelude (`@media (min-width:
 * 768px)` takes no var()), and not in a selector (`50% {` in keyframes).
 */
export function channelSafe(l: Literal, text: string): boolean {
  if (l.region !== 'css' || l.kind === 'string' || isDocument(l.file))
    return false;
  const lineStart = text.lastIndexOf('\n', l.start - 1) + 1;
  let lineEnd = text.indexOf('\n', l.end);
  if (lineEnd < 0) lineEnd = text.length;
  const before = text.slice(lineStart, l.start);
  const after = text.slice(l.end, lineEnd);
  if (before.trimStart().startsWith('@')) return false;
  if (!before.includes(':')) return false;
  if (/\{/.test(after) && !/;/.test(after.split('{')[0] ?? '')) return false;
  if (isSass(l.file, text) && computedBySass(before)) return false;
  // inside a url(), an image-set() or a function name position: leave it
  if (/url\([^)]*$/.test(before)) return false;
  return true;
}

const isSass = (file: string, text: string) =>
  file.endsWith('.scss') ||
  (/\.(?:svelte|vue)$/.test(file) && /<style[^>]*\slang=["']scss/.test(text));

/** Functions Sass leaves to the browser, so a `var()` may stand in them. */
const BROWSER_FUNCTIONS =
  /^(?:calc|clamp|min|max|var|minmax|repeat|fit-content|translate\w*|scale\w*|rotate\w*|skew\w*|matrix\w*|perspective|blur|drop-shadow|cubic-bezier|steps|[\w-]*gradient)?$/;

/** Whether Sass itself computes with what follows `before`: it cannot with a `var()`. */
function computedBySass(before: string): boolean {
  if (/^\s*\$/.test(before)) return true;
  const open: string[] = [];
  for (const m of before.matchAll(/([\w.-]*)\(|\)/g)) {
    if (m[0] === ')') open.pop();
    else open.push(m[1]!);
  }
  return open.some((name) => !BROWSER_FUNCTIONS.test(name));
}

/** Files that run as JavaScript once the project is built; nothing else can hold a lookup. */
const RUNS_AS_CODE = /\.(?:[cm]?[jt]sx?|svelte|vue)$/;

/** The document shell is not app content: it is served as it is written. */
const isDocument = (file: string) => /\.html?$/.test(file);

/** Copy between the tags of a file whose markup takes `{expression}`. */
const isSvelteCopy = (l: Literal) =>
  l.region === 'markup' && l.quote === '' && l.file.endsWith('.svelte');

/**
 * A literal in code (JS, TS, JSX, a Svelte or Vue script) that can go on the
 * channel: the grammar says a value stands there. Not the name of a module, a
 * type, an object key, a directive (`'use client'`) or the text of a template;
 * not a file that only looks like code (`package.json`); not markup where
 * `{…}` is no expression (Vue, plain HTML). A program can still depend on a
 * value being written out, so a host always checks that the instrumented
 * program shows exactly what the original does, and narrows the channel when
 * it does not (see `CHANNEL_TIERS`).
 */
export function jsChannelSafe(
  l: Literal,
  text: string,
  sites = new SiteIndex(new Map([[l.file, text]])),
): boolean {
  if (l.region === 'css' || l.kind === 'symbol') return false;
  if (!RUNS_AS_CODE.test(l.file)) return false;
  if (isSvelteCopy(l)) return true;
  if (l.region === 'markup' || (l.kind === 'string' && l.quote === '`'))
    return false;
  return sites.of(l) !== null;
}

/**
 * How far the channel reaches, widest first. A host instruments at the first
 * tier whose program, with no override, shows exactly what the original shows.
 */
export const CHANNEL_TIERS = [
  {
    name: 'code',
    admits: (l: Literal, text: string, sites?: SiteIndex) =>
      channelSafe(l, text) || jsChannelSafe(l, text, sites),
  },
  {
    name: 'values',
    admits: (l: Literal, text: string, sites?: SiteIndex) =>
      channelSafe(l, text) ||
      (l.kind !== 'number' && jsChannelSafe(l, text, sites)),
  },
  {
    name: 'styles',
    admits: (l: Literal, text: string, _sites?: SiteIndex) =>
      channelSafe(l, text),
  },
] as const;

export function instrument(
  texts: Map<string, string>,
  literals: Literal[],
  sites = new SiteIndex(texts),
): Instrumented {
  const files = new Map<string, string>();
  const channel = new Map<string, string>();
  const meta: Instrumented['meta'] = new Map();
  literals.forEach((l, i) => {
    channel.set(l.id, `L${i}`);
    meta.set(`L${i}`, { region: l.region, unit: l.unit, kind: l.kind });
  });
  const byFile = new Map<string, Literal[]>();
  for (const l of literals)
    byFile.set(l.file, [...(byFile.get(l.file) ?? []), l]);
  for (const [file, lits] of byFile) {
    if (isDocument(file)) continue;
    const text = texts.get(file)!;
    const edits: Array<{ start: number; end: number; text: string }> = [];
    // numbers inside one string are rewritten together, as a template
    const inString = new Map<Site, Literal[]>();
    for (const l of lits) {
      const id = channel.get(l.id)!;
      if (l.region === 'css') {
        if (l.kind === 'string') continue;
        edits.push({
          start: l.start,
          end: l.end + l.unit.length,
          text: `var(--crystal-${id}, ${l.raw}${l.unit})`,
        });
        continue;
      }
      if (isSvelteCopy(l)) {
        edits.push({
          start: l.start,
          end: l.end,
          text: `{${js(id, JSON.stringify(l.value))}}`,
        });
        continue;
      }
      const site = l.kind === 'symbol' ? null : sites.of(l);
      if (!site) continue;
      const { form, start, end } = site;
      if (form === 'number') edits.push({ start, end, text: js(id, l.raw) });
      else if (form === 'template')
        edits.push({
          start: l.start,
          end: l.end,
          text: `\${${js(id, l.kind === 'number' ? l.raw : JSON.stringify(l.raw))}}`,
        });
      else if (form === 'jsx-text')
        edits.push({
          start: l.start,
          end: l.end,
          text: `{${js(id, JSON.stringify(l.value))}}`,
        });
      else if (l.kind === 'number')
        inString.set(site, [...(inString.get(site) ?? []), l]);
      else {
        // colour or string: the literal is the whole string
        const lookup = js(id, JSON.stringify(site.value));
        edits.push({
          start,
          end,
          text: form === 'jsx-attribute' ? `{${lookup}}` : lookup,
        });
      }
    }
    for (const [site, nums] of inString) {
      let out = '`';
      let at = site.start + 1;
      for (const l of nums.sort((a, b) => a.start - b.start)) {
        out +=
          text.slice(at, l.start) + '${' + js(channel.get(l.id)!, l.raw) + '}';
        at = l.end;
      }
      out += text.slice(at, site.end - 1) + '`';
      edits.push({
        start: site.start,
        end: site.end,
        text: site.form === 'jsx-attribute' ? `{${out}}` : out,
      });
    }
    let out = text;
    for (const e of edits.sort((a, b) => b.start - a.start))
      out = out.slice(0, e.start) + e.text + out.slice(e.end);
    files.set(file, out);
  }
  // the document of a web app carries the live prelude: the visible tab can
  // then be steered through its address (see live.ts)
  for (const [file, text] of texts)
    if (/(^|\/)index\.html?$/.test(file))
      files.set(file, withLivePrelude(text));
  return { files, channel, meta };
}
