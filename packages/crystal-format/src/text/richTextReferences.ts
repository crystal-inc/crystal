import { bindingTargetKey } from '@repo/engine/tokens';
import { hexToRgba, solidFill, type Fill } from '@repo/paint';
import type { CrystalAttrValue, CrystalTextDoc } from '../model/types';

export interface InlineTextReference {
  readonly source: string;
  readonly field: string;
}

interface TextNode {
  type: string;
  text?: string;
  content?: TextNode[];
  marks?: {
    type: string;
    attrs: { value: unknown; tokenRef: string | null; inlineSource?: string };
  }[];
}

function textRuns(doc: TextNode): { node: TextNode; from: number }[] {
  const runs: { node: TextNode; from: number }[] = [];
  const visit = (node: TextNode, from: number): number => {
    if (node.type === 'text') {
      runs.push({ node, from });
      return node.text?.length ?? 0;
    }
    let size = 0;
    for (const child of node.content ?? [])
      size += visit(child, from + (node.type === 'doc' ? 0 : 1) + size);
    return size + (node.type === 'doc' ? 0 : 2);
  };
  visit(doc, 0);
  return runs;
}

/** Translate authoring spans into the same whole-text/range sources the Properties UI writes. */
export function lowerRichTextReferences(
  input: CrystalTextDoc,
  fallback: CrystalTextDoc | undefined,
  fallbackFills?: readonly Fill[],
): {
  doc: CrystalTextDoc;
  bindings: Record<string, CrystalAttrValue>;
  errors: string[];
} {
  if (
    !textRuns(input as TextNode).some(({ node }) =>
      node.marks?.some((mark) => mark.attrs.inlineSource !== undefined),
    )
  ) {
    return { doc: input, bindings: {}, errors: [] };
  }
  const doc = structuredClone(input) as TextNode;
  const runs = textRuns(doc);
  const prior = textRuns((fallback ?? { type: 'doc' }) as TextNode);
  const bindings: Record<string, CrystalAttrValue> = {};
  const fields = new Map<string, Set<string>>();
  const errors: string[] = [];
  let previousIndex = 0;
  for (const { node, from } of runs) {
    while (
      previousIndex < prior.length &&
      prior[previousIndex]!.from +
        (prior[previousIndex]!.node.text?.length ?? 0) <=
        from
    )
      previousIndex += 1;
    const candidate = prior[previousIndex];
    const old = candidate && candidate.from <= from ? candidate : undefined;
    for (const mark of node.marks ?? []) {
      const source = mark.attrs.inlineSource;
      if (source === undefined) continue;
      const oldMark = old?.node.marks?.find(
        (candidate) => candidate.type === mark.type,
      );
      if (mark.type === 'fills') {
        const oldFills = oldMark?.attrs.value as Fill[] | undefined;
        const inherited = oldFills ?? fallbackFills;
        const fill =
          inherited?.length === 1
            ? inherited[0]!
            : solidFill(hexToRgba('#000000'));
        const referenceId = fill.referenceId ?? `run-${from}`;
        mark.attrs.value = [{ ...fill, referenceId }];
        const key = bindingTargetKey({
          kind: 'fill',
          fillKey: referenceId,
          field: 'paint',
          range: { from, to: from + node.text!.length },
        });
        bindings[key] = { source };
      } else {
        if (oldMark !== undefined) mark.attrs.value = oldMark.attrs.value;
        const sources = fields.get(mark.type) ?? new Set<string>();
        sources.add(source);
        fields.set(mark.type, sources);
      }
    }
  }
  for (const [field, sources] of fields) {
    const source = [...sources][0]!;
    // The engine currently binds scalar typography to the whole Text, not individual runs.
    // Refuse partial scopes rather than quietly recolouring/restyling unrelated characters.
    const mixed =
      sources.size !== 1 ||
      runs.some(
        ({ node }) =>
          node.text?.trim() &&
          !node.marks?.some(
            (mark) => mark.type === field && mark.attrs.inlineSource === source,
          ),
      );
    if (mixed)
      errors.push(
        `${field}: inline token references must cover the whole Text; use separate Text nodes for independent typography`,
      );
    else bindings[`text:${field}`] = { source };
  }
  return { doc: doc as CrystalTextDoc, bindings, errors };
}
