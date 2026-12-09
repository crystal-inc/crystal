import { transformAsync, types as t, type PluginObj } from '@babel/core';
import { relative } from 'node:path';
import type { Plugin } from 'vite';

const inspected =
  /\/(?:packages\/(?:crystal-format|design-render|engine|renderer|workspace)\/src|packages\/client\/product\/src\/features\/(?:agent|workspace-preview|editor\/core)|apps\/native\/src\/host)\//;

/** Instrument actual calls in a separate diagnostic bundle. Nothing is injected into a release or a timing baseline. */
export function agentFunctionTimings(root: string): Plugin {
  return {
    name: 'crystal:agent-function-timings',
    apply: (_, env) =>
      env.mode === 'e2e' && process.env.CRYSTAL_PERF_FUNCTIONS === '1',
    enforce: 'pre',
    async transform(code, id) {
      if (
        (!inspected.test(id) && !id.endsWith('/yjs/dist/yjs.mjs')) ||
        !/\.(?:tsx?|m?js)$/.test(id) ||
        id.endsWith('.worker.ts') ||
        id.endsWith('.d.ts')
      )
        return;
      const file = relative(root, id);
      const instrument: PluginObj = {
        visitor: {
          Function: {
            exit(path) {
              const node = path.node;
              if (!node.body || !node.loc || node.generator) return;
              const owner = path.parent;
              const key =
                'id' in node && node.id
                  ? node.id
                  : 'key' in node
                    ? node.key
                    : t.isVariableDeclarator(owner)
                      ? owner.id
                      : t.isObjectProperty(owner)
                        ? owner.key
                        : null;
              const name = t.isIdentifier(key)
                ? key.name
                : t.isStringLiteral(key)
                  ? key.value
                  : '<callback>';
              const { line, column } = node.loc.start;
              const label = file + ':' + line + ':' + (column + 1) + ' ' + name;
              const body = t.isBlockStatement(node.body)
                ? node.body
                : t.blockStatement([t.returnStatement(node.body)]);
              node.body = body;
              const close = path.scope.generateUidIdentifier('finishTiming');
              const begin = t.optionalCallExpression(
                t.memberExpression(
                  t.identifier('globalThis'),
                  t.identifier('__crystalTimeFunction'),
                ),
                [t.stringLiteral(label), t.booleanLiteral(node.async === true)],
                true,
              );
              body.body = [
                t.variableDeclaration('const', [
                  t.variableDeclarator(close, begin),
                ]),
                t.tryStatement(
                  t.blockStatement(body.body),
                  null,
                  t.blockStatement([
                    t.expressionStatement(
                      t.optionalCallExpression(close, [], true),
                    ),
                  ]),
                ),
              ];
            },
          },
        },
      };
      const built = await transformAsync(code, {
        filename: id,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        parserOpts: {
          plugins: id.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'],
        },
        plugins: [instrument],
      });
      if (built?.code) return { code: built.code, map: built.map };
    },
  };
}
