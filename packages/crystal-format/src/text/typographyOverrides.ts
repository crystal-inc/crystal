import { asPureReference } from '@repo/engine/tokens';
import type { CrystalAttrValue, CrystalTextDoc } from '../model/types';
import { readTypographyValue } from './agentDialect/typography';
import { INLINE_TEXT_FIELDS } from './inlineReferences';
import { withTextRunValues, type RichTextProblem } from './richText';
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
  readonly message: string;
}

function record(
  value: CrystalAttrValue | undefined,
): value is Readonly<Record<string, CrystalAttrValue>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const isTextField = (attr: string): attr is keyof typeof INLINE_TEXT_FIELDS =>
  Object.hasOwn(INLINE_TEXT_FIELDS, attr);

/**
 * Whether a Text's written attributes bind it to a Typography Token: a `typography`
 * reference, or a `bind` holding a Text style's part (`text:<field>` with a `subField`).
 */
export function hasTypographyStyle(
  attrs: Readonly<Record<string, CrystalAttrValue>>,
): boolean {
  const typography = attrs.typography;
  if (
    typeof typography === 'string' &&
    typography.trim().startsWith('{') &&
    asPureReference(typography) !== null
  )
    return true;
  const bind = attrs.bind;
  return (
    record(bind) &&
    Object.entries(bind).some(
      ([key, source]) =>
        key.startsWith('text:') &&
        record(source) &&
        typeof source.subField === 'string',
    )
  );
}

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
          ? `${attr} ${describe(as)} is set on every run of this Text; its style defines no ${attr}`
          : `${attr} ${describe(as)} overrides ${source} for this Text; its other properties still follow the token`,
    });
  }
  if (Object.keys(bind).length) attrs.bind = bind;
  else delete attrs.bind;
  if (!node.text) return { attrs, text: node.text, detached, problems: [] };
  const runs = withTextRunValues(node.text, literals, dialect);
  return { attrs, text: runs.doc, detached, problems: runs.problems };
}
