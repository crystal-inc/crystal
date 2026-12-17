import { asPureReference } from '@repo/engine/tokens';
import type { CrystalAttrValue, CrystalTextDoc } from '../model/types';
import { readTypographyValue } from './agentDialect/typography';
import { INLINE_TEXT_FIELDS } from './inlineReferences';
import { sameCanonical } from '../model/canonical';
import {
  canonicalizeTextDoc,
  withTextRunValues,
  type RichTextProblem,
} from './richText';
import type { TextDialect } from './values';

/**
 * One property of a Text style a plain value took over: the style's binding for that field
 * (`text:<field>`, with its `subField`) is gone, and the value is on every run. The other
 * fields keep following the Typography Token, as after the inspector overrides one property.
 */
export interface ParseDetached {
  readonly nodeId: string;
  /** The attribute written, e.g. `size`. */
  readonly attr: string;
  /** The engine field it drives, e.g. `fontSize`. */
  readonly field: string;
  readonly value: CrystalAttrValue;
  /**
   * The Typography Token reference the field no longer follows, e.g. `{type.body}`; `null`
   * when the style defines no such part, so the value is simply the Text's own.
   */
  readonly source: string | null;
  /**
   * `'run'` when the value is a run's own (`<span weight={600}>` inside the Text) rather than the
   * whole Text's: only that run holds it, and the rest of the Text keeps the style's value as its
   * own. Absent for a value on every run.
   */
  readonly scope?: 'run';
  readonly message: string;
}

function record(
  value: CrystalAttrValue | undefined,
): value is Readonly<Record<string, CrystalAttrValue>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const isTextField = (attr: string): attr is keyof typeof INLINE_TEXT_FIELDS =>
  Object.hasOwn(INLINE_TEXT_FIELDS, attr);

/** Whether `attr` written as `value` on a Text is a plain typography value (not a reference). */
export function isTextLiteral(attr: string, value: CrystalAttrValue): boolean {
  return (
    isTextField(attr) &&
    !(
      typeof value === 'string' &&
      value.trim().startsWith('{') &&
      asPureReference(value) !== null
    )
  );
}

function describe(value: CrystalAttrValue): string {
  if (typeof value === 'number' || typeof value === 'string')
    return String(value);
  if (record(value) && value.unit === 'auto') return 'auto';
  if (record(value) && typeof value.value === 'number')
    return `${value.value}${value.unit === 'percent' ? '%' : value.unit === 'px' ? 'px' : ''}`;
  return JSON.stringify(value);
}

/** A value as the run stores it: the agent dialect's spelling (`'14px'`) read to its number. */
function stored(
  attr: string,
  value: CrystalAttrValue,
  dialect: TextDialect,
): CrystalAttrValue {
  if (dialect !== 'agent') return value;
  const read = readTypographyValue(attr, value);
  return read !== undefined && 'value' in read ? read.value : value;
}

/**
 * `node` with each plain typography value in `literals` taking over that one field of its
 * Text style: the field's part binding removed, the value on every run. A field the style
 * does not bind is simply a plain value on every run.
 */
export function overrideTypographyFields(
  node: Readonly<{
    id: string;
    attrs: Readonly<Record<string, CrystalAttrValue>>;
    text: CrystalTextDoc | null;
  }>,
  literals: Readonly<Record<string, CrystalAttrValue>>,
  dialect: TextDialect = 'v1',
): {
  attrs: Record<string, CrystalAttrValue>;
  text: CrystalTextDoc | null;
  detached: ParseDetached[];
  problems: RichTextProblem[];
} {
  const attrs: Record<string, CrystalAttrValue> = { ...node.attrs };
  const bind: Record<string, CrystalAttrValue> = record(attrs.bind)
    ? { ...attrs.bind }
    : {};
  const detached: ParseDetached[] = [];
  for (const [attr, value] of Object.entries(literals)) {
    if (!isTextField(attr)) continue;
    const field = INLINE_TEXT_FIELDS[attr];
    const key = `text:${field}`;
    const leg = bind[key];
    delete attrs[attr];
    const source =
      record(leg) && typeof leg.source === 'string' ? leg.source : null;
    if (source !== null) delete bind[key];
    const as = stored(attr, value, dialect);
    detached.push({
      nodeId: node.id,
      attr,
      field,
      value: as,
      source,
      message:
        source === null
          ? `${attr} ${describe(as)} is set on every run of this Text; no Token drives its ${attr}`
          : `${attr} ${describe(as)} overrides ${source} for this Text; its other properties still follow the token`,
    });
  }
  if (Object.keys(bind).length) attrs.bind = bind;
  else delete attrs.bind;
  if (!node.text) return { attrs, text: node.text, detached, problems: [] };
  const runs = withTextRunValues(node.text, literals, dialect);
  return { attrs, text: runs.doc, detached, problems: runs.problems };
}

type RunMark = {
  readonly type: string;
  readonly attrs: Readonly<Record<string, unknown>>;
};
type TextTree = {
  readonly type: string;
  readonly text?: string;
  readonly marks?: readonly RunMark[];
  readonly content?: readonly TextTree[];
};

const sameMark = (a: RunMark | undefined, b: RunMark | undefined): boolean =>
  a !== undefined &&
  b !== undefined &&
  sameCanonical(
    (a.attrs.value ?? null) as CrystalAttrValue,
    (b.attrs.value ?? null) as CrystalAttrValue,
  ) &&
  (a.attrs.tokenRef ?? null) === (b.attrs.tokenRef ?? null);

/**
 * `target`'s runs with the `fields` marks `own` states on the same characters: a run of `own` that
 * carries a mark of one of `fields` puts it on those characters of `target` (each of the two holds
 * the same blocks and text; only how the text is split into runs and its marks differ). Answers
 * the fields some run of `own` gave a value differing from `target`'s.
 */
function withOwnRunMarks(
  target: TextTree,
  own: TextTree,
  fields: ReadonlySet<string>,
): { tree: TextTree; changed: Map<string, CrystalAttrValue> } {
  const changed = new Map<string, CrystalAttrValue>();
  const visit = (into: TextTree, from: TextTree | undefined): TextTree => {
    if (!into.content) return into;
    if (into.type !== 'paragraph')
      return {
        ...into,
        content: into.content.map((child, index) =>
          visit(child, from?.content?.[index]),
        ),
      };
    const written = from?.type === 'paragraph' ? (from.content ?? []) : [];
    const text = (runs: readonly TextTree[]) =>
      runs.map((run) => run.text ?? '').join('');
    // Only the same characters can carry over; a differing paragraph keeps its own runs.
    if (text(written) !== text(into.content)) return into;
    const cuts = new Set<number>([0]);
    for (const runs of [written, into.content]) {
      let at = 0;
      for (const run of runs) {
        at += run.text?.length ?? 0;
        cuts.add(at);
      }
    }
    const ordered = [...cuts].sort((a, b) => a - b);
    const runAt = (runs: readonly TextTree[], offset: number) => {
      let start = 0;
      for (const run of runs) {
        const end = start + (run.text?.length ?? 0);
        if (offset < end) return { run, start };
        start = end;
      }
      return undefined;
    };
    const full = text(into.content);
    const pieces: TextTree[] = [];
    for (let i = 0; i + 1 < ordered.length; i++) {
      const from = ordered[i]!;
      const to = ordered[i + 1]!;
      if (to <= from) continue;
      const base = runAt(into.content, from)!.run;
      const mine = runAt(written, from)?.run;
      let marks = [...(base.marks ?? [])];
      for (const mark of mine?.marks ?? []) {
        if (!fields.has(mark.type)) continue;
        const current = marks.find((item) => item.type === mark.type);
        if (sameMark(current, mark)) continue;
        if (!changed.has(mark.type))
          changed.set(
            mark.type,
            (mark.attrs.value ?? null) as CrystalAttrValue,
          );
        marks = [...marks.filter((item) => item.type !== mark.type), mark];
      }
      pieces.push({ ...base, text: full.slice(from, to), marks });
    }
    return { ...into, content: pieces };
  };
  return { tree: visit(target, own), changed };
}

/**
 * A run's own typography beside the Text's: after a Text style was lowered onto every run (or a
 * plain value was put on every run), each run that states its own value for one of those fields
 * (`<span weight={600}>`, `<b>`) keeps it, as the inspector keeps a selection's value. A field a
 * run overrides no longer follows the style: its part binding is removed, as the inspector
 * unbinds a field before it writes a selection's value, and the other runs keep the style's
 * value as their own. `written` is the text as written, before the style was lowered.
 *
 * `fields` are the engine fields to keep: the style's parts, and the fields a plain value set on
 * every run (whose binding is already gone).
 */
export function keepRunTypography(
  node: Readonly<{
    id: string;
    attrs: Readonly<Record<string, CrystalAttrValue>>;
    text: CrystalTextDoc | null;
  }>,
  written: CrystalTextDoc | null,
  fields: ReadonlySet<string>,
): {
  attrs: Record<string, CrystalAttrValue>;
  text: CrystalTextDoc | null;
  detached: ParseDetached[];
} {
  const attrs: Record<string, CrystalAttrValue> = { ...node.attrs };
  if (!node.text || !written || fields.size === 0)
    return { attrs, text: node.text, detached: [] };
  const { tree, changed } = withOwnRunMarks(
    node.text as unknown as TextTree,
    written as unknown as TextTree,
    fields,
  );
  if (changed.size === 0) return { attrs, text: node.text, detached: [] };
  const bind: Record<string, CrystalAttrValue> = record(attrs.bind)
    ? { ...attrs.bind }
    : {};
  const detached: ParseDetached[] = [];
  for (const [field, value] of changed) {
    const attr = TEXT_FIELD_ATTRS.get(field);
    const key = `text:${field}`;
    const leg = bind[key];
    if (attr === undefined || !record(leg) || typeof leg.subField !== 'string')
      continue;
    const source = typeof leg.source === 'string' ? leg.source : null;
    delete bind[key];
    detached.push({
      nodeId: node.id,
      attr,
      field,
      value,
      source,
      scope: 'run',
      message: `${attr} ${describe(value)} on part of this Text overrides ${source ?? 'its style'} there; the rest of the Text keeps the style's ${attr} as its own value, no longer following the token`,
    });
  }
  if (Object.keys(bind).length) attrs.bind = bind;
  else delete attrs.bind;
  return { attrs, text: canonicalizeTextDoc(tree), detached };
}

/** Engine text field → the Text attribute that writes it (`fontWeight` → `weight`). */
export const TEXT_FIELD_ATTRS: ReadonlyMap<string, string> = new Map(
  Object.entries(INLINE_TEXT_FIELDS).map(([attr, field]) => [field, attr]),
);

/** The engine fields a Text style binds on `attrs`: each `text:<field>` part with a `subField`. */
export function styleFields(
  attrs: Readonly<Record<string, CrystalAttrValue>>,
): Set<string> {
  const fields = new Set<string>();
  if (!record(attrs.bind)) return fields;
  for (const [key, leg] of Object.entries(attrs.bind))
    if (
      key.startsWith('text:') &&
      record(leg) &&
      typeof leg.subField === 'string'
    )
      fields.add(key.slice('text:'.length));
  return fields;
}

/** The engine fields plain Text attributes `values` write (`size` → `fontSize`). */
export function overriddenFields(
  values: Readonly<Record<string, CrystalAttrValue>>,
): Set<string> {
  return new Set(
    Object.keys(values)
      .filter(isTextField)
      .map((attr) => INLINE_TEXT_FIELDS[attr]),
  );
}

/**
 * Whether a Text follows any Token for its typography: a `text:` binding is left, or a plain
 * value just took a field over from one. Only then is a plain value on it worth reporting.
 */
export function textBound(
  attrs: Readonly<Record<string, CrystalAttrValue>>,
  detached: readonly ParseDetached[],
): boolean {
  return (
    detached.some((entry) => entry.source !== null) ||
    (record(attrs.bind) &&
      Object.keys(attrs.bind).some((key) => key.startsWith('text:')))
  );
}

/**
 * `target` with the `fields` marks each run of `written` states on the same characters, the
 * other runs keeping `target`'s: how a field bound to its own Token beside a Text style keeps the
 * values its runs hold rather than the style's.
 */
export function withWrittenRunMarks(
  target: CrystalTextDoc | null,
  written: CrystalTextDoc | null,
  fields: ReadonlySet<string>,
): CrystalTextDoc | null {
  if (!target || !written || fields.size === 0) return target;
  const { tree, changed } = withOwnRunMarks(
    target as unknown as TextTree,
    written as unknown as TextTree,
    fields,
  );
  return changed.size ? canonicalizeTextDoc(tree) : target;
}
