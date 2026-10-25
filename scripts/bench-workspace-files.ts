import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BENCH_WORKSPACE_SCENES } from '../packages/client/product/src/features/editor/bench/workspaces/benchWorkspaces';
import { BENCH_WORKSPACES_DIR } from './bench-workspaces';

type Next = () => void;
export function benchWorkspaceFileMiddleware(directory = BENCH_WORKSPACES_DIR) {
  return (request: IncomingMessage, response: ServerResponse, next: Next) => {
    const path = request.url?.split('?')[0];
    if (!path?.startsWith('/__dev/bench-workspaces/')) return next();
    const scene = BENCH_WORKSPACE_SCENES.find(
      ({ sceneId }) => path === `/__dev/bench-workspaces/${sceneId}.crystal`,
    );
    if (!scene || request.method !== 'GET') {
      response.statusCode = 404;
      response.end('Unknown benchmark file');
      return;
    }
    response.setHeader('Cache-Control', 'no-store');
    void readFile(join(directory, `${scene.sceneId}.crystal`)).then(
      (bytes) => {
        response.setHeader('Content-Type', 'application/zip');
        response.end(bytes);
      },
      () => {
        response.statusCode = 503;
        response.end(
          'Prepare benchmark templates with the local development launcher.',
        );
      },
    );
  };
}
/** Vite never installs this middleware in a build or production server. */
export function benchWorkspaceFilesPlugin(directory = BENCH_WORKSPACES_DIR) {
  return {
    name: 'crystal:prepared-bench-files',
    apply: 'serve' as const,
    configureServer(server: {
      middlewares: {
        use(handler: ReturnType<typeof benchWorkspaceFileMiddleware>): unknown;
      };
    }) {
      server.middlewares.use(benchWorkspaceFileMiddleware(directory));
    },
  };
}
