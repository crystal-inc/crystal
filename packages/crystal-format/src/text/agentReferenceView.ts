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
    if (
      expanded.errors.length ||
      !record(expected) ||
      !sameCanonical(expanded.node.text, node.text)
    )
      return node;
    const fields = new Set<string>();
    const remaining: Record<string, CrystalAttrValue> = { ...bindings };
    for (const [key, binding] of Object.entries(expected)) {
      if (!key.startsWith('text:') || !sameCanonical(bindings[key], binding))
        return node;
      fields.add(key.slice('text:'.length));
      delete remaining[key];
    }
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
