import { type FacadeContext, type RichReadBackend, runWithFacade, runWithFacadeRich } from '../runWithFacade';
import { makeStrictProxy } from '../unimplemented';
import { type PenpotShape, penpotShapeProxy } from './node';
import { type NodeId, type NodeKind, type ReadableNodeKind, nodeId } from '../../../ir/operation';
import type { RichNodeSnapshot } from '../../../ir/read';
import type { StagedAll } from '../../universal/recorder';
import { Unimplemented } from '../../../errors';
import type { EventsHub, NeutralEventCallback, NeutralEventKind } from '../../runtime/events';
import type { SessionActionRunner } from '../../session/action';
import type { NotifyHandle, PluginFontName, PluginRuntime, PluginViewport } from '../../session/types';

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
 *
 * A `Map`, exactly like `PENPOT_FIND_TYPE` below and for the identical reason:
 * `type` is a word the HOSTED plugin chose, so the union it is declared as is a
 * claim about a source this SDK does not compile. As a plain object,
 * `penpot.on('constructor', cb)` resolved the `Object` function, the falsy guard
 * below passed on it, and the `Unimplemented` refusal an absent row exists to
 * produce was never reached — the hub was handed a function as an event kind
 * instead.
 */
const PENPOT_EVENT_KIND: ReadonlyMap<string, NeutralEventKind> = new Map(Object.entries({
  selectionchange: 'selectionchange',
  pagechange: 'pagechange',
} satisfies Partial<Record<PenpotEventType, NeutralEventKind>>));

/** penpot `findShapes` `type` string → the neutral kind it filters (only our 5 kinds; others never match). */
// A `Map`: `c.type` is a filter string the HOSTED plugin chose, so a plain
// object would answer `constructor` with the `Object` function. It compares
// unequal to every `NodeKind` string today, which makes the outcome right by
// coincidence rather than by construction.
const PENPOT_FIND_TYPE: ReadonlyMap<string, NodeKind> = new Map(Object.entries({
  rectangle: 'rect',
  ellipse: 'ellipse',
  board: 'frame',
  text: 'text',
}));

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
  createText(characters: string): PenpotShape;
  group(shapes: readonly PenpotShape[]): PenpotShape;
  ungroup(group: PenpotShape): readonly PenpotShape[];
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
function penpotEventBinding(
  hub: EventsHub,
  invoke: (type: PenpotEventType, fire: () => void) => void = (_type, fire) => fire(),
): Pick<PenpotLike, 'on' | 'off'> {
  const unsubs = new Map<symbol, () => void>();

  const on = (type: PenpotEventType, callback: PenpotEventCallback): symbol => {
    const neutral = PENPOT_EVENT_KIND.get(type);
    if (!neutral) throw new Unimplemented(`penpot.on:${type}`, 'penpot');
    const adapted: NeutralEventCallback<NeutralEventKind> = (payload) =>
      invoke(type, () => {
        if (payload.kind === 'selectionchange') callback(payload.selectedIds);
        else if (payload.kind === 'pagechange') callback(payload.activePageId);
      });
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

  // Every shape proxy carries the (session-only) export capability off the context —
  // `mk` threads it so `shape.export` resolves through `runtime.export`; on the
  // one-shot path `ctx.export` is undefined → `shape.export` throws `Unimplemented`.
  const mk = (staged: StagedAll, kind?: ReadableNodeKind): PenpotShape =>
    penpotShapeProxy(staged, kind, undefined, ctx.export);

  const resolveById = (id: NodeId): PenpotShape | null => {
    const s = rich?.getNode(id);
    return s ? makeRichShape(s) : null;
  };
  const makeRichShape = (snap: RichNodeSnapshot): PenpotShape =>
    penpotShapeProxy(ctx.tx.node(snap.id), snap.kind, { rich: snap, resolve: resolveById }, ctx.export);

  const matchesCriteria = (snap: RichNodeSnapshot, c: FindShapesCriteria): boolean => {
    if (c.name !== undefined && snap.name !== c.name) return false;
    if (c.nameLike !== undefined && !snap.name.includes(c.nameLike)) return false;
    if (c.type !== undefined && PENPOT_FIND_TYPE.get(c.type) !== snap.kind) return false;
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

  const impl: Omit<PenpotLike, 'root' | 'currentPage' | 'on' | 'off'> &
    Partial<Pick<PenpotLike, 'root' | 'currentPage' | 'on' | 'off'>> = {
    createRectangle: () => mk(ctx.tx.createRectangle(), 'rect'),
    createEllipse: () => mk(ctx.tx.createEllipse() as StagedAll, 'ellipse'),
    createBoard: () => mk(ctx.tx.createFrame(), 'frame'),
    createText: (characters: string) => mk(ctx.tx.createText({ characters }) as StagedAll, 'text'),
    group: (shapes: readonly PenpotShape[]) =>
      mk(ctx.tx.group(shapes.map((shape) => ({ ref: nodeId(shape.id) }))), 'group'),
    ungroup: (group: PenpotShape) => {
      const children = rich?.getNode(nodeId(group.id))?.childrenIds.map(resolveById).filter((child): child is PenpotShape => child !== null) ?? [];
      ctx.tx.ungroup({ ref: nodeId(group.id) });
      return children;
    },
    get selection(): readonly PenpotShape[] {
      return rich ? rich.selection.map(makeRichShape) : ctx.selectionIds.map((id: NodeId) => mk(ctx.tx.node(id)));
    },
  };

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

  return makeStrictProxy(impl, 'penpot', 'penpot') as PenpotLike;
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

/**
 * Penpot's `ui` channel — URL-mounted (`open(name, url, opts)`), PASS-THROUGH
 * message passing (penpot's iframe reads `event.data` directly and posts a raw
 * payload, so there is NO `{ pluginMessage }` envelope, unlike figma). Penpot has
 * NO `ui.close` — a plugin closes its UI via `penpot.closePlugin()`; reaching for
 * `penpot.ui.close` falls through the strict proxy and throws `Unimplemented`.
 */
export interface PenpotSessionUI {
  open(name: string, url: string, opts?: { width?: number; height?: number }): void;
  resize(width: number, height: number): void;
  sendMessage(message: unknown): void;
  onMessage(callback: (message: unknown) => void): void;
}

/**
 * Notify options a penpot plugin may pass — the NON-button subset of figma's
 * options. Penpot has no notify concept, so its notify is a crystal-hosted DEGRADE
 * (a buttonless toast); omitting `button` from the type makes the degrade
 * structural — a penpot plugin can never request an action button.
 */
export interface PenpotNotifyOptions {
  timeout?: number;
  error?: boolean;
}

/**
 * The result of penpot's `uploadMediaData` (a DEGRADED view of penpot's real
 * `ImageData`). Penpot's upload is async + name/mimeType-carrying and returns a
 * rich `ImageData { id, width, height, mtype, keepAspectRatio, data() }`; the
 * crystal content-addressed registry supplies only the content hash (as `id`) + the
 * bytes back via `data()`. `width`/`height`/`keepAspectRatio` are DROPPED (crystal
 * doesn't decode dimensions here) — the recorded shape divergence.
 */
export interface PenpotUploadedMedia {
  /** Penpot uses `id`; crystal's content hash stands in here (divergence). */
  id: string;
  name: string;
  mtype: string;
  data(): Promise<Uint8Array | null>;
}

/**
 * Penpot's `fonts` surface — a DEGRADED view. Penpot's real `FontsContext`
 * (`all: Font[]` sync, `findByName`/`findById` returning rich `Font` objects with
 * `applyToText`/`variants`) has no neutral equivalent; penpot ALSO loads fonts
 * implicitly (no `loadFontAsync`). So only the available-family listing crosses —
 * asynchronously, as lightweight `{ family, style }`, without the apply methods.
 */
export interface PenpotSessionFonts {
  all(): Promise<PluginFontName[]>;
}

/**
 * The long-lived penpot global a SESSION plugin's `main` receives. Scene ops
 * mirror {@link PenpotLike} (delegating to the live action); the long-lived surface
 * adds `ui` (URL-mounted), `viewport`, `closePlugin`, and the session `on` / `off`,
 * plus the R5 side-channels penpot can serve: `notify` (DEGRADE — buttonless crystal
 * toast; penpot has no native notify), `uploadMediaData` (DEGRADE — crystal image
 * registry, see {@link PenpotUploadedMedia}), and `fonts` (DEGRADE — see
 * {@link PenpotSessionFonts}). Penpot has NO `clientStorage` — reaching for it falls
 * through the strict proxy and throws `Unimplemented('penpot.clientStorage')`
 * (never-silent, per Rule 2; the capability is NEVER constructed here).
 */
export interface PenpotSessionLike {
  createRectangle(): PenpotShape;
  createEllipse(): PenpotShape;
  createBoard(): PenpotShape;
  createText(characters: string): PenpotShape;
  group(shapes: readonly PenpotShape[]): PenpotShape;
  ungroup(group: PenpotShape): readonly PenpotShape[];
  readonly selection: readonly PenpotShape[];
  readonly root: PenpotShape | null;
  readonly currentPage: PenpotLike['currentPage'];
  on(type: PenpotEventType, callback: PenpotEventCallback): symbol;
  off(listenerId: symbol): void;
  readonly ui: PenpotSessionUI;
  readonly viewport: PluginViewport;
  notify(message: string, opts?: PenpotNotifyOptions): NotifyHandle;
  uploadMediaData(name: string, data: Uint8Array, mimeType: string): Promise<PenpotUploadedMedia>;
  readonly fonts: PenpotSessionFonts;
  closePlugin(): void;
}

/**
 * The SESSION variant of the penpot façade (R3 + R5) — the STABLE `penpot` global a
 * long-lived plugin holds. Scene ops delegate to the `actionRunner`'s CURRENT
 * inner façade; `on` / `off` map onto `runtime.events` with each handler dispatch
 * wrapped in its own `runAction` (penpot's implicit per-batch undo grouping ==
 * our per-handler commit); `ui` / `viewport` map onto `runtime.*`; `closePlugin`
 * ends the session.
 *
 * The R5 side-channels penpot can serve map onto `runtime.*` as DEGRADES (penpot
 * has no native notify, its media upload has a different shape, and its font model
 * doesn't fit the neutral load/list seam):
 *  - `notify` → `runtime.notify.show` with NO button (buttonless degrade).
 *  - `uploadMediaData` → `runtime.image.create`, reshaped to {@link PenpotUploadedMedia}
 *    (crystal content hash as `id`; width/height dropped).
 *  - `fonts.all()` → `runtime.fonts.list()` (family listing only; no apply methods).
 * There is deliberately NO `clientStorage` — penpot has none, so it's never
 * constructed and falls through the strict proxy to `Unimplemented`.
 *
 * The one-shot `runPenpotPlugin` path is UNTOUCHED. Wrapped in `makeStrictProxy` —
 * unmapped root APIs throw.
 */
export function penpotSessionFacade(
  runtime: PluginRuntime,
  actionRunner: SessionActionRunner<PenpotLike>,
): PenpotSessionLike {
  const events = penpotEventBinding(runtime.events, (type, fire) => {
    actionRunner.dispatch(`plugin: ${type}`, () => fire());
  });

  // Pass-through in both directions (no envelope) + never-silent on unmapped
  // members (`penpot.ui.close` throws — penpot closes via `closePlugin`).
  const ui = makeStrictProxy<PenpotSessionUI>(
    {
      open: (name, url, opts) => runtime.ui.show(url, { kind: 'url', title: name, ...opts }),
      resize: (width, height) => runtime.ui.resize(width, height),
      sendMessage: (message) => runtime.ui.postMessage(message),
      // Each inbound UI message runs as its OWN labeled action, so a scene write in
      // penpot.ui.onMessage becomes exactly one undo entry (penpot's implicit
      // per-batch grouping == our per-handler commit, matching the event handlers).
      onMessage: (callback) =>
        runtime.ui.onMessage((message) => {
          actionRunner.dispatch('plugin: message', () => {
            callback(message);
          });
        }),
    },
    'penpot',
    'penpot.ui',
  );

  // DEGRADE: penpot has no native font API that fits the neutral seam. Built once
  // for a stable reference; `all()` maps to the neutral family listing only.
  const fonts: PenpotSessionFonts = { all: () => runtime.fonts.list() };

  const impl = {
    createRectangle: () => actionRunner.current().createRectangle(),
    createEllipse: () => actionRunner.current().createEllipse(),
    createBoard: () => actionRunner.current().createBoard(),
    createText: (characters) => actionRunner.current().createText(characters),
    group: (shapes) => actionRunner.current().group(shapes),
    ungroup: (group) => actionRunner.current().ungroup(group),
    get selection() {
      return actionRunner.current().selection;
    },
    get root() {
      return actionRunner.current().root;
    },
    get currentPage() {
      return actionRunner.current().currentPage;
    },
    ...events,
    ui,
    get viewport() {
      return runtime.viewport;
    },
    // DEGRADE: buttonless toast — the non-button opts subset only reaches the port.
    notify: (message: string, opts?: PenpotNotifyOptions): NotifyHandle => runtime.notify.show(message, opts),
    // DEGRADE: crystal image registry; width/height/keepAspectRatio dropped, hash → id.
    uploadMediaData: async (name: string, data: Uint8Array, mimeType: string): Promise<PenpotUploadedMedia> => {
      const handle = await runtime.image.create(data);
      return { id: handle.hash, name, mtype: mimeType, data: () => handle.getBytesAsync() };
    },
    fonts,
    closePlugin: () => runtime.closeSession(),
  } as PenpotSessionLike;

  return makeStrictProxy(impl, 'penpot', 'penpot');
}
