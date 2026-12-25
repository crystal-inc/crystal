// Who else a constant of a style sheet is for.
//
// A change is tried on the page as it is. A rule for a menu that is closed, a
// button under the pointer or a narrow window reads the same constant and is
// not on it. Such rules do not stop a change; they are named, so that a person
// sees them before it is written.

import type { Frame, FrameNode } from './frame';
import type { Literal } from './literals';

interface Rule {
  /** its selectors, those of the rules around it included */
  selectors: string[];
  /** the conditions it stands under: `@media (max-width: 600px)` */
  under: string[];
  line: number;
  /** its body */
  start: number;
  end: number;
}

/** Most entries of one list; a design system has a rule for everything. */
const MOST_NAMED = 20;

const blank = (text: string) => text.replace(/[^\n]/g, ' ');

/** The style sheets of a file, the rest of it blank so that offsets stay. */
function stylesOf(file: string, text: string): string {
  const css = /\.(?:css|scss)$/.test(file)
    ? text
    : /\.(?:svelte|vue|html?)$/.test(file)
      ? text.replace(
          /([\s\S]*?)(<style\b[^>]*>)([\s\S]*?)(<\/style>)|[\s\S]+$/g,
          (all: string, before = '', open = '', sheet = '', close = '') =>
            open ? blank(before + open) + sheet + blank(close) : blank(all),
        )
      : '';
  return css
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (s) =>
      s.replace(/[{};]/g, ' '),
    )
    .replace(/#\{[^{}]*\}/g, blank)
    .replace(/(^|\s)\/\/[^\n]*/g, blank);
}

/** The parts of a list split at its commas, not at those inside parentheses. */
const listOf = (text: string) =>
  text
    .split(/,(?![^(]*\))/)
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter(Boolean);

function rulesOf(css: string): Rule[] {
  const rules: Rule[] = [];
  const open: Rule[] = [];
  let from = 0;
  let line = 1;
  for (const m of css.matchAll(/[{};]/g)) {
    if (m[0] === '{') {
      const head = css.slice(from, m.index);
      const text = head.trim().replace(/\s+/g, ' ');
      const before = head.slice(0, head.length - head.trimStart().length);
      const around = open.at(-1);
      const nested = around?.selectors ?? [];
      const rule: Rule = {
        selectors: text.startsWith('@')
          ? nested
          : listOf(text).flatMap((s) =>
              nested.length === 0
                ? [s]
                : nested.map((p) =>
                    s.includes('&') ? s.replaceAll('&', p) : `${p} ${s}`,
                  ),
            ),
        under: [
          ...(around?.under ?? []),
          ...(/^@(?:media|container|supports|keyframes)\b/.test(text)
            ? [text]
            : []),
        ],
        line: line + before.split('\n').length - 1,
        start: m.index + 1,
        end: css.length,
      };
      open.push(rule);
      rules.push(rule);
    } else if (m[0] === '}') {
      const closed = open.pop();
      if (closed) closed.end = m.index;
    }
    line += css.slice(from, m.index).split('\n').length - 1;
    from = m.index + 1;
  }
  return rules;
}

/** The innermost rule around a place. */
const ruleAt = (rules: readonly Rule[], at: number) =>
  rules.filter((r) => r.start <= at && at < r.end).at(-1);

/** The variable whose declaration a place is in: `--accent`, `$accent`. */
const declaredAt = (css: string, at: number) =>
  /^\s*(--[\w-]+|\$[\w-]+)\s*:/.exec(
    css.slice(
      Math.max(...[...'{};'].map((c) => css.lastIndexOf(c, at - 1))) + 1,
      at,
    ),
  )?.[1];

/** Pseudo-classes that say which element it is, not the state it is in. */
const PLACE =
  /:(?:root|host|global|deep|slotted|not|is|where|has|empty|only|(?:nth|first|last)(?:-[a-z-]+)?)(?:-[a-z-]+)?(?:\([^)]*\))?/g;

/** Whether the page shows an element a selector is for, as it is now. */
function shownBy(selector: string, nodes: readonly FrameNode[], file: string) {
  const plain = selector.replace(PLACE, '');
  // under the pointer, in focus, or drawn beside an element
  if (plain.includes(':')) return false;
  const named = (n: FrameNode, name: string) =>
    (n.classes ?? []).some(
      (c) => c === name || (/\.module\./.test(file) && c.includes(name)),
    );
  return plain
    .replace(/\[[^\]]*\]/g, '')
    .split(/[\s>+~]+/)
    .filter(Boolean)
    .every((part) => {
      const tag = /^[a-z][\w-]*/i.exec(part)?.[0].toLowerCase();
      const classes = [...part.matchAll(/\.((?:[\w-]|\\.)+)/g)].map((m) =>
        m[1]!.replace(/\\(.)/g, '$1'),
      );
      const id = /#([\w-]+)/.exec(part)?.[1];
      return (
        tag === 'html' ||
        nodes.some(
          (n) =>
            (!tag || n.role === tag) &&
            (!id || n.stated?.['@id'] === id) &&
            classes.every((c) => named(n, c)),
        )
      );
    });
}

/** Whether a condition is only about the width of the window, and holds now. */
function holds(condition: string, width: number): boolean {
  const query = condition.replace(
    /^@media\s*(?:(?:only\s+)?screen\s+and\s*)?/,
    '',
  );
  const parts = query.split(/\s+and\s+/);
  return (
    condition.startsWith('@media') &&
    parts.every((part) => {
      const m = /^\((min|max)-width:\s*([\d.]+)px\)$/.exec(part.trim());
      return (
        m && (m[1] === 'min' ? width >= Number(m[2]) : width <= Number(m[2]))
      );
    })
  );
}

/**
 * The rules that use the constant of a style sheet and that `frame` does not
 * show: the other selectors of its rule, and the rules that read the variable
 * it is the value of. Each as a person would look it up, with file and line.
 */
export function unseenUses(
  sources: ReadonlyMap<string, string>,
  frame: Frame,
): (l: Literal) => string[] {
  // a boundary that names no classes says nothing of which rules it shows
  const names = frame.nodes.some((n) => n.classes);
  const sheets = new Map<string, { css: string; rules: Rule[] }>();
  const sheetOf = (file: string) => {
    let sheet = sheets.get(file);
    if (!sheet) {
      const css = stylesOf(file, sources.get(file) ?? '');
      sheets.set(file, (sheet = { css, rules: rulesOf(css) }));
    }
    return sheet;
  };
  return (l) => {
    if (l.region !== 'css' || !names) return [];
    const out: string[] = [];
    const name = (file: string, rule: Rule, own: boolean) => {
      const under = rule.under.filter((c) => !holds(c, frame.viewport.w));
      const unseen = rule.selectors.filter(
        (s) => (under.length > 0 && !own) || !shownBy(s, frame.nodes, file),
      );
      if (unseen.length === 0) return;
      const entry = `${unseen.join(', ')}${under.map((c) => ` in ${c}`).join('')} (${file}, line ${rule.line})`;
      if (!out.includes(entry)) out.push(entry);
    };

    const own = sheetOf(l.file);
    const variable = declaredAt(own.css, l.start);
    const rule = ruleAt(own.rules, l.start);
    if (!variable && rule) name(l.file, rule, true);
    const variables = variable ? [variable] : [];
    for (const v of variables) {
      const use = new RegExp(
        v.startsWith('$')
          ? `\\${v}(?![\\w-])(?!\\s*:)`
          : `var\\(\\s*${v}(?![\\w-])`,
        'g',
      );
      for (const [file, text] of sources) {
        if (!text.includes(v)) continue;
        const { css, rules } = sheetOf(file);
        for (const { index } of css.matchAll(use)) {
          const reads = declaredAt(css, index);
          const at = ruleAt(rules, index);
          // a variable made of it hands it on
          if (reads && !variables.includes(reads)) variables.push(reads);
          else if (!reads && at) name(file, at, false);
        }
      }
    }
    return out.length > MOST_NAMED
      ? [...out.slice(0, MOST_NAMED), `and ${out.length - MOST_NAMED} more`]
      : out;
  };
}
