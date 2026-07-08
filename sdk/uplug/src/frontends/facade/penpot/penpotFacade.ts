import { type FacadeContext, type RichReadBackend, runWithFacade, runWithFacadeRich } from '../runWithFacade';
import { makeStrictProxy } from '../unimplemented';
import { type PenpotShape, penpotShapeProxy } from './node';
import { type NodeId, type NodeKind, nodeId } from '../../../ir/operation';
import type { RichNodeSnapshot } from '../../../ir/read';
import type { StagedAll } from '../../universal/recorder';
import { Unimplemented } from '../../../errors';
import type { EventsHub, NeutralEventCallback, NeutralEventKind } from '../../runtime/events';

/** The penpot event types `penpot.on` accepts (the full host set — unmapped ones throw at call time). */
export type PenpotEventType =
  | 'selectionchange'
  | 'pagechange'
  | 'themechange'
  | 'filechange'
  | 'contentsave'
  | 'shapechange';

/** A penpot event listener. Penpot delivers the selected ids for `selectionchange`; the neutral page id for `pagechange`. */
export type PenpotEventCallback = (event?: unknown) => void;

/**
 * penpot event type → the neutral hub kind it maps to. `themechange` has NO
 * theme stream on the workspace surface (a `reads.getTheme` snapshot exists, but
 * no event), and `filechange` / `contentsave` / `shapechange` have no neutral
 * backing in R2 — all ABSENT here → the façade throws `Unimplemented('penpot.on:<type>')`.
 */
const PENPOT_EVENT_KIND: Partial<Record<PenpotEventType, NeutralEventKind>> = {
  selectionchange: 'selectionchange',
  pagechange: 'pagechange',
};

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
  /**
   * Session run only — subscribe to a scene event, returning a listener id passed
   * to {@link off}. Throws `Unimplemented` on the one-shot path or for an unmapped
   * type. (Penpot's real `on` takes a third `props` arg for `shapechange`; that
   * kind is unmapped in R2, so the signature omits it.)
   */
  on(type: PenpotEventType, callback: PenpotEventCallback): symbol;
  /** Session run only — remove the listener identified by the id `on` returned. */
  off(listenerId: symbol): void;
}

/**
 * Bind penpot's `on` / `off` onto the neutral {@link EventsHub}. Unlike figma,
 * penpot's `on` RETURNS a listener id (a `symbol`) and `off(id)` removes by that
 * id — so this tracks an unsubscribe thunk per minted symbol. The adapter
 * reshapes each neutral payload to penpot's callback arg: `selectionchange`
 * delivers the selected id array, `pagechange` the neutral active-page id. An
 * unmapped type throws `Unimplemented('penpot.on:<type>')` at the access site.
 */
function penpotEventBinding(hub: EventsHub): Pick<PenpotLike, 'on' | 'off'> {
  const unsubs = new Map<symbol, () => void>();

  const on = (type: PenpotEventType, callback: PenpotEventCallback): symbol => {
    const neutral = PENPOT_EVENT_KIND[type];
    if (!neutral) throw new Unimplemented(`penpot.on:${type}`, 'penpot');
    const adapted: NeutralEventCallback<NeutralEventKind> = (payload) => {
      if (payload.kind === 'selectionchange') callback(payload.selectedIds);
      else if (payload.kind === 'pagechange') callback(payload.activePageId);
    };
    hub.on(neutral, adapted);
    const id = Symbol(type);
    unsubs.set(id, () => hub.off(neutral, adapted));
    return id;
  };

  const off = (listenerId: symbol): void => {
    const unsub = unsubs.get(listenerId);
    if (!unsub) return;
    unsub();
    unsubs.delete(listenerId);
  };

  return { on, off };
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

  // `on` / `off` are attached only on a session run (`ctx.events` present).
  // Absent otherwise → the strict proxy throws `Unimplemented('penpot.on')` on access.
  if (ctx.events) Object.assign(impl, penpotEventBinding(ctx.events));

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
