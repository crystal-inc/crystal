/**
 * Gives every MDX body its own Markdown, as a second export (`markdown`)
 * beside the component, so what an agent reads is written once, in the file
 * the page is rendered from.
 *
 * The text is the file's, word for word, with each of the site's components
 * (components/docs/mdx.tsx) written the way Markdown would say it. One that
 * is not written here fails the build, rather than leave a hole in a page.
 */
const COMPONENTS = {
  Steps: (node, write) => write.blocks(node),
  Callout: (node, write) => {
    const title = attribute(node, 'title');
    const text = [title && `**${title}**`, write.blocks(node)]
      .filter(Boolean)
      .join('\n\n');
    return text
      .split('\n')
      .map((line) => `> ${line}`.trimEnd())
      .join('\n');
  },
  Kbd: (node) => `\`${attribute(node, 'keys')}\``,
  Figure: (node) =>
    [
      `![${attribute(node, 'alt')}](/docs/figures/${attribute(node, 'id')}.webp)`,
      attribute(node, 'caption'),
    ]
      .filter(Boolean)
      .join('\n\n'),
  // Links with no words: lib/markdown/page-markdown.ts has each page's title.
  Related: (node) =>
    attribute(node, 'pages')
      .map((page) => `- [](/docs/${page})`)
      .join('\n'),
};

/** An attribute's value: a string, or a list of them written in braces. */
function attribute(node, name) {
  const found = node.attributes.find((entry) => entry.name === name);
  if (!found || typeof found.value === 'string') return found?.value;
  const expression = found.value?.data?.estree?.body[0]?.expression;
  const values = expression?.elements?.map((element) => element.value);
  if (values?.every((value) => typeof value === 'string')) return values;
  throw new Error(
    `<${node.name}> has a "${name}" that is not a string or a list of them.`,
  );
}

const isElement = (node) =>
  node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement';

const isCode = (node) =>
  node.type === 'mdxFlowExpression' || node.type === 'mdxTextExpression';

/** The Markdown of a parsed body: its source with the components replaced. */
function markdownOf(tree, source) {
  const write = {
    /** A node's own source, with what it holds written in place. */
    node(node) {
      if (node.type === 'mdxjsEsm') return '';
      if (isCode(node)) {
        const [statement] = node.data?.estree?.body ?? [];
        if (!statement) return ''; // A comment.
        // A space prettier keeps at a line's end: {' '}.
        const text = statement.expression?.value;
        if (typeof text === 'string') return text;
        throw new Error(`{${node.value}} has no Markdown.`);
      }
      // An HTML element is Markdown as it stands; a component is not.
      if (isElement(node) && /^[A-Z]/.test(node.name ?? '')) {
        if (!Object.hasOwn(COMPONENTS, node.name)) {
          throw new Error(
            `<${node.name}> has no Markdown: write it in remark-markdown-export.mjs.`,
          );
        }
        return COMPONENTS[node.name](node, write);
      }
      let text = '';
      let at = node.position.start.offset;
      for (const child of node.children ?? []) {
        text += source.slice(at, child.position.start.offset);
        text += write.node(child);
        at = child.position.end.offset;
      }
      return text + source.slice(at, node.position.end.offset);
    },
    /** What a component wraps, a block after another, out of its indent. */
    blocks(node) {
      return node.children
        .map((child) => {
          const indent = child.position.start.column - 1;
          const text = write.node(child);
          return indent
            ? text.replaceAll(new RegExp(`^ {1,${indent}}`, 'gm'), '')
            : text;
        })
        .filter(Boolean)
        .join('\n\n');
    },
  };
  return write.blocks(tree);
}

export default function remarkMarkdownExport() {
  return (tree, file) => {
    const value = markdownOf(tree, String(file));
    tree.children.push({
      type: 'mdxjsEsm',
      value: '',
      data: {
        estree: {
          type: 'Program',
          sourceType: 'module',
          comments: [],
          body: [
            {
              type: 'ExportNamedDeclaration',
              specifiers: [],
              source: null,
              attributes: [],
              declaration: {
                type: 'VariableDeclaration',
                kind: 'const',
                declarations: [
                  {
                    type: 'VariableDeclarator',
                    id: { type: 'Identifier', name: 'markdown' },
                    init: { type: 'Literal', value },
                  },
                ],
              },
            },
          ],
        },
      },
    });
  };
}
