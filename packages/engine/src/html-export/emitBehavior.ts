import type { BaseNode } from '../nodes/types';
import {
  validateBehaviorEntry,
  MAX_BEHAVIOR_CODE_BYTES,
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  type BehaviorEntry,
} from '../nodes/behavior';
import type { Warn } from './emitPaint';
import { cssString, scriptJson, styleText } from './format';
import type { TwinBehaviorEntry } from './twin/types';

/** What the behavior runtime reads from `#crystal-behavior`. */
export interface BehaviorManifest {
  readonly host: 'twin' | 'standalone';
  /** Every admitted entry with its `enabled` flag; `js` is '' when absent. */
  readonly entries: readonly TwinBehaviorEntry[];
  /** Page root keys, primary first. */
  readonly roots: readonly string[];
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
        code !== undefined && utf8.encode(code).byteLength > MAX_BEHAVIOR_CODE_BYTES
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

/**
 * Whether `css` keeps its braces balanced outside comments and strings: false
 * when a brace closes the scope, a block stays open, or a string or comment is
 * unterminated (it would swallow the scope's closing brace).
 */
function bracesBalanced(css: string): boolean {
  let depth = 0;
  for (let i = 0; i < css.length; i++) {
    const char = css[i]!;
    if (char === '\\') {
      i++;
    } else if (char === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) return false;
      i = end + 1;
    } else if (char === '"' || char === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== char) j += css[j] === '\\' ? 2 : 1;
      if (j >= css.length) return false;
      i = j;
    } else if (char === '{') depth++;
    else if (char === '}' && --depth < 0) return false;
  }
  return depth === 0;
}

/** One body-scoped rule for authored CSS, or null when it cannot stay scoped. */
export function behaviorCssRule(nodeId: string, css: string): string | null {
  if (!bracesBalanced(css)) return null;
  return styleText(
    `[data-crystal-id=${cssString(nodeId)}]>.crystal-body{${css}}`,
  );
}

const FORBIDDEN_TAG =
  /<\/?(?:script|style|template|textarea|title|xmp|plaintext|noscript|iframe|object|embed|frameset|frame|html|head|body|main|meta|base|link)(?![\w-])/i;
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
    if (closing) {
      if (selfClosing || open.pop() !== name) return false;
    } else if (!selfClosing && !VOID_TAGS.has(name)) open.push(name);
    index = html.indexOf('<', TAG.lastIndex);
  }
  return open.length === 0;
}

/** Manifest JSON safe as `<script type="application/json">` text. */
export function serializeBehaviorManifest(manifest: BehaviorManifest): string {
  return scriptJson(manifest);
}
