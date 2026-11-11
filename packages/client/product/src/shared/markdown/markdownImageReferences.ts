import { markdownDocument } from './markdownDocument';

export interface MarkdownImageReference {
  readonly reference: string;
  readonly offset: number;
}
type MarkdownNode = {
  readonly tagName?: string;
  readonly properties?: Record<string, unknown>;
  readonly children?: readonly MarkdownNode[];
  readonly position?: { readonly start: { readonly offset?: number } };
};

/** Inspect emitted image nodes, so unused footnotes, code and autolinks cannot swallow a card. */
export function markdownImageReferences(
  text: string,
): readonly MarkdownImageReference[] {
  const tree = markdownDocument(text);
  const images: MarkdownImageReference[] = [];
  const visit = (node: MarkdownNode): void => {
    const reference = node.properties?.src;
    const offset = node.position?.start.offset;
    if (
      node.tagName === 'img' &&
      typeof reference === 'string' &&
      offset !== undefined
    )
      images.push({ reference, offset });
    node.children?.forEach(visit);
  };
  visit(tree);
  return images;
}
