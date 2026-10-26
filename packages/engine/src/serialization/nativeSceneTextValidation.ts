import { validateFill } from './nativeSceneComponentValidation';
import { textSchema } from '../nodes/text/schema';
import {
  createStandaloneTextFragment,
  textFragmentToPmJson,
  type TextDocJson,
} from '../nodes/text/textDocFragment';
import type { NativeTextComponentSnapshot } from './nativeSceneSnapshotTypes';
import { canonicalJsonStringify } from '@repo/shared';
import { MAX_TEXT_LINES } from '../nodes/text/maxLines';
import {
  assertArray,
  assertBoolean,
  assertEnum,
  assertExactKeys,
  assertNumber,
  assertPlainObject,
  assertString,
  validateRgba,
} from './nativeSceneValidationPrimitives';

const TEXT_KEYS = new Set([
  'autoResize',
  'verticalAlign',
  'textTruncation',
  'maxLines',
  'leadingTrim',
  'hangingPunctuation',
  'hangingList',
  'doc',
]);

export function validateText(
  value: unknown,
  label: string,
): asserts value is NativeTextComponentSnapshot {
  assertPlainObject(value, label);
  assertExactKeys(value, TEXT_KEYS, label);
  for (const key of TEXT_KEYS)
    if (!(key in value)) throw new Error(`${label}.${key} is required`);
  if (
    !['fixed', 'auto-height', 'auto-width', 'auto-both'].includes(
      value.autoResize as string,
    )
  )
    throw new Error(`${label}.autoResize is invalid`);
  if (!['top', 'middle', 'bottom'].includes(value.verticalAlign as string))
    throw new Error(`${label}.verticalAlign is invalid`);
  if (value.textTruncation !== 'none' && value.textTruncation !== 'ending')
    throw new Error(`${label}.textTruncation is invalid`);
  if (
    value.maxLines !== null &&
    (!Number.isInteger(value.maxLines) ||
      (value.maxLines as number) < 1 ||
      (value.maxLines as number) > MAX_TEXT_LINES)
  )
    throw new Error(`${label}.maxLines is invalid`);
  if (value.leadingTrim !== 'none' && value.leadingTrim !== 'cap-height')
    throw new Error(`${label}.leadingTrim is invalid`);
  if (
    typeof value.hangingPunctuation !== 'boolean' ||
    typeof value.hangingList !== 'boolean'
  )
    throw new Error(`${label} hanging flags are invalid`);
  validatePmJsonShape(value.doc, `${label}.doc`);
  validateUniquePmMarks(value.doc, `${label}.doc`);
  let parsed: ReturnType<typeof textSchema.nodeFromJSON>;
  try {
    parsed = textSchema.nodeFromJSON(value.doc);
    if (parsed.type !== textSchema.topNodeType)
      throw new Error('not a document');
  } catch (error) {
    throw new Error(`${label}.doc is not valid ProseMirror JSON`, {
      cause: error,
    });
  }
  const canonicalDoc = textFragmentToPmJson(
    createStandaloneTextFragment(parsed.toJSON() as TextDocJson),
  );
  if (
    canonicalJsonStringify(canonicalDoc) !== canonicalJsonStringify(value.doc)
  )
    throw new Error(`${label}.doc is not canonical ProseMirror JSON`);
}

function validateUniquePmMarks(value: unknown, label: string): void {
  const node = value as Record<string, unknown>;
  if (Array.isArray(node.marks)) {
    const seen = new Set<string>();
    for (const [index, mark] of node.marks.entries()) {
      const type = (mark as Record<string, unknown>).type as string;
      if (seen.has(type))
        throw new Error(
          `${label}.marks[${index}] is a non-canonical duplicate mark`,
        );
      seen.add(type);
    }
  }
  if (Array.isArray(node.content))
    node.content.forEach((child, index) =>
      validateUniquePmMarks(child, `${label}.content[${index}]`),
    );
}

function validatePmJsonShape(value: unknown, label: string): void {
  assertPlainObject(value, label);
  assertString(value.type, `${label}.type`);
  const allowedNodeTypes = [
    'doc',
    'paragraph',
    'text',
    'bullet_list',
    'ordered_list',
    'list_item',
  ];
  if (!allowedNodeTypes.includes(value.type))
    throw new Error(`${label}.type is invalid`);
  const allowedKeys =
    value.type === 'text'
      ? new Set(['type', 'text', 'marks'])
      : new Set(['type', 'attrs', 'content']);
  assertExactKeys(value, allowedKeys, label);
  if (value.type === 'text') {
    assertString(value.text, `${label}.text`);
    if (value.marks !== undefined) {
      assertArray(value.marks, `${label}.marks`);
      value.marks.forEach((mark, index) =>
        validatePmMark(mark, `${label}.marks[${index}]`),
      );
    }
    return;
  }
  if (value.attrs !== undefined) {
    assertPlainObject(value.attrs, `${label}.attrs`);
    const attrKeys =
      value.type === 'paragraph'
        ? [
            'textAlign',
            'paragraphSpacing',
            'paragraphIndent',
            'textWrapStrategy',
          ]
        : value.type === 'bullet_list'
          ? ['bulletStyle']
          : value.type === 'ordered_list'
            ? ['order']
            : value.type === 'list_item'
              ? ['listStyle', 'listSpacing']
              : [];
    assertExactKeys(value.attrs, new Set(attrKeys), `${label}.attrs`);
    if (value.type === 'paragraph') {
      if (value.attrs.textAlign !== undefined)
        assertEnum(
          value.attrs.textAlign,
          ['left', 'center', 'right', 'justify'],
          `${label}.attrs.textAlign`,
        );
      if (value.attrs.textWrapStrategy !== undefined)
        assertEnum(
          value.attrs.textWrapStrategy,
          ['wrap', 'balance', 'pretty'],
          `${label}.attrs.textWrapStrategy`,
        );
      for (const field of ['paragraphSpacing', 'paragraphIndent']) {
        if (value.attrs[field] !== undefined)
          assertNumber(value.attrs[field], `${label}.attrs.${field}`);
      }
    } else if (
      value.type === 'bullet_list' &&
      value.attrs.bulletStyle !== undefined
    ) {
      assertEnum(
        value.attrs.bulletStyle,
        ['dot', 'dash', 'circle'],
        `${label}.attrs.bulletStyle`,
      );
    } else if (
      value.type === 'ordered_list' &&
      value.attrs.order !== undefined
    ) {
      if (
        !Number.isInteger(value.attrs.order) ||
        (value.attrs.order as number) < 1
      )
        throw new Error(`${label}.attrs.order is invalid`);
    } else if (value.type === 'list_item') {
      if (value.attrs.listStyle !== undefined && value.attrs.listStyle !== null)
        assertEnum(
          value.attrs.listStyle,
          [
            'dot',
            'dash',
            'circle',
            'decimal',
            'lower-alpha',
            'upper-alpha',
            'lower-roman',
            'upper-roman',
          ],
          `${label}.attrs.listStyle`,
        );
      if (value.attrs.listSpacing !== undefined)
        assertNumber(value.attrs.listSpacing, `${label}.attrs.listSpacing`);
    }
  }
  if (value.content !== undefined) {
    assertArray(value.content, `${label}.content`);
    value.content.forEach((child, index) =>
      validatePmJsonShape(child, `${label}.content[${index}]`),
    );
  }
  validatePmContent(value, label);
}

function validatePmContent(
  value: Record<string, unknown>,
  label: string,
): void {
  const content = value.content as
    | readonly Record<string, unknown>[]
    | undefined;
  const childTypes = content?.map((child) => child.type) ?? [];
  switch (value.type) {
    case 'doc':
      if (
        childTypes.length === 0 ||
        childTypes.some(
          (type) =>
            type !== 'paragraph' &&
            type !== 'bullet_list' &&
            type !== 'ordered_list',
        )
      )
        throw new Error(`${label}.content must contain block nodes`);
      return;
    case 'paragraph':
      if (childTypes.some((type) => type !== 'text'))
        throw new Error(`${label}.content must contain text nodes`);
      return;
    case 'bullet_list':
    case 'ordered_list':
      if (
        childTypes.length === 0 ||
        childTypes.some((type) => type !== 'list_item')
      )
        throw new Error(`${label}.content must contain list items`);
      return;
    case 'list_item':
      if (
        childTypes[0] !== 'paragraph' ||
        childTypes
          .slice(1)
          .some(
            (type) =>
              type !== 'paragraph' &&
              type !== 'bullet_list' &&
              type !== 'ordered_list',
          )
      )
        throw new Error(`${label}.content must start with a paragraph`);
  }
}

function validatePmMark(value: unknown, label: string): void {
  assertPlainObject(value, label);
  assertExactKeys(value, new Set(['type', 'attrs']), label);
  assertString(value.type, `${label}.type`);
  if (!textSchema.marks[value.type])
    throw new Error(`${label}.type is invalid`);
  if (value.attrs !== undefined) {
    assertPlainObject(value.attrs, `${label}.attrs`);
    assertExactKeys(
      value.attrs,
      new Set(['value', 'tokenRef']),
      `${label}.attrs`,
    );
    if (
      value.attrs.tokenRef !== undefined &&
      value.attrs.tokenRef !== null &&
      typeof value.attrs.tokenRef !== 'string'
    ) {
      throw new Error(`${label}.attrs.tokenRef is invalid`);
    }
    validatePmMarkValue(value.type, value.attrs.value, `${label}.attrs.value`);
  }
}

function validatePmMarkValue(
  type: string,
  value: unknown,
  label: string,
): void {
  if (type === 'fills') {
    assertArray(value, label);
    value.forEach((fill, index) => validateFill(fill, `${label}[${index}]`));
    return;
  }
  if (['fontSize', 'fontWeight'].includes(type))
    return assertNumber(value, label);
  if (['fontFamily'].includes(type)) return assertString(value, label);
  if (type === 'fontStyle')
    return assertEnum(value, ['normal', 'italic'], label);
  if (type === 'textDecoration')
    return assertEnum(
      value,
      ['none', 'underline', 'strike', 'underline-strike'],
      label,
    );
  if (type === 'textCase')
    return assertEnum(
      value,
      ['none', 'upper', 'lower', 'title', 'small-caps'],
      label,
    );
  if (type === 'lineHeight' || type === 'letterSpacing') {
    assertPlainObject(value, label);
    assertExactKeys(value, new Set(['unit', 'value']), label);
    const units =
      type === 'lineHeight' ? ['auto', 'px', 'percent'] : ['px', 'percent'];
    assertEnum(value.unit, units, `${label}.unit`);
    if (value.unit === 'auto') {
      if (value.value !== undefined)
        throw new Error(`${label}.value is invalid for auto`);
    } else {
      assertNumber(value.value, `${label}.value`);
    }
    return;
  }
  if (['textDecorationOffset', 'textDecorationThickness'].includes(type)) {
    if (value !== null) assertNumber(value, label);
    return;
  }
  if (type === 'textDecorationSkipInk') {
    if (value !== null) assertBoolean(value, label);
    return;
  }
  if (type === 'textDecorationColor') {
    if (value !== null) validateRgba(value, label);
    return;
  }
  if (type === 'textDecorationStyle') {
    if (value !== null)
      assertEnum(value, ['solid', 'wavy', 'dotted', 'dashed'], label);
    return;
  }
  if (type === 'hyperlink') {
    if (value === null) return;
    assertPlainObject(value, label);
    assertExactKeys(value, new Set(['type', 'value']), label);
    assertEnum(value.type, ['url', 'node'], `${label}.type`);
    assertString(value.value, `${label}.value`);
    return;
  }
  // Total by construction. The caller has already accepted `type` because it
  // exists in `textSchema.marks`, so reaching here means the schema grew a mark
  // this closed contract does not describe. Falling through would admit its
  // value unvalidated — the snapshot must fail loudly instead.
  throw new Error(`${label} has no validator for mark type "${type}"`);
}
