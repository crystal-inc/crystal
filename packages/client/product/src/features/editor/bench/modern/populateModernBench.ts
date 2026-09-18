import type { SceneGraph } from '@repo/engine/scene';
import {
  parseTokenId,
  type Token,
  type TokenStore,
  type TokenThemeStore,
} from '@repo/engine/tokens';
import {
  atomicWithBinaryResources,
  type WorkspaceBinaryResourceBundle,
  type WorkspaceDoc,
} from '@repo/workspace';
import {
  MODERN_BENCH_SCENES,
  MODERN_BENCH_VERSION,
  type ModernBenchSceneId,
} from './catalog';
import { addModernBoard, addModernLibrary } from './sceneNodes';

function requireSuccess(result: { ok: boolean }, operation: string): void {
  if (!result.ok) throw new Error(`Cannot prepare benchmark: ${operation}`);
}

function seedTokens(tokens: TokenStore, themes: TokenThemeStore): void {
  for (const [id, name] of [
    ['modern-base', 'Benchmark / Base'],
    ['modern-light', 'Benchmark / Light'],
    ['modern-dark', 'Benchmark / Dark'],
  ]) {
    requireSuccess(
      tokens.addSet({ id: id!, name: name!, tokens: {} }),
      'create token set',
    );
  }
  const put = (
    setId: string,
    id: string,
    path: string,
    type: Token['type'],
    source: string,
  ) => {
    const tokenId = parseTokenId(id);
    requireSuccess(
      tokens.setToken(setId, tokenId, {
        id: tokenId,
        setId,
        path,
        name: path,
        type,
        value: { type, source },
      }),
      `create ${path}`,
    );
  };
  put('modern-base', 'modern-width', 'size.base', 'sizing', '260px');
  put(
    'modern-base',
    'modern-card-width',
    'card.width',
    'sizing',
    '{size.base}',
  );
  put('modern-base', 'modern-gap', 'space.card', 'spacing', '10px');
  put('modern-base', 'modern-blur', 'shadow.blur', 'sizing', '8px');
  put(
    'modern-light',
    'modern-light-surface',
    'surface.card',
    'color',
    '#ffffff',
  );
  put('modern-dark', 'modern-dark-surface', 'surface.card', 'color', '#202838');
  requireSuccess(
    themes.createGroup({ id: 'modern-scheme', name: 'Benchmark scheme' }),
    'create theme group',
  );
  for (const scheme of ['light', 'dark'] as const) {
    requireSuccess(
      themes.createTokenTheme({
        id: `modern-${scheme}`,
        name: scheme === 'light' ? 'Light' : 'Dark',
        groupId: 'modern-scheme',
        sets: [
          { setId: 'modern-base', status: 'enabled' },
          {
            setId: 'modern-light',
            status: scheme === 'light' ? 'enabled' : 'disabled',
          },
          {
            setId: 'modern-dark',
            status: scheme === 'dark' ? 'enabled' : 'disabled',
          },
        ],
      }),
      'create theme',
    );
  }
  requireSuccess(
    themes.selectTokenTheme('modern-scheme', 'modern-light'),
    'select light theme',
  );
}

/** Same authored graph on both hosts. Yield boundaries are setup work, never frame samples. */
export function* buildModernBenchGraph(
  graph: SceneGraph,
  sceneId: ModernBenchSceneId,
  imageIds: readonly string[],
): Generator<number> {
  if (graph.getAllNodes().size !== 0)
    throw new Error('Modern benchmark requires an empty graph');
  if (imageIds.length === 0)
    throw new Error('Modern benchmark requires registered images');
  graph.batchUpdate(() => addModernLibrary(graph));
  yield 100;
  const boardCount = MODERN_BENCH_SCENES[sceneId].boards;
  // Amortize document/index observer work across 1k nodes while keeping
  // cancellation and progress available between bounded chunks.
  for (let start = 0; start < boardCount; start += 10) {
    const end = Math.min(start + 10, boardCount);
    graph.batchUpdate(() => {
      for (let index = start; index < end; index++) {
        addModernBoard(graph, index, imageIds);
      }
    });
    yield 100 + end * 100;
  }
}

interface PrepareOptions {
  reset?: boolean;
  reuseExisting?: boolean;
  signal?: AbortSignal;
  onProgress?: (nodes: number) => void;
  yieldControl?: () => Promise<void>;
}

// atomic supports reentrant calls; separate screen lifetimes must instead wait
// for the previous setup's commit/rollback before inspecting the same document.
const preparationTails = new WeakMap<WorkspaceDoc, Promise<void>>();

export function populateModernBench(
  doc: WorkspaceDoc,
  sceneId: ModernBenchSceneId,
  resources: WorkspaceBinaryResourceBundle,
  options: PrepareOptions = {},
): Promise<'created' | 'reused'> {
  const previous = preparationTails.get(doc) ?? Promise.resolve();
  const result = previous.then(() => prepare(doc, sceneId, resources, options));
  const tail = result.then(
    () => {},
    () => {},
  );
  preparationTails.set(doc, tail);
  void tail.then(() => {
    if (preparationTails.get(doc) === tail) preparationTails.delete(doc);
  });
  return result;
}

async function prepare(
  doc: WorkspaceDoc,
  sceneId: ModernBenchSceneId,
  resources: WorkspaceBinaryResourceBundle,
  options: PrepareOptions,
): Promise<'created' | 'reused'> {
  const page = doc.getPages()[0];
  const graph = page?.sceneGraph;
  if (!page || !graph) throw new Error('Benchmark workspace has no page');
  return atomicWithBinaryResources(
    doc,
    'Build modern benchmark',
    resources,
    async () => {
      options.signal?.throwIfAborted();
      const namespace = 'crystal.benchmark';
      const key = 'modern-scene';
      const completed = `v${MODERN_BENCH_VERSION}:${sceneId}:complete`;
      const manifest = doc.pluginData.readShared(doc.id, namespace, key);
      const writeManifest = (value: string) =>
        requireSuccess(
          doc.pluginData.writeShared({
            targetId: doc.id,
            namespace,
            key,
            value,
          }),
          'record benchmark preparation state',
        );
      // Inspect after the prior preparation has committed or rolled back.
      // A durable document attachment also distinguishes a process crash mid-build
      // from an intentionally edited, complete fixture (whose count may differ).
      const occupied =
        graph.getAllNodes().size !== 0 ||
        doc.tokenStore.getSets().size !== 0 ||
        doc.tokenThemeStore.getGroups().size !== 0;
      if (!options.reset && options.reuseExisting && manifest === completed)
        return 'reused';
      if (!options.reset && !options.reuseExisting && occupied) {
        throw new Error('Modern benchmark requires an empty workspace');
      }
      writeManifest(`v${MODERN_BENCH_VERSION}:${sceneId}:building`);
      if (options.reset || occupied) {
        graph.batchUpdate(() => {
          for (const rootId of [...graph.getRootIds()])
            graph.removeNode(rootId);
        });
        for (const id of [...doc.tokenThemeStore.getGroups().keys()])
          doc.tokenThemeStore.deleteGroup(id);
        for (const id of [...doc.tokenStore.getSets().keys()])
          doc.tokenStore.removeSet(id);
      }
      seedTokens(doc.tokenStore, doc.tokenThemeStore);
      for (const count of buildModernBenchGraph(
        graph,
        sceneId,
        resources.images.map((image) => image.id),
      )) {
        options.signal?.throwIfAborted();
        options.onProgress?.(count);
        await options.yieldControl?.();
        options.signal?.throwIfAborted();
      }
      writeManifest(completed);
      return 'created';
    },
  );
}
