import type { BaseNode } from '../nodes/types';
import {
  behaviorParamCssValue,
  behaviorParamValues,
  validateBehaviorEntry,
  MAX_BEHAVIOR_CODE_BYTES,
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  type BehaviorEntry,
} from '../nodes/behavior';
import type { Warn } from './emitPaint';
import { cssString, escapeHtml, scriptJson, styleText } from './format';
import type { TwinBehaviorEntry } from './twin/types';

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

/**
 * Whether `css`, tokenized the way a CSS parser does, keeps its blocks inside
 * the scope rule: no `}` closes the scope, every block closes, and nothing is
 * left that would reach past the scope's own closing brace — an unterminated
 * comment or string, a newline ending a string early, a bad `url(` or a
 * trailing backslash.
 */
function staysScoped(css: string): boolean {
  // Expected closers of the open `{`, `(` and `[` blocks, innermost last.
  const closers: string[] = [];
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
      let name = '';
      let j = i;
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
      if (j === i) return false; // a lone backslash: not an escape
      i = j;
      if (name.toLowerCase() === 'url' && css[i] === '(') {
        let k = i + 1;
        while (k < css.length && /[ \t\n\r\f]/.test(css[k]!)) k++;
        if (css[k] !== '"' && css[k] !== "'") {
          i = skipUnquotedUrl(css, k);
          if (i < 0) return false;
        }
      }
    } else {
      const closer = BLOCK_CLOSERS[char];
      if (closer) closers.push(closer);
      else if (
        (char === '}' || char === ')' || char === ']') &&
        closers.pop() !== char
      )
        return false;
      i++;
    }
  }
  return closers.length === 0;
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
): string | null {
  if (params === undefined || params.length === 0) return null;
  const declarations = params
    .map((param) => `--${param.key}:${behaviorParamCssValue(param)}`)
    .join(';');
  return behaviorCssRule(nodeId, declarations);
}

/** One body-scoped rule for authored CSS, or null when it cannot stay scoped. */
export function behaviorCssRule(nodeId: string, css: string): string | null {
  if (!staysScoped(css)) return null;
  return styleText(
    `[data-crystal-id=${cssString(nodeId)}]>.crystal-body{${css}}`,
  );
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
  /** Behavior HTML for one occurrence; admits the node's entries on first sight. */
  occurrenceHtml(node: BaseNode): string;
  /** Manifest entries in admission order, disabled ones included. */
  readonly entries: readonly TwinBehaviorEntry[];
  /** Whether an admitted enabled entry carries script. */
  hasScript(): boolean;
}

/**
 * Admission is per node id — every occurrence of a node shares one entry set
 * and one CSS rule each — while HTML is emitted for every occurrence. An entry
 * id already owned by another node is dropped (`behavior-entry-duplicate`).
 */
export function createBehaviorCollector(
  warn: (nodeId: string, code: string, detail: string) => void,
  appendCss: (rule: string) => void,
): BehaviorCollector {
  const byNode = new Map<string, readonly EmittedBehavior[]>();
  const owners = new Map<string, string>();
  const entries: TwinBehaviorEntry[] = [];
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
        if (entry.params && entry.params.length > 0) {
          const rule = behaviorParamsRule(node.id, entry.params);
          if (rule === null)
            warnNode(
              'behavior-params-rejected',
              `Behavior entry ${entry.id} params escape their scope`,
            );
          else appendCss(rule);
        }
        if (entry.css) {
          const rule = behaviorCssRule(node.id, entry.css);
          if (rule === null)
            warnNode(
              'behavior-css-rejected',
              `Behavior entry ${entry.id} CSS escapes its scope`,
            );
          else appendCss(rule);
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
    occurrenceHtml(node) {
      if (!node.components.behavior) return '';
      let out = '';
      for (const { entry, html } of admit(node))
        if (html !== null)
          out += `<div data-crystal-behavior="${escapeHtml(entry.id)}">${html}</div>`;
      return out;
    },
    entries,
    hasScript: () => script,
  };
}

/** Manifest JSON safe as `<script type="application/json">` text. */
export function serializeBehaviorManifest(manifest: BehaviorManifest): string {
  return scriptJson(manifest);
}
