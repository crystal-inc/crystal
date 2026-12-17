import { asPureReference } from '@repo/engine/tokens';
import { sameCanonical } from '../model/canonical';
import type {
  CrystalAttrs,
  CrystalAttrValue,
  CrystalDocument,
  CrystalNode,
} from '../model/types';
import { lowerCompositeReferences } from './compositeReferences';
import { canonicalizeTextDoc } from './richText';
import { createTextTokenContext } from './tokenContext';
import {
  keepRunTypography,
  overriddenFields,
  overrideTypographyFields,
  styleFields,
  TEXT_FIELD_ATTRS,
} from './typographyOverrides';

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

/** The mark of `type` the first run of `text` holds: what a lowered style put on every run. */
function firstMark(text: unknown, type: string): unknown {
  let found: unknown;
  const visit = (node: unknown): void => {
    if (found !== undefined || !record(node)) return;
    if (node.type === 'text' && Array.isArray(node.marks))
      found = node.marks.find((item) => record(item) && item.type === type);
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(text);
  return found;
}

/**
 * The text as the view prints it beside its style: a mark of one of `styled`'s fields that holds
 * exactly the style's value disappears (the style restates it); a run's own value stays.
 */
function inheritedText(
  value: unknown,
  styled: ReadonlyMap<string, unknown>,
  paragraphFields: ReadonlySet<string>,
): unknown {
  if (!record(value)) return value;
  const result = { ...value };
  if (Array.isArray(value.content))
    result.content = value.content.map((child) =>
      inheritedText(child, styled, paragraphFields),
    );
  if (Array.isArray(value.marks)) {
    result.marks = value.marks.filter((mark) => {
      if (!record(mark) || typeof mark.type !== 'string') return true;
      const style = styled.get(mark.type);
      return !(
        record(style) &&
        record(style.attrs) &&
        record(mark.attrs) &&
        mark.attrs.tokenRef == null &&
        style.attrs.tokenRef == null &&
        sameCanonical(
          mark.attrs.value as CrystalAttrValue,
          style.attrs.value as CrystalAttrValue,
        )
      );
    });
  }
  if (value.type === 'paragraph' && record(value.attrs)) {
    const attrs = { ...value.attrs };
    for (const field of ['paragraphSpacing', 'paragraphIndent']) {
      if (paragraphFields.has(field)) attrs[field] = 0;
    }
    result.attrs = attrs;
  }
  return result;
}

/** A binding of one field to a Token of its own (`{ source }`), not a Text style's part. */
function ownSource(value: unknown): boolean {
  return (
    record(value) &&
    typeof value.source === 'string' &&
    value.subField === undefined &&
    Object.keys(value).length === 1
  );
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
    // Per style field: still bound (the style restates it), overridden by one plain value on
    // every run (printed beside the style), overridden on some runs only (their spans print),
    // or bound to a Token of its own (printed as that field's reference).
    const styled = new Map<string, unknown>();
    const paragraphFields = new Set<string>();
    const remaining: Record<string, CrystalAttrValue> = { ...bindings };
    const overrides: Record<string, CrystalAttrValue> = {};
    let bound = 0;
    for (const [key, binding] of Object.entries(expected)) {
      if (!key.startsWith('text:')) return node;
      const field = key.slice('text:'.length);
      const own = bindings[key];
      if (own !== undefined && ownSource(own)) continue;
      if (own !== undefined && !sameCanonical(own, binding)) return node;
      if (own !== undefined) {
        bound++;
        delete remaining[key];
        paragraphFields.add(field);
      } else {
        const attr = TEXT_FIELD_ATTRS.get(field);
        if (attr === undefined) return node;
        const value = uniformPlainMark(node.text, field);
        if (value !== undefined) {
          // Every run holds it, so the Text states it once.
          overrides[attr] = value;
          styled.set(field, { attrs: { value, tokenRef: null } });
          continue;
        }
      }
      styled.set(field, firstMark(expanded.node.text, field));
    }
    if (
      !bound ||
      Object.entries(remaining).some(
        ([key, binding]) =>
          key.startsWith('text:') &&
          record(binding) &&
          binding.source === source &&
          binding.subField !== undefined,
      )
    )
      return node;
    const shown = canonicalizeTextDoc(
      inheritedText(node.text, styled, paragraphFields),
    );
    if (Object.keys(remaining).length) attrs.bind = remaining;
    // Read the view back through the write pipeline: it must reconstruct this exact state.
    const read = lowerCompositeReferences({
      node: { ...node, attrs, text: shown },
      fallback: node,
      tokenSnapshot: snapshot,
      baseFontSize: document.baseFontSize,
    });
    if (read.errors.length) return node;
    let back = read.node;
    const fields = styleFields(back.attrs);
    if (Object.keys(overrides).length) {
      const taken = overrideTypographyFields(back, overrides);
      back = { ...back, attrs: taken.attrs as CrystalAttrs, text: taken.text };
      for (const field of overriddenFields(overrides)) fields.add(field);
    }
    const kept = keepRunTypography(back, shown, fields);
    if (
      !sameCanonical(kept.attrs.bind ?? null, node.attrs.bind ?? null) ||
      !sameCanonical(kept.text, node.text)
    )
      return node;
    return { ...node, attrs: { ...attrs, ...overrides }, text: shown };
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
