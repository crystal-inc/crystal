import path from 'node:path';

const normalize = value => value.replaceAll('\\', '/');
/** `apps/server` is a symlink into the private `crystal-server` submodule. */
const PRIVATE_SERVER = /(^|\/)(apps\/server|\.private\/crystal-server)(\/|$)/;

function importPath(source, filename) {
  if (source.startsWith('.')) return normalize(path.resolve(path.dirname(filename), source));
  return normalize(source);
}

const rule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      private:
        'apps/server is the private crystal-server submodule, absent from public checkouts and CI. ' +
        'Depend on its contract (@repo/api-contracts) or a local fake; a test of server code belongs in crystal-server.',
    },
  },
  create(context) {
    const filename = normalize(context.getFilename());
    // The server's own modules reach each other freely.
    if (PRIVATE_SERVER.test(filename)) return {};
    function check(node, source) {
      if (typeof source !== 'string') return;
      // `server` is the private package's workspace name.
      if (/^server(\/|$)/.test(source) || PRIVATE_SERVER.test(importPath(source, filename)))
        context.report({ node, messageId: 'private' });
    }
    return {
      ImportDeclaration: node => check(node, node.source.value),
      ExportNamedDeclaration: node => check(node, node.source?.value),
      ExportAllDeclaration: node => check(node, node.source.value),
      ImportExpression: node => check(node, node.source.value),
      TSImportType: node => check(node, node.source.value),
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require')
          check(node, node.arguments[0]?.value);
      },
    };
  },
};

/**
 * Public code, its tests included, never imports the private server: a checkout without
 * crystal-server access (public CI among them) could not resolve it.
 *
 * @returns {import('eslint').Linter.Config}
 */
export function privateServerBoundaryGuard() {
  return {
    files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
    plugins: { 'private-server': { rules: { 'no-import': rule } } },
    rules: { 'private-server/no-import': 'error' },
  };
}
