import { defaultRemarkPlugins } from 'streamdown';

type MarkdownNode = {
  type: string;
  children?: MarkdownNode[];
};

function remarkSkipHtml() {
  // Streamdown otherwise escapes HTML before skipHtml can discard it.
  return function removeHtml(node: MarkdownNode) {
    if (!node.children) return;
    node.children = node.children.filter((child) => child.type !== 'html');
    node.children.forEach(removeHtml);
  };
}

/** Rendering and artifact placement share one Markdown grammar and preprocessing. */
export const MARKDOWN_REMARK_PLUGINS = [
  ...Object.values(defaultRemarkPlugins),
  remarkSkipHtml,
];
