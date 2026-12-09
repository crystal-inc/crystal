import { resolve, sep } from 'node:path';

/** Let Vite invalidate its resolver when a served workspace package gains a file. */
export function watchWorkspaceSourcesPlugin(workspaceRoot: string) {
  const packages =
    resolve(workspaceRoot, 'packages').split(sep).join('/') + '/';
  const subscribed = new Set<string>();
  let watcher: { add(path: string): unknown };
  return {
    name: 'crystal:watch-workspace-sources',
    apply: 'serve' as const,
    configureServer(server: { watcher: typeof watcher }) {
      watcher = server.watcher;
      subscribed.clear();
    },
    transform(_code: string, id: string) {
      if (!watcher || !id.startsWith(packages)) return;
      const source = /^((?:[^/]+\/){1,2}src)\//.exec(
        id.slice(packages.length),
      )?.[1];
      if (!source || subscribed.has(source)) return;
      // Vite already watches each loaded file outside its app root. Watching
      // the source directory also delivers create events for unloaded siblings.
      subscribed.add(source);
      watcher.add(packages + source);
    },
  };
}
