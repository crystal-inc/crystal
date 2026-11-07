import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { MARKDOWN_REMARK_PLUGINS } from './markdownSyntax';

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

// Frozen syntax processor, not a content cache. Input/results live only in the call.
const parser = unified()
  .use(remarkParse)
  .use(MARKDOWN_REMARK_PLUGINS)
  .use(remarkRehype)
  .freeze();

/** Inspect emitted image nodes, so unused footnotes, code and autolinks cannot swallow a card. */
export function markdownImageReferences(
  text: string,
): readonly MarkdownImageReference[] {
  const tree = parser.runSync(parser.parse(text));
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
