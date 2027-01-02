import path from 'node:path';

const normalize = (value) => value.replaceAll('\\', '/');
const historyRoot = (value) => {
  const match = /(^|\/)compatibility(?=\/|$)/.exec(value);
  return match ? value.slice(0, match.index + match[0].length) : undefined;
};

function importPath(source, filename) {
  if (source.startsWith('.'))
    return normalize(path.resolve(path.dirname(filename), source));
  if (source.startsWith('@/')) {
    const src = filename.lastIndexOf('/src/');
    if (src !== -1) return filename.slice(0, src + 5) + source.slice(2);
  }
  return normalize(source);
}

function isPublicEntry(target, root) {
  const parts = target.slice(root.length).split('/').filter(Boolean);
  if (!parts.length) return true;
  return (
    parts.length <= 2 &&
    !parts.some((part) => /^v\d+(\.|$)/.test(part)) &&
    /^index(?:\.[cm]?[jt]sx?)?$/.test(parts.at(-1))
  );
}

const rule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      consumer:
        'UI and domain code consume the current model. Decode historical inputs at their storage/transport owner.',
      internal:
        'Historical implementations are private. Enter through the owner compatibility/index or compatibility/<contract>/index.',
      ui: 'Compatibility handlers stay independent of React and UI modules. Use the owning storage/command interface.',
    },
  },
  create(context) {
    const filename = normalize(context.getFilename());
    if (
      /(^|\/)(__tests__|testing)(\/|$)/.test(filename) ||
      /\.test\.[cm]?[jt]sx?$/.test(filename)
    )
      return {};
    const owner = historyRoot(filename);
    const isConsumer =
      /\.[jt]sx$/.test(filename) || /\/(ui|domain|operations)\//.test(filename);
    function check(node, source) {
      if (typeof source !== 'string') return;
      const target = importPath(source, filename);
      if (
        owner &&
        (/^(react|react-dom|@repo\/ui-kit|@repo\/shared\/react)(\/|$)/.test(
          source,
        ) ||
          /\/(ui|components)\//.test(target))
      ) {
        context.report({ node, messageId: 'ui' });
        return;
      }
      const targetOwner = historyRoot(target);
      if (!targetOwner) return;
      if (!owner && isConsumer) {
        context.report({ node, messageId: 'consumer' });
        return;
      }
      if (owner === targetOwner || isPublicEntry(target, targetOwner)) return;
      context.report({ node, messageId: 'internal' });
    }
    return {
      ImportDeclaration: (node) => check(node, node.source.value),
      ExportNamedDeclaration: (node) => check(node, node.source?.value),
      ExportAllDeclaration: (node) => check(node, node.source.value),
      ImportExpression: (node) => check(node, node.source.value),
      TSImportType: (node) => check(node, node.source.value),
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require')
          check(node, node.arguments[0]?.value);
      },
    };
  },
};

/** @returns {import('eslint').Linter.Config} */
export function compatibilityBoundaryGuard() {
  return {
    files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
    plugins: { compatibility: { rules: { 'owner-ingress': rule } } },
    rules: { 'compatibility/owner-ingress': 'error' },
  };
}
