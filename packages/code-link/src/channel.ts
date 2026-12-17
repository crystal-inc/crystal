// The literal override channel.
//
// A one-time source rewrite turns every VISUAL literal (as the probe found
// them) into a lookup with the original value as fallback. With no override
// the program is byte-for-byte the same program in behaviour; with one, the
// literal takes another value WITHOUT rebuilding or restarting anything:
//
//   JS / TS        24          → (globalThis.__crystalLit?.["L7"] ?? 24)
//   JSX attribute  label="…"   → label={(globalThis.__crystalLit?.["L9"] ?? "…")}
//   markup copy    >Choose…<   → >{(globalThis.__crystalLit?.["L9"] ?? "Choose…")}<
//   CSS            48px        → var(--crystal-L3, 48px)
//   number in a JS string '12px 22px' → `${(…["L4"] ?? 12)}px 22px`
//
// Xcode Previews does the same for Swift (`__designTimeString(id, fallback)`);
// this is that idea generalized to a literal table any boundary can drive.
// Only the spelling of a lookup is per language; nothing is per framework.

import { regionAt, type Literal, type Region } from './literals';
import { withLivePrelude } from './live';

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
  if (l.region !== 'css' || l.kind === 'string') return false;
  const lineStart = text.lastIndexOf('\n', l.start - 1) + 1;
  let lineEnd = text.indexOf('\n', l.end);
  if (lineEnd < 0) lineEnd = text.length;
  const before = text.slice(lineStart, l.start);
  const after = text.slice(l.end, lineEnd);
  if (before.trimStart().startsWith('@')) return false;
  if (!before.includes(':')) return false;
  if (/\{/.test(after) && !/;/.test(after.split('{')[0] ?? '')) return false;
  // inside a url(), an image-set() or a function name position: leave it
  if (/url\([^)]*$/.test(before)) return false;
  return true;
}

/**
 * A literal in code (JS, TS, JSX, Svelte script) that can probably go on the
 * channel: a value in an expression, not syntax that only looks like one.
 * Refused: module specifiers (`from './theme'`, `import()`, `require()`), a
 * directive (`'use client'`), a quoted object key, a template literal, and
 * markup copy where `{…}` is not an expression (Vue, plain HTML). It is a
 * heuristic — a number inside a regex literal still passes — so a host always
 * checks that the instrumented program shows exactly what the original does,
 * and narrows the channel when it does not (see `CHANNEL_TIERS`).
 */
export function jsChannelSafe(l: Literal, text: string): boolean {
  if (l.region === 'css' || l.kind === 'symbol') return false;
  if (l.region === 'markup' || (l.kind === 'string' && l.quote === ''))
    return /\.(svelte|jsx|tsx)$/.test(l.file);
  if (l.quote === '`') return false;
  const lineStart = text.lastIndexOf('\n', l.start - 1) + 1;
  const before = text.slice(lineStart, l.start).replace(/['"]$/, '');
  if (/\b(?:from|import|require)\s*\(?\s*$/.test(before)) return false;
  if (
    l.kind === 'string' &&
    /^\s*$/.test(before) &&
    /^['"]\s*;?\s*$/.test(text.slice(l.end, l.end + 2))
  )
    return false;
  const after = text.slice(l.end + (l.quote ? 1 : 0), l.end + 8);
  if (
    l.kind !== 'number' &&
    /^\s*:(?!:)/.test(after) &&
    !/\?[^:]*$/.test(before)
  )
    return false;
  if (/\b(?:type|interface)\b/.test(before)) return false;
  return true;
}

/**
 * How far the channel reaches, widest first. A host instruments at the first
 * tier whose program, with no override, shows exactly what the original shows.
 */
export const CHANNEL_TIERS = [
  {
    name: 'code',
    admits: (l: Literal, text: string) =>
      channelSafe(l, text) || jsChannelSafe(l, text),
  },
  {
    name: 'values',
    admits: (l: Literal, text: string) =>
      channelSafe(l, text) || (jsChannelSafe(l, text) && l.kind !== 'number'),
  },
  {
    name: 'styles',
    admits: (l: Literal, text: string) => channelSafe(l, text),
  },
] as const;

export function instrument(
  texts: Map<string, string>,
  literals: Literal[],
): Instrumented {
  const files = new Map<string, string>();
  const channel = new Map<string, string>();
  const meta: Instrumented['meta'] = new Map();
  literals.forEach((l, i) => {
    channel.set(l.id, `L${i}`);
    meta.set(`L${i}`, {
      region: regionAt(l.file, texts.get(l.file) ?? '', l.start),
      unit: l.unit,
      kind: l.kind,
    });
  });
  const byFile = new Map<string, Literal[]>();
  for (const l of literals)
    byFile.set(l.file, [...(byFile.get(l.file) ?? []), l]);
  for (const [file, lits] of byFile) {
    if (/\.html?$/.test(file)) continue; // the document shell is not app content
    const text = texts.get(file)!;
    const edits: Array<{ start: number; end: number; text: string }> = [];
    // numbers inside one JS string are rewritten together, as a template
    const inString = new Map<number, Literal[]>();
    for (const l of lits) {
      const id = channel.get(l.id)!;
      const region = regionAt(file, text, l.start);
      if (region === 'css') {
        if (l.kind === 'string') continue;
        edits.push({
          start: l.start,
          end: l.end + l.unit.length,
          text: `var(--crystal-${id}, ${l.raw}${l.unit})`,
        });
        continue;
      }
      const q = text[l.start - 1];
      const quoted = (q === '"' || q === "'" || q === '`') && text[l.end] === q;
      if (
        l.kind === 'number' &&
        !quoted &&
        text[l.start - 1] !== "'" &&
        !isInsideString(text, l.start)
      ) {
        edits.push({ start: l.start, end: l.end, text: js(id, l.raw) });
        continue;
      }
      if (l.kind === 'number') {
        const s = stringStart(text, l.start);
        if (s >= 0) inString.set(s, [...(inString.get(s) ?? []), l]);
        continue;
      }
      // colour or string: the literal is the whole string (or markup copy)
      if (
        region === 'markup' ||
        (l.quote === '' && /\.(jsx|tsx)$/.test(file))
      ) {
        edits.push({
          start: l.start,
          end: l.end,
          text: `{${js(id, JSON.stringify(l.value as string))}}`,
        });
        continue;
      }
      if (!quoted) continue;
      const jsxAttr =
        q === '"' &&
        text[l.start - 2] === '=' &&
        /\.(jsx|tsx)$/.test(file) &&
        /[\s/>]/.test(text[l.end + 1] ?? '');
      const value =
        l.kind === 'color'
          ? JSON.stringify(text.slice(l.start, l.end))
          : JSON.stringify(l.value as string);
      edits.push({
        start: l.start - 1,
        end: l.end + 1,
        text: jsxAttr ? `{${js(id, value)}}` : js(id, value),
      });
    }
    for (const [start, nums] of inString) {
      const quote = text[start] ?? "'";
      const end = text.indexOf(quote, start + 1);
      let out = '`';
      let at = start + 1;
      for (const l of nums.sort((a, b) => a.start - b.start)) {
        out +=
          text.slice(at, l.start).replace(/[`$\\]/g, '\\$&') +
          '${' +
          js(channel.get(l.id)!, l.raw) +
          '}';
        at = l.end;
      }
      out += text.slice(at, end).replace(/[`$\\]/g, '\\$&') + '`';
      edits.push({ start, end: end + 1, text: out });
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

function stringStart(text: string, pos: number): number {
  const line = text.lastIndexOf('\n', pos) + 1;
  for (let i = pos - 1; i >= line; i--)
    if (text[i] === "'" || text[i] === '"') return i;
  return -1;
}

function isInsideString(text: string, pos: number): boolean {
  const line = text.slice(text.lastIndexOf('\n', pos) + 1, pos);
  let q: string | null = null;
  for (const c of line) {
    if (q) {
      if (c === q) q = null;
    } else if (c === '"' || c === "'" || c === '`') q = c;
  }
  return q !== null;
}
