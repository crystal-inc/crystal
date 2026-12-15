import { asPureReference } from '@repo/engine/tokens';
import { sameCanonical } from '../model/canonical';
import type {
  CrystalAttrValue,
  CrystalDocument,
  CrystalNode,
} from '../model/types';
import { lowerCompositeReferences } from './compositeReferences';
import { canonicalizeTextDoc } from './richText';
import { createTextTokenContext } from './tokenContext';
import { INLINE_TEXT_FIELDS } from './inlineReferences';
import { overrideTypographyFields } from './typographyOverrides';

/** Engine text field → the Text attribute that writes it (`fontSize` → `size`). */
const TEXT_FIELD_ATTRS: ReadonlyMap<string, string> = new Map(
  Object.entries(INLINE_TEXT_FIELDS).map(([attr, field]) => [field, attr]),
);

/** The one plain value (no Token) every run of `text` holds for mark `type`, if there is one. */
function uniformPlainMark(
  text: unknown,
  type: string,
): CrystalAttrValue | undefined {
  const values: unknown[] = [];
  const visit = (node: unknown): void => {
    if (!record(node)) return;
    if (node.type === 'text') {
      const mark = Array.isArray(node.marks)
        ? node.marks.find((item) => record(item) && item.type === type)
        : undefined;
      values.push(
        record(mark) && record(mark.attrs) && mark.attrs.tokenRef == null
          ? mark.attrs.value
          : undefined,
      );
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(text);
  const first = values[0];
  if (
    first === undefined ||
    !values.every((value) =>
      sameCanonical(value as CrystalAttrValue, first as CrystalAttrValue),
    )
  )
    return undefined;
  return first as CrystalAttrValue;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Only materialized fields owned by the shorthand may disappear from the read view. */
function inheritedText(value: unknown, fields: ReadonlySet<string>): unknown {
  if (!record(value)) return value;
  const result = { ...value };
  if (Array.isArray(value.content))
    result.content = value.content.map((child) => inheritedText(child, fields));
  if (Array.isArray(value.marks)) {
    result.marks = value.marks.filter(
      (mark) =>
        !(
          record(mark) &&
          typeof mark.type === 'string' &&
          fields.has(mark.type) &&
          record(mark.attrs) &&
          mark.attrs.tokenRef == null
        ),
    );
  }
  if (value.type === 'paragraph' && record(value.attrs)) {
    const attrs = { ...value.attrs };
    for (const field of ['paragraphSpacing', 'paragraphIndent']) {
      if (fields.has(field)) attrs[field] = 0;
    }
    result.attrs = attrs;
  }
  return result;
}

export interface AgentReferenceView {
  node(node: CrystalNode): CrystalNode;
  dispose(): void;
}

/** One synchronous print/window owns this memo; valid only for its immutable document. */
export function createAgentReferenceView(
  document: CrystalDocument,
): AgentReferenceView {
  const memo = new WeakMap<CrystalNode, CrystalNode>();
  let tokens: ReturnType<typeof createTextTokenContext> | undefined;

  const compact = (node: CrystalNode): CrystalNode => {
    if (node.type !== 'text' || !node.text || !record(node.attrs.bind))
      return node;
    const bindings = node.attrs.bind;
    const sources = new Set<string>();
    for (const [key, binding] of Object.entries(bindings)) {
      if (
        record(binding) &&
        typeof binding.source === 'string' &&
        typeof binding.subField === 'string' &&
        key === `text:${binding.subField}` &&
        asPureReference(binding.source) !== null
      )
        sources.add(binding.source);
    }
    if (sources.size !== 1) return node;
    const source = [...sources][0]!;
    tokens ??= createTextTokenContext(document);
    const snapshot = tokens.forNode(node);
    if (snapshot.values.get(asPureReference(source)!)?.type !== 'typography')
      return node;
    const attrs: Record<string, CrystalAttrValue> = {
      ...node.attrs,
      typography: source,
    };
    delete attrs.bind;
    // Reuse the write pipeline to prove that the shorthand reconstructs this exact state.
    const expanded = lowerCompositeReferences({
      node: { ...node, attrs },
      fallback: node,
      tokenSnapshot: snapshot,
      baseFontSize: document.baseFontSize,
    });
    const expected = expanded.node.attrs.bind;
    if (expanded.errors.length || !record(expected)) return node;
    const fields = new Set<string>();
    const remaining: Record<string, CrystalAttrValue> = { ...bindings };
    // A part the style defines but this Text no longer binds is a property it overrides with
    // one plain value on every run: it prints beside the style, as it is written.
    const overrides: Record<string, CrystalAttrValue> = {};
    for (const [key, binding] of Object.entries(expected)) {
      if (!key.startsWith('text:')) return node;
      const field = key.slice('text:'.length);
      if (bindings[key] === undefined) {
        const attr = TEXT_FIELD_ATTRS.get(field);
        const value = attr ? uniformPlainMark(node.text, field) : undefined;
        if (attr === undefined || value === undefined) return node;
        overrides[attr] = value;
      } else if (!sameCanonical(bindings[key], binding)) return node;
      fields.add(field);
      delete remaining[key];
    }
    const restated = Object.keys(overrides).length
      ? overrideTypographyFields(expanded.node, overrides).text
      : expanded.node.text;
    if (!sameCanonical(restated, node.text)) return node;
    Object.assign(attrs, overrides);
    if (
      !fields.size ||
      Object.entries(remaining).some(
        ([key, binding]) =>
          key.startsWith('text:') &&
          record(binding) &&
          binding.source === source &&
          binding.subField !== undefined,
      )
    )
      return node;
    if (Object.keys(remaining).length) attrs.bind = remaining;
    return {
      ...node,
      attrs,
      text: canonicalizeTextDoc(inheritedText(node.text, fields)),
    };
  };

  return {
    node(node) {
      const previous = memo.get(node);
      if (previous) return previous;
      const result = compact(node);
      memo.set(node, result);
      return result;
    },
    dispose() {
      tokens?.dispose();
    },
  };
}
