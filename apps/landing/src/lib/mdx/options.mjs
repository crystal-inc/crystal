import remarkGfm from 'remark-gfm';
import rehypeHeadingAnchors from './rehype-heading-anchors.mjs';
import remarkMarkdownExport from './remark-markdown-export.mjs';

/** How the site compiles MDX: its build and its tests read this one list. */
export const MDX_OPTIONS = {
  remarkPlugins: [remarkGfm, remarkMarkdownExport],
  rehypePlugins: [rehypeHeadingAnchors],
};
