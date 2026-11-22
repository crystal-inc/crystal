import { WorkspaceDoc } from '@repo/workspace';
import {
  applyPatch,
  diff,
  fromWorkspace,
  parse,
  restoreAssets,
  unpack,
} from '@repo/crystal-format';
import {
  applyPreparedTokenStoreImport,
  prepareTokenStoreImport,
  serializeTokenStore,
} from '@repo/engine/tokens';
import backgroundUrl from '@/assets/img/bg.png?url';
import photoUrl from '@/assets/img/sample-profile.jpg?url';
import fontUrl from '@/assets/fonts/InterVariable.ttf?url';
import {
  TIME_EFFECT_PROGRAM,
  TIME_FILL_PROGRAM,
} from '@/features/editor/bench/buildProgramBenchScene';
import { addEffectCharts, EFFECT_SCENE_BOARDS } from './effectBoard';
import { buildMixed } from '@/features/editor/bench/buildBenchScene';
import {
  isModernBenchScene,
  MODERN_BENCH_SCENES,
  type ModernBenchSceneId,
} from '@/features/editor/bench/modern/catalog';
import { addModernBoard } from '@/features/editor/bench/modern/sceneNodes';
import { modernBenchResourceBundle } from '@/features/editor/bench/modern/modernBenchResources';
import { populateModernBench } from '@/features/editor/bench/modern/populateModernBench';

/**
 * Scenes the canvas performance rig measures against. The `modern-*` scenes
 * are the realistic ones (boards of auto-layout cards, text, images, component
 * instances, tokens, effects); `mixed-*` is the flat one, where every grid cell
 * is a page root, which is what makes "select everything and drag" as large as
 * it can be.
 */
type EffectSceneId = keyof typeof EFFECT_SCENE_BOARDS;
export type PerfSceneId =
  | ModernBenchSceneId
  | EffectSceneId
  | 'mixed-10k'
  | 'mixed-100k';

function isEffectScene(id: string): id is EffectSceneId {
  return Object.hasOwn(EFFECT_SCENE_BOARDS, id);
}

export function perfSceneBoards(id: string): number | null {
  if (isEffectScene(id)) return EFFECT_SCENE_BOARDS[id];
  return isModernBenchScene(id) ? MODERN_BENCH_SCENES[id].boards : null;
}

const MIXED_CELLS: Readonly<Record<'mixed-10k' | 'mixed-100k', number>> = {
  'mixed-10k': 10_000,
  'mixed-100k': 100_000,
};

export function isPerfSceneId(id: string): id is PerfSceneId {
  return perfSceneBoards(id) !== null || Object.hasOwn(MIXED_CELLS, id);
}

async function bytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Cannot read perf asset ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

export interface PerfSceneLoad {
  readonly sceneId: PerfSceneId;
  readonly nodes: number;
  readonly roots: number;
  readonly buildMs: number;
}

/**
 * A slice of a modern scene's boards. A page that would not survive building
 * the whole scene in one sitting builds it in parts, reopened in between.
 */
export interface PerfScenePart {
  readonly fromBoard: number;
  readonly toBoard: number;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run one portion of a scene build, waiting out the local journal. A local
 * file bounds how much unsaved data it will hold, so a huge scene cannot be
 * one action: each portion is its own action, retried once the disk has
 * caught up (a refused action is rolled back whole).
 */
async function durably(run: () => Promise<unknown>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await run();
      return;
    } catch (error) {
      const message = String(error);
      const waiting =
        message.includes('durable decision') ||
        message.includes('pending-data limit');
      if (!waiting || attempt > 600) throw error;
      await sleep(100);
    }
  }
}

const MODERN_BOARDS_PER_ACTION = 20;
const MIXED_CELLS_PER_ACTION = 5_000;

/** Replace the first page's content with one perf scene. */
export async function loadPerfScene(
  doc: WorkspaceDoc,
  sceneId: PerfSceneId,
  part?: PerfScenePart,
): Promise<PerfSceneLoad> {
  const graph = doc.getPages()[0]?.sceneGraph;
  if (!graph) throw new Error('Perf scene needs a page');
  const startedAt = performance.now();
  if (isModernBenchScene(sceneId) || isEffectScene(sceneId)) {
    const withEffects = isEffectScene(sceneId);
    const [photo, background, font] = await Promise.all([
      bytes(photoUrl),
      bytes(backgroundUrl),
      bytes(fontUrl),
    ]);
    const resources = modernBenchResourceBundle({ photo, background, font });
    const seeded = MODERN_BENCH_SCENES['modern-1k'].boards;
    // The smallest modern scene seeds the tokens, resources, library and the
    // first boards; the rest of the boards follow in portions. A later part
    // continues a scene an earlier one started.
    if (!part || part.fromBoard === 0)
      await durably(() =>
        populateModernBench(doc, 'modern-1k', resources, { reset: true }),
      );
    const imageIds = resources.images.map((image) => image.id);
    const boards = Math.min(
      part?.toBoard ?? Infinity,
      perfSceneBoards(sceneId)!,
    );
    if (withEffects && (!part || part.fromBoard === 0))
      await durably(() =>
        doc.atomic('Register effect programs', () => {
          doc.programs.upsert(TIME_FILL_PROGRAM);
          doc.programs.upsert(TIME_EFFECT_PROGRAM);
        }),
      );
    for (
      let start = Math.max(part?.fromBoard ?? 0, withEffects ? 0 : seeded);
      start < boards;
      start += MODERN_BOARDS_PER_ACTION
    ) {
      const end = Math.min(start + MODERN_BOARDS_PER_ACTION, boards);
      await durably(() =>
        doc.atomic('Build perf scene', () => {
          graph.batchUpdate(() => {
            for (let index = start; index < end; index++) {
              if (index >= seeded) addModernBoard(graph, index, imageIds);
              if (withEffects) addEffectCharts(graph, index, imageIds);
            }
          });
        }),
      );
      // History keeps what each action created; a fixture of 100k nodes
      // must not carry fifty actions of it while it is still being built.
      doc.undo.clear();
    }
  } else {
    await durably(() =>
      doc.atomic('Build perf scene', () => {
        graph.batchUpdate(() => {
          for (const rootId of [...graph.getRootIds()])
            graph.removeNode(rootId);
        });
      }),
    );
    const cells = MIXED_CELLS[sceneId];
    for (let from = 0; from < cells; from += MIXED_CELLS_PER_ACTION) {
      const count = Math.min(MIXED_CELLS_PER_ACTION, cells - from);
      await durably(() =>
        doc.atomic('Build perf scene', () => buildMixed(graph, count, 1, from)),
      );
      doc.undo.clear();
    }
  }
  // The scene is the run's fixture, not an action of it: an Undo the rig
  // presses must never be able to take the scene away.
  doc.undo.clear();
  return {
    sceneId,
    nodes: graph.getAllNodes().size,
    roots: graph.getRootIds().length,
    buildMs: Math.round(performance.now() - startedAt),
  };
}

export interface PerfFileLoad {
  readonly nodes: number;
  readonly roots: number;
  readonly buildMs: number;
}

/**
 * Replace the first page's content with the first page of a `.crystal` file,
 * imported the way the product imports one (into a document of its own),
 * then carried over with its Tokens, programs, fonts and images. The file is
 * the run's fixture, so Undo cannot take it away.
 */
export async function loadPerfCrystalFile(
  doc: WorkspaceDoc,
  fileBytes: Uint8Array,
): Promise<PerfFileLoad> {
  const graph = doc.getPages()[0]?.sceneGraph;
  if (!graph) throw new Error('Perf file needs a page');
  const startedAt = performance.now();
  const unpacked = unpack(fileBytes);
  if (!unpacked.ok) throw new Error(`Not a .crystal file: ${unpacked.error}`);
  const parsed = parse(unpacked.bundle.text, { mode: 'strict' });
  if (!parsed.ok) throw new Error('The .crystal design does not parse');
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: `perf-file-${Date.now()}`,
    workspaceName: 'Perf file',
  });
  try {
    restoreAssets(source, unpacked.bundle);
    await applyPatch(source, diff(fromWorkspace(source), parsed.doc), {
      label: 'Import .crystal',
      authority: { kind: 'user' },
    });
    const page = source.getPages()[0]!.sceneGraph;
    const nodes = page
      .getRootIds()
      .flatMap((id) => [page.getNode(id)!, ...page.getDescendants(id)]);
    const tokens = prepareTokenStoreImport(
      doc.tokenStore,
      serializeTokenStore(source.tokenStore),
      'replace',
    );
    if (!tokens.ok) throw new Error('The file Tokens could not be imported');
    restoreAssets(doc, unpacked.bundle);
    await durably(() =>
      doc.atomic('Load perf file', () => {
        applyPreparedTokenStoreImport(doc.tokenStore, tokens.value);
        for (const def of source.programs.list()) doc.programs.upsert(def);
        graph.batchUpdate(() => {
          for (const rootId of [...graph.getRootIds()])
            graph.removeNode(rootId);
          for (const node of nodes)
            graph.addNode({ ...node }, node.parentId ?? undefined);
        });
      }),
    );
  } finally {
    await source.destroy();
  }
  doc.undo.clear();
  return {
    nodes: graph.getAllNodes().size,
    roots: graph.getRootIds().length,
    buildMs: Math.round(performance.now() - startedAt),
  };
}
