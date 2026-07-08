import { type FacadeContext, type RichReadBackend, runWithFacade, runWithFacadeRich } from '../runWithFacade';
import { makeStrictProxy } from '../unimplemented';
import { type PenpotShape, penpotShapeProxy } from './node';
import { type NodeId, type NodeKind, nodeId } from '../../../ir/operation';
import type { RichNodeSnapshot } from '../../../ir/read';
import type { StagedAll } from '../../universal/recorder';

/** penpot `findShapes` `type` string → the neutral kind it filters (only our 5 kinds; others never match). */
const PENPOT_FIND_TYPE: Record<string, NodeKind> = {
  rectangle: 'rect',
  ellipse: 'ellipse',
  board: 'frame',
  text: 'text',
};

/** The criteria object penpot's `currentPage.findShapes` accepts (name / nameLike / type subset). */
export interface FindShapesCriteria {
  name?: string;
  nameLike?: string;
  type?: string;
}

/** The slice of the penpot plugin root (`penpot`) this thin façade re-shapes. */
export interface PenpotLike {
  createRectangle(): PenpotShape;
  createEllipse(): PenpotShape;
  createBoard(): PenpotShape;
  createText(): PenpotShape;
  readonly selection: readonly PenpotShape[];
  /** Rich run only — the page root shape (`null` for an empty page). Throws `Unimplemented` on the one-shot path. */
  readonly root: PenpotShape | null;
  /** Rich run only — the current page's shape lookups. */
  readonly currentPage: {
    getShapeById(id: string): PenpotShape | null;
    findShapes(criteria?: FindShapesCriteria): PenpotShape[];
  };
}

/**
 * Build a penpot-shaped façade over a {@link FacadeContext}. Each member is a pure
 * name map onto the recorder tx: the `create*` methods stage a node (carrying its
 * NEUTRAL kind so the proxy can expose `type`), and `selection` re-stages the run's
 * selection ids. Penpot's frame primitive is the BOARD, so `createBoard` maps to
 * the neutral `createFrame`. There is intentionally NO `createLine` — penpot has
 * no line primitive, so `penpot.createLine` falls through to the strict proxy and
 * throws `Unimplemented`.
 *
 * On a RICH run (`ctx.rich` present, from {@link runWithFacadeRich}) the read
 * surface widens: `root`, `currentPage.getShapeById` / `findShapes`, and
 * `selection` return proxies reading REAL fills/strokes/shadows/children off the
 * injected {@link RichNodeSnapshot}.
 *
 * The whole thing is wrapped in {@link makeStrictProxy}, so any unmapped penpot
 * root API (`penpot.ui`, `penpot.library`, `penpot.viewport`, …) throws
 * `Unimplemented('penpot.<x>')` instead of returning a silent `undefined`.
 */
export function penpotFacade(ctx: FacadeContext): PenpotLike {
  const rich = ctx.rich;

  const resolveById = (id: NodeId): PenpotShape | null => {
    const s = rich?.getNode(id);
    return s ? makeRichShape(s) : null;
  };
  const makeRichShape = (snap: RichNodeSnapshot): PenpotShape =>
    penpotShapeProxy(ctx.tx.node(snap.id), snap.kind, { rich: snap, resolve: resolveById });

  const matchesCriteria = (snap: RichNodeSnapshot, c: FindShapesCriteria): boolean => {
    if (c.name !== undefined && snap.name !== c.name) return false;
    if (c.nameLike !== undefined && !snap.name.includes(c.nameLike)) return false;
    if (c.type !== undefined && PENPOT_FIND_TYPE[c.type] !== snap.kind) return false;
    return true;
  };

  const currentPage = makeStrictProxy(
    {
      getShapeById: (id: string): PenpotShape | null => (rich ? resolveById(nodeId(id)) : null),
      findShapes: (criteria?: FindShapesCriteria): PenpotShape[] => {
        if (!rich) return [];
        const all = rich.findAll();
        return (criteria ? all.filter((s) => matchesCriteria(s, criteria)) : all).map(makeRichShape);
      },
    },
    'penpot',
    'penpot.currentPage',
  );

  const impl = {
    createRectangle: () => penpotShapeProxy(ctx.tx.createRectangle(), 'rect'),
    createEllipse: () => penpotShapeProxy(ctx.tx.createEllipse() as StagedAll, 'ellipse'),
    createBoard: () => penpotShapeProxy(ctx.tx.createFrame(), 'frame'),
    createText: () => penpotShapeProxy(ctx.tx.createText() as StagedAll, 'text'),
    get selection(): readonly PenpotShape[] {
      return rich
        ? rich.selection.map(makeRichShape)
        : ctx.selectionIds.map((id: NodeId) => penpotShapeProxy(ctx.tx.node(id)));
    },
  } as PenpotLike;

  // Rich-only reads. Absent on the one-shot path → `makeStrictProxy` throws.
  if (rich) {
    Object.defineProperty(impl, 'root', {
      get: () => {
        const r = rich.getPageRoot();
        return r ? makeRichShape(r) : null;
      },
      enumerable: true,
    });
    Object.defineProperty(impl, 'currentPage', { get: () => currentPage, enumerable: true });
  }

  return makeStrictProxy(impl, 'penpot', 'penpot');
}

/**
 * Run a penpot plugin function on ANY host: the shared inbound harness selects +
 * hydrates + records, hands the plugin a penpot-shaped façade, then lands the
 * drained neutral op stream as one `'penpot-plugin'`-labeled commit.
 */
export function runPenpotPlugin<R>(
  backend: Parameters<typeof runWithFacade>[0],
  pluginFn: (penpot: PenpotLike) => R,
): Promise<R> {
  return runWithFacade(backend, 'penpot-plugin', penpotFacade, pluginFn);
}

/**
 * The RICH counterpart of {@link runPenpotPlugin}: pre-loads the scene reads so the
 * façade's `root` / `currentPage.findShapes` / `selection[i].strokes` reflect REAL
 * existing-shape values, and permits an async plugin.
 */
export function runPenpotPluginRich<R>(
  backend: RichReadBackend,
  pluginFn: (penpot: PenpotLike) => R | Promise<R>,
): Promise<R> {
  return runWithFacadeRich(backend, 'penpot-plugin', penpotFacade, pluginFn);
}
