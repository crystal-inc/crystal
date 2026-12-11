import type { BaseNode } from '../nodes/types';
import {
  behaviorParamCssValue,
  behaviorParamValues,
  validateBehaviorEntry,
  MAX_BEHAVIOR_CODE_BYTES,
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  type BehaviorEntry,
} from '../nodes/behavior';
import { cssString, escapeHtml, scriptJson, styleText } from './format';

/** Reports one diagnostic: a stable code and its human detail. */
export type Warn = (code: string, detail: string) => void;

/** A param value as an entry's script reads it from `crystal.params`. */
export type TwinBehaviorParamValue = number | string | boolean;

/** One behavior entry as the runtime executes it. */
export interface TwinBehaviorEntry {
  readonly entryId: string;
  readonly nodeId: string;
  readonly js: string;
  readonly enabled: boolean;
  /** The entry's typed param values by key; absent when it has none. */
  readonly params?: Readonly<Record<string, TwinBehaviorParamValue>>;
  /** Declared structural targets, exposed to the bound entry as `crystal.refs`. */
  readonly nodeRefs?: Readonly<Record<string, string>>;
}

/**
 * The attribute an occurrence carries when the behavior it runs belongs to
 * another node: an instance root inheriting its variant's entries names the
 * variant here. Behavior CSS binds on it as well as on `data-crystal-id`.
 */
export const BEHAVIOR_OWNER_ATTRIBUTE = 'data-crystal-behavior-owner';

/** What the behavior runtime reads from `#crystal-behavior`. */
export interface BehaviorManifest {
  readonly host: 'twin' | 'standalone';
  /** Every admitted entry with its `enabled` flag; `js` is '' when absent. */
  readonly entries: readonly TwinBehaviorEntry[];
  /** Page root keys, primary first. */
  readonly roots: readonly string[];
  /**
   * The node id each page stands for, parallel to `roots`: what
   * `crystal.navigate(frameId)` names. It differs from the root key when the
   * page root is a component instance (whose key is its occurrence key).
   */
  readonly pageNodes: readonly string[];
}

export const BEHAVIOR_MANIFEST_ELEMENT_ID = 'crystal-behavior';

const CODE_FIELDS = ['css', 'js', 'html'] as const;
const utf8 = new TextEncoder();

/**
 * The entries of one node that may be emitted, in authored order: each entry
 * is validated for shape (`behavior-invalid`), then each code field is held to
 * its UTF-8 byte cap (`behavior-limit-exceeded`), then the survivors are capped
 * at the per-node count (`behavior-limit-exceeded`, once for the rest).
 * Disabled entries are admitted with their flag.
 */
export function admitNodeBehavior(
  node: BaseNode,
  warn: Warn,
): readonly BehaviorEntry[] {
  const raw: readonly unknown[] = node.components.behavior?.entries ?? [];
  const admitted: BehaviorEntry[] = [];
  for (const value of raw) {
    const shape = codeFreeShape(value);
    if (!shape) {
      warn('behavior-invalid', 'Behavior entry is malformed and was dropped');
      continue;
    }
    const field = CODE_FIELDS.find((key) => {
      const code = shape.code[key];
      return (
        code !== undefined &&
        utf8.encode(code).byteLength > MAX_BEHAVIOR_CODE_BYTES
      );
    });
    if (field) {
      warn(
        'behavior-limit-exceeded',
        `Behavior entry ${shape.entry.id} ${field} exceeds ${MAX_BEHAVIOR_CODE_BYTES} bytes and was dropped`,
      );
      continue;
    }
    admitted.push({ ...shape.entry, ...shape.code });
  }
  if (admitted.length > MAX_BEHAVIOR_ENTRIES_PER_NODE) {
    warn(
      'behavior-limit-exceeded',
      `Only the first ${MAX_BEHAVIOR_ENTRIES_PER_NODE} of ${admitted.length} behavior entries are exported`,
    );
    admitted.length = MAX_BEHAVIOR_ENTRIES_PER_NODE;
  }
  return admitted;
}

/** Validates everything but code size; code fields must still be strings. */
function codeFreeShape(value: unknown): {
  entry: BehaviorEntry;
  code: Partial<Pick<BehaviorEntry, 'css' | 'js' | 'html'>>;
} | null {
  try {
    if (typeof value !== 'object' || value === null) return null;
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return null;
    const record = value as Record<string, unknown>;
    const code: { css?: string; js?: string; html?: string } = {};
    for (const key of CODE_FIELDS) {
      const field = record[key];
      if (field === undefined) continue;
      if (typeof field !== 'string') return null;
      code[key] = field;
    }
    const entry = validateBehaviorEntry({
      ...record,
      css: undefined,
      js: undefined,
      html: undefined,
    });
    return entry ? { entry, code } : null;
  } catch {
    return null;
  }
}

const NEWLINE = /[\n\r\f]/;
const BLOCK_CLOSERS: Readonly<Record<string, string>> = {
  '{': '}',
  '(': ')',
  '[': ']',
};
const HEX = /[\da-f]/i;
const IDENT_CHAR = /[\w\-\u0080-￿]/;

/**
 * Read one escape at `i` (a backslash). Returns the index after it and the
 * code point it decodes to, or null for an escaped newline or a trailing
 * backslash, which outside a string are not escapes at all.
 */
function readEscape(
  css: string,
  i: number,
): { end: number; char: string } | null {
  const next = css[i + 1];
  if (next === undefined || NEWLINE.test(next)) return null;
  if (!HEX.test(next)) return { end: i + 2, char: next };
  let end = i + 1;
  while (end < css.length && end - i < 7 && HEX.test(css[end]!)) end++;
  const code = parseInt(css.slice(i + 1, end), 16);
  if (/[ \t\n\r\f]/.test(css[end] ?? ''))
    end += css.startsWith('\r\n', end) ? 2 : 1;
  return {
    end,
    char: code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '�',
  };
}

/** Index after an unquoted url body starting at `i`, or -1 for a bad url. */
function skipUnquotedUrl(css: string, i: number): number {
  while (i < css.length) {
    const char = css[i]!;
    if (char === ')') return i + 1;
    if (/[ \t\n\r\f]/.test(char)) {
      while (i < css.length && /[ \t\n\r\f]/.test(css[i]!)) i++;
      return css[i] === ')' ? i + 1 : -1;
    }
    if (char === '"' || char === "'" || char === '(') return -1;
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(char)) return -1;
    if (char === '\\') {
      const escape = readEscape(css, i);
      if (!escape) return -1;
      i = escape.end;
    } else i++;
  }
  return -1;
}

/** One token `walkCss` reports; `depth` counts the blocks open before it. */
type CssToken =
  | {
      readonly kind: 'ident' | 'at';
      readonly start: number;
      readonly end: number;
      /** Escapes decoded; for `at`, the name after the `@`. */
      readonly name: string;
      readonly depth: number;
    }
  | {
      readonly kind: 'punct';
      readonly char: string;
      readonly start: number;
      readonly depth: number;
    };

/**
 * Tokenize `css` the way a CSS parser does and report every ident, at-keyword
 * and block or declaration punctuation outside strings, comments and url
 * tokens. Returns whether the CSS keeps its blocks inside the scope rule: no
 * `}` closes the scope, every block closes, and nothing is left that would
 * reach past the scope's own closing brace — an unterminated comment or
 * string, a newline ending a string early, a bad `url(` or a trailing
 * backslash.
 */
function walkCss(css: string, visit?: (token: CssToken) => void): boolean {
  // Expected closers of the open `{`, `(` and `[` blocks, innermost last.
  const closers: string[] = [];
  /** Index after an ident starting at `j`, with its decoded name. */
  const readName = (j: number): { end: number; name: string } => {
    let name = '';
    while (j < css.length) {
      const c = css[j]!;
      if (IDENT_CHAR.test(c)) {
        name += c;
        j++;
      } else if (c === '\\') {
        const escape = readEscape(css, j);
        if (!escape) break;
        name += escape.char;
        j = escape.end;
      } else break;
    }
    return { end: j, name };
  };
  let i = 0;
  while (i < css.length) {
    const char = css[i]!;
    const identStart =
      (IDENT_CHAR.test(char) || char === '\\') &&
      (i === 0 || !/[\w\-\u0080-\uffff#@]/.test(css[i - 1]!));
    if (char === '\\' && !identStart) {
      const escape = readEscape(css, i);
      if (!escape) return false;
      i = escape.end;
    } else if (char === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) return false;
      i = end + 2;
    } else if (char === '"' || char === "'") {
      let j = i + 1;
      for (;;) {
        if (j >= css.length) return false;
        const c = css[j]!;
        if (c === char) break;
        if (NEWLINE.test(c)) return false;
        if (c === '\\') {
          // An escaped newline continues the string; a trailing one is EOF.
          if (j + 1 >= css.length) return false;
          j += css.startsWith('\r\n', j + 1) ? 3 : 2;
        } else j++;
      }
      i = j + 1;
    } else if (identStart) {
      // An ident-like token, escapes decoded: `url(` without a quote is one
      // url token whose braces do not count.
      const { end, name } = readName(i);
      if (end === i) return false; // a lone backslash: not an escape
      visit?.({ kind: 'ident', start: i, end, name, depth: closers.length });
      i = end;
      if (name.toLowerCase() === 'url' && css[i] === '(') {
        let k = i + 1;
        while (k < css.length && /[ \t\n\r\f]/.test(css[k]!)) k++;
        if (css[k] !== '"' && css[k] !== "'") {
          i = skipUnquotedUrl(css, k);
          if (i < 0) return false;
        }
      }
    } else if (char === '@') {
      // An at-keyword: its name is read here (a following ident is never an
      // ident token of its own, so nothing about the scope check changes).
      const { end, name } = readName(i + 1);
      if (name !== '')
        visit?.({ kind: 'at', start: i, end, name, depth: closers.length });
      i = end > i + 1 ? end : i + 1;
    } else {
      const depth = closers.length;
      const closer = BLOCK_CLOSERS[char];
      if (closer) closers.push(closer);
      else if (
        (char === '}' || char === ')' || char === ']') &&
        closers.pop() !== char
      )
        return false;
      if ('{};:('.includes(char))
        visit?.({ kind: 'punct', char, start: i, depth });
      i++;
    }
  }
  return closers.length === 0;
}

const KEYFRAMES_AT = /^(?:-[a-z]+-)?keyframes$/i;
const KEYFRAMES_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const ANIMATION_PROPERTIES = new Set([
  'animation',
  'animation-name',
  '-webkit-animation',
  '-webkit-animation-name',
]);
/**
 * Names a keyframes block may not take: CSS-wide keywords, `none`, and every
 * keyword of the `animation` shorthand — a reference to one of those is read
 * as the keyword, so renaming it would change what the declaration means.
 */
const RESERVED_KEYFRAMES_NAMES = new Set([
  'none',
  'initial',
  'inherit',
  'unset',
  'revert',
  'revert-layer',
  'default',
  'auto',
  'important',
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'step-start',
  'step-end',
  'infinite',
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
  'forwards',
  'backwards',
  'both',
  'running',
  'paused',
]);

/** An entry's scoped declarations plus the keyframes hoisted out of them. */
interface PreparedBehaviorCss {
  /** What goes inside the scope rule. */
  readonly declarations: string;
  /** Top-level `@keyframes` rules, names namespaced, not yet `styleText`ed. */
  readonly keyframes: readonly string[];
}

/** FNV-1a, base 36: a short, stable, ident-safe digest. */
function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * The namespaced name a keyframes block of one entry is emitted under:
 * `crystal-<digest of owner and entry>-<name>`. Stable across exports, so an
 * unrelated edit never renames — and restarts — a running animation.
 */
export function behaviorKeyframesName(
  ownerId: string,
  entryId: string,
  name: string,
): string {
  return `crystal-${shortHash(`${ownerId}\u0000${entryId}`)}-${name}`;
}

/**
 * Admit one entry's CSS: it must stay scoped, and each `@keyframes` block in
 * it is hoisted to the stylesheet's top level — where a browser keeps it; one
 * nested in a style rule is dropped — under a namespaced name, with the
 * `animation` / `animation-name` references of the same entry renamed to
 * match. Null when the CSS escapes its scope or a keyframes block cannot be
 * hoisted safely: not at the entry's top level, no plain-ident name, a
 * reserved name, or no block.
 */
function prepareBehaviorCss(
  css: string,
  ownerId: string,
  entryId: string,
): PreparedBehaviorCss | null {
  const tokens: CssToken[] = [];
  if (!walkCss(css, (token) => tokens.push(token))) return null;
  const blocks: Array<{ start: number; end: number; rule: string }> = [];
  const names = new Map<string, string>();
  for (let t = 0; t < tokens.length; t++) {
    const token = tokens[t]!;
    if (token.kind !== 'at' || !KEYFRAMES_AT.test(token.name)) continue;
    if (token.depth !== 0) return null;
    let open = t + 1;
    while (open < tokens.length && tokens[open]!.kind !== 'punct') open++;
    const brace = tokens[open];
    if (brace?.kind !== 'punct' || brace.char !== '{') return null;
    const name = css.slice(token.end, brace.start).trim();
    if (
      !/^[ \t\n\r\f]/.test(css.slice(token.end, brace.start)) ||
      !KEYFRAMES_NAME.test(name) ||
      RESERVED_KEYFRAMES_NAMES.has(name.toLowerCase())
    )
      return null;
    let close = open + 1;
    for (; close < tokens.length; close++) {
      const candidate = tokens[close]!;
      if (
        candidate.kind === 'punct' &&
        candidate.char === '}' &&
        candidate.depth === 1
      )
        break;
      // Anything at-keyframes inside a keyframes block is nested, not top level.
      if (candidate.kind === 'at' && KEYFRAMES_AT.test(candidate.name))
        return null;
    }
    const end = tokens[close];
    if (end?.kind !== 'punct') return null;
    const spaced = behaviorKeyframesName(ownerId, entryId, name);
    names.set(name, spaced);
    blocks.push({
      start: token.start,
      end: end.start + 1,
      rule: `@${token.name.toLowerCase()} ${spaced}{${css.slice(brace.start + 1, end.start)}}`,
    });
    t = close;
  }
  if (blocks.length === 0) return { declarations: css, keyframes: [] };
  let rest = '';
  let from = 0;
  for (const block of blocks) {
    rest += css.slice(from, block.start);
    from = block.end;
  }
  rest += css.slice(from);
  return {
    declarations: renameAnimationReferences(rest, names),
    keyframes: blocks.map((block) => block.rule),
  };
}

/**
 * `css` with every ident naming a hoisted block, inside an `animation` or
 * `animation-name` declaration value, replaced by its namespaced name.
 */
function renameAnimationReferences(
  css: string,
  names: ReadonlyMap<string, string>,
): string {
  const tokens: CssToken[] = [];
  walkCss(css, (token) => tokens.push(token));
  const edits: Array<{ start: number; end: number; name: string }> = [];
  let property: string | null = null;
  let boundary = 0;
  for (const token of tokens) {
    if (token.kind === 'punct') {
      if (token.char !== ':' && token.char !== '(') {
        property = null;
        boundary = token.start + 1;
      }
      continue;
    }
    if (token.kind !== 'ident') continue;
    const afterIdent = css.slice(token.end).match(/^[ \t\n\r\f]*(.?)/)![1];
    if (
      property === null &&
      css.slice(boundary, token.start).trim() === '' &&
      afterIdent === ':'
    ) {
      property = token.name.toLowerCase();
      continue;
    }
    const spaced = names.get(token.name);
    if (
      spaced !== undefined &&
      property !== null &&
      ANIMATION_PROPERTIES.has(property) &&
      css[token.end] !== '('
    )
      edits.push({ start: token.start, end: token.end, name: spaced });
  }
  let out = '';
  let from = 0;
  for (const edit of edits) {
    out += css.slice(from, edit.start) + edit.name;
    from = edit.end;
  }
  return out + css.slice(from);
}

/**
 * The selector of one owner's behavior scope: its own bodies, plus — when any
 * occurrence inherits its behavior — every body naming it as the owner.
 */
function behaviorScopeSelector(
  ownerId: string,
  inherited: boolean,
  hasMuted = false,
): string {
  const id = cssString(ownerId);
  const enabled = hasMuted ? ':not([data-crystal-behavior-muted])' : '';
  const own = `[data-crystal-id=${id}]${enabled}>.crystal-body`;
  return inherited
    ? `${own},[${BEHAVIOR_OWNER_ATTRIBUTE}=${id}]${enabled}>.crystal-body`
    : own;
}

function scopedRules(
  ownerId: string,
  prepared: PreparedBehaviorCss,
  inherited: boolean,
  hasMuted = false,
): string {
  return styleText(
    `${prepared.keyframes.join('')}${behaviorScopeSelector(ownerId, inherited, hasMuted)}{${prepared.declarations}}`,
  );
}

/**
 * The body-scoped rule declaring an entry's params as CSS custom properties
 * (`--lift:2px;--easing:ease-out`), or null when it has none. Params are
 * untrusted document data: only a validated entry's params reach here, so each
 * key is a lowercase slug and each value a finite number + unit, a hex color,
 * a pattern-checked select option with balanced parentheses, or `1` / `0`; the
 * declarations still pass the same scope admission as authored CSS.
 */
export function behaviorParamsRule(
  nodeId: string,
  params: BehaviorEntry['params'],
  inherited = false,
): string | null {
  const declarations = paramsDeclarations(params);
  if (declarations === null) return null;
  return behaviorCssRule(nodeId, declarations, { inherited });
}

function paramsDeclarations(params: BehaviorEntry['params']): string | null {
  if (params === undefined || params.length === 0) return null;
  return params
    .map((param) => `--${param.key}:${behaviorParamCssValue(param)}`)
    .join(';');
}

/**
 * The body-scoped rules for one entry's authored CSS — its hoisted keyframes
 * first, then the scope rule — or null when it cannot stay scoped (see
 * `prepareBehaviorCss`). `entryId` namespaces the keyframes; `inherited` adds
 * the owner-attribute selector.
 */
export function behaviorCssRule(
  nodeId: string,
  css: string,
  options: { readonly entryId?: string; readonly inherited?: boolean } = {},
): string | null {
  const prepared = prepareBehaviorCss(css, nodeId, options.entryId ?? '');
  return prepared === null
    ? null
    : scopedRules(nodeId, prepared, options.inherited ?? false);
}

const FORBIDDEN_TAG =
  /<\/?(?:script|style|template|textarea|title|xmp|plaintext|noscript|noembed|noframes|iframe|object|embed|frameset|frame|html|head|body|main|meta|base|link)(?![\w-])/i;
const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);
const TAG =
  /<(\/?)([a-z][\w-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/giy;

/**
 * Whether authored behavior HTML is a self-contained fragment: no comment, no
 * raw-text or document-level element, every `<` opens a well-formed tag, and
 * every non-void element closes in order inside the fragment.
 */
export function behaviorHtmlIsSafe(html: string): boolean {
  if (html.includes('<!--') || FORBIDDEN_TAG.test(html)) return false;
  const open: string[] = [];
  let index = html.indexOf('<');
  while (index >= 0) {
    TAG.lastIndex = index;
    const match = TAG.exec(html);
    if (!match) return false;
    const [, closing, rawName, , selfClosing] = match;
    const name = rawName!.toLowerCase();
    // A breakout tag pops svg/math and is reparsed as HTML, so foreign
    // content would no longer be where the balance pass thinks it is.
    if (BREAKOUT_TAGS.has(name) && inForeignContent(open)) return false;
    if (closing) {
      if (selfClosing || open.pop() !== name) return false;
    } else if (selfClosing) {
      // The HTML parser ignores `/>` on a non-void element outside foreign
      // content, leaving it open.
      if (!VOID_TAGS.has(name) && !inForeignContent(open)) return false;
    } else if (!VOID_TAGS.has(name)) open.push(name);
    index = html.indexOf('<', TAG.lastIndex);
  }
  return open.length === 0;
}

/** Tags the HTML parser breaks out of svg/math for (`font` with any attribute). */
const BREAKOUT_TAGS = new Set([
  'b',
  'big',
  'blockquote',
  'br',
  'center',
  'code',
  'dd',
  'div',
  'dl',
  'dt',
  'em',
  'embed',
  'font',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'hr',
  'i',
  'img',
  'li',
  'listing',
  'menu',
  'meta',
  'nobr',
  'ol',
  'p',
  'pre',
  'ruby',
  's',
  'small',
  'span',
  'strong',
  'strike',
  'sub',
  'sup',
  'table',
  'tt',
  'u',
  'ul',
  'var',
]);

/** HTML integration points: their content is parsed as HTML again. */
const HTML_INTEGRATION_POINTS = new Set([
  'foreignobject',
  'desc',
  'title',
  'mi',
  'mo',
  'mn',
  'ms',
  'mtext',
  'annotation-xml',
]);

/** Whether the innermost open element puts its content in svg or math. */
function inForeignContent(open: readonly string[]): boolean {
  for (let i = open.length - 1; i >= 0; i--) {
    const name = open[i]!;
    if (name === 'svg' || name === 'math') return true;
    if (HTML_INTEGRATION_POINTS.has(name)) return false;
  }
  return false;
}

/** One admitted entry and its emittable HTML (null when absent or rejected). */
interface EmittedBehavior {
  readonly entry: BehaviorEntry;
  readonly html: string | null;
}

/** Accumulates one document's behavior output as its occurrences are visited. */
export interface BehaviorCollector {
  /**
   * Behavior HTML for one occurrence. `owner` is the node whose behavior the
   * occurrence runs when that is not the occurrence's own node — an instance
   * root inheriting its variant's entries; the occurrence must then carry
   * `BEHAVIOR_OWNER_ATTRIBUTE` naming it. The owner's entries are admitted on
   * first sight, whichever occurrence that is. `muted` keeps an inherited
   * root behavior overridden by the physical instance out of that scope.
   */
  occurrenceHtml(node: BaseNode, owner?: BaseNode, muted?: boolean): string;
  /**
   * Every behavior CSS rule, in admission order. Call once every occurrence
   * has been visited: whether an owner's scope includes inheriting
   * occurrences is only known then.
   */
  rules(): readonly string[];
  /** Manifest entries in admission order, disabled ones included. */
  readonly entries: readonly TwinBehaviorEntry[];
  /** Whether an admitted enabled entry carries script. */
  hasScript(): boolean;
}

/**
 * Admission is per OWNER node id — every occurrence of a node, and every
 * occurrence inheriting that node's behavior, shares one entry set and one
 * CSS rule each — while HTML is emitted for every occurrence. An entry id
 * already owned by another node is dropped (`behavior-entry-duplicate`).
 */
export function createBehaviorCollector(
  warn: (nodeId: string, code: string, detail: string) => void,
): BehaviorCollector {
  const byNode = new Map<string, readonly EmittedBehavior[]>();
  const owners = new Map<string, string>();
  const entries: TwinBehaviorEntry[] = [];
  /** Scope bodies per owner, in admission order. */
  const scoped: Array<{
    readonly ownerId: string;
    readonly css: PreparedBehaviorCss;
  }> = [];
  /** Owners some occurrence inherits behavior from. */
  const inherited = new Set<string>();
  const muted = new Set<string>();
  let script = false;
  const admit = (node: BaseNode): readonly EmittedBehavior[] => {
    const cached = byNode.get(node.id);
    if (cached) return cached;
    const warnNode: Warn = (code, detail) => warn(node.id, code, detail);
    const emitted: EmittedBehavior[] = [];
    for (const entry of admitNodeBehavior(node, warnNode)) {
      const owner = owners.get(entry.id);
      if (owner !== undefined) {
        warnNode(
          'behavior-entry-duplicate',
          `Behavior entry ${entry.id} already belongs to node ${owner}`,
        );
        continue;
      }
      owners.set(entry.id, node.id);
      entries.push({
        entryId: entry.id,
        nodeId: node.id,
        js: entry.js ?? '',
        enabled: entry.enabled,
        ...(entry.nodeRefs === undefined
          ? {}
          : { nodeRefs: { ...entry.nodeRefs } }),
        ...(entry.params && entry.params.length > 0
          ? { params: behaviorParamValues(entry.params) }
          : {}),
      });
      let html: string | null = null;
      if (entry.enabled) {
        if (entry.js) script = true;
        // Params precede the entry's own CSS, and every rule lands in entry
        // order, so when two enabled entries of one node declare the same key
        // the later entry's value wins by the cascade.
        const params = paramsDeclarations(entry.params);
        if (params !== null) {
          const prepared = prepareBehaviorCss(params, node.id, entry.id);
          if (prepared === null)
            warnNode(
              'behavior-params-rejected',
              `Behavior entry ${entry.id} params escape their scope`,
            );
          else scoped.push({ ownerId: node.id, css: prepared });
        }
        if (entry.css) {
          const prepared = prepareBehaviorCss(entry.css, node.id, entry.id);
          if (prepared === null)
            warnNode(
              'behavior-css-rejected',
              `Behavior entry ${entry.id} CSS escapes its scope or has a keyframes block that cannot be hoisted`,
            );
          else scoped.push({ ownerId: node.id, css: prepared });
        }
        if (entry.html !== undefined) {
          if (behaviorHtmlIsSafe(entry.html)) html = entry.html;
          else
            warnNode(
              'behavior-html-rejected',
              `Behavior entry ${entry.id} HTML is not a safe balanced fragment`,
            );
        }
      }
      emitted.push({ entry, html });
    }
    byNode.set(node.id, emitted);
    return emitted;
  };
  return {
    occurrenceHtml(node, owner, suppressed) {
      if (suppressed) {
        muted.add(node.id);
        return '';
      }
      const source = owner ?? node;
      if (!source.components.behavior) return '';
      if (source.id !== node.id) inherited.add(source.id);
      let out = '';
      for (const { entry, html } of admit(source))
        if (html !== null)
          out += `<div data-crystal-behavior="${escapeHtml(entry.id)}">${html}</div>`;
      return out;
    },
    rules: () =>
      scoped.map(({ ownerId, css }) =>
        scopedRules(ownerId, css, inherited.has(ownerId), muted.has(ownerId)),
      ),
    entries,
    hasScript: () => script,
  };
}

/** Manifest JSON safe as `<script type="application/json">` text. */
export function serializeBehaviorManifest(manifest: BehaviorManifest): string {
  return scriptJson(manifest);
}
