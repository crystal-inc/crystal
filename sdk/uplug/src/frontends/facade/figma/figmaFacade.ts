import { type FacadeContext, type RichReadBackend, runWithFacade, runWithFacadeRich } from '../runWithFacade';
import { makeStrictProxy } from '../unimplemented';
import { type FigmaNode, figmaNodeProxy } from './node';
import { type NodeId, nodeId } from '../../../ir/operation';
import type { RichNodeSnapshot } from '../../../ir/read';
import type { StagedAll } from '../../universal/recorder';
import { Unimplemented } from '../../../errors';
import type { EventsHub, NeutralEventCallback, NeutralEventKind } from '../../runtime/events';
import type { SessionActionRunner } from '../../session/action';
import type {
  PluginRuntime,
  PluginUI,
  PluginUIShowOptions,
  PluginClientStorage,
  PluginViewport,
  PluginImageHandle,
  PluginFontName,
  NotifyOptions,
  NotifyHandle,
} from '../../session/types';

/** The figma event types `figma.on` / `once` / `off` accept (the full host set — unmapped ones throw at call time). */
export type FigmaEventType =
  | 'selectionchange'
  | 'currentpagechange'
  | 'documentchange'
  | 'run'
  | 'close'
  | 'drop'
  | 'stylechange'
  | 'timerstart'
  | 'timerstop'
  | 'timerpause'
  | 'timerresume'
  | 'timerdone';

/** A figma event listener. Figma delivers a payload only for `documentchange`; the others fire arg-free. */
export type FigmaEventCallback = (event?: unknown) => void;

/**
 * figma event type → the neutral hub kind it maps to. The lifecycle events
 * (`run` / `close`), `drop`, `stylechange`, and the timer family have NO
 * surface-stream backing in R2, so they are ABSENT here → the façade throws
 * `Unimplemented('figma.on:<type>')`. `run` / `close` are session-emitted and
 * are deferred to R3 (the session runner), not the events hub.
 */
const FIGMA_EVENT_KIND: Partial<Record<FigmaEventType, NeutralEventKind>> = {
  selectionchange: 'selectionchange',
  currentpagechange: 'pagechange',
  documentchange: 'documentchange',
};

/** The slice of the figma plugin root (`figma`) this thin façade re-shapes. */
export interface FigmaLike {
  createRectangle(): FigmaNode;
  createEllipse(): FigmaNode;
  createFrame(): FigmaNode;
  createText(): FigmaNode;
  createLine(): FigmaNode;
  /** An existing node by id — rich on a rich run (`null` when absent), a bounded recorder handle otherwise. */
  getNodeById(id: string): FigmaNode | null;
  readonly currentPage: {
    get selection(): readonly FigmaNode[];
    /** Rich run only — every scene node, optionally filtered. Throws `Unimplemented` on the one-shot path. */
    findAll(callback?: (node: FigmaNode) => boolean): FigmaNode[];
    /** Rich run only — the first matching scene node, or `null`. */
    findOne(callback: (node: FigmaNode) => boolean): FigmaNode | null;
  };
  /** Session run only — subscribe to a scene event. Throws `Unimplemented` on the one-shot path or for an unmapped type. */
  on(type: FigmaEventType, callback: FigmaEventCallback): void;
  /** Session run only — subscribe once; the listener auto-removes after its first delivery. */
  once(type: FigmaEventType, callback: FigmaEventCallback): void;
  /** Session run only — remove a previously-registered `(type, callback)` listener. */
  off(type: FigmaEventType, callback: FigmaEventCallback): void;
}

/**
 * Bind figma's `on` / `once` / `off` (keyed by `(type, callback)`) onto the
 * neutral {@link EventsHub}. The adapter reshapes each neutral payload to figma's
 * per-kind callback arg — figma's `selectionchange` / `currentpagechange` fire
 * arg-free, `documentchange` passes the batched neutral delta straight through.
 * An unmapped type throws `Unimplemented('figma.on:<type>')` at the access site.
 *
 * `invoke(type, fire)` wraps the actual callback dispatch. On the one-shot / R2
 * path it defaults to a direct call; a SESSION run passes a wrapper that runs
 * each handler through `runAction` so the handler's writes commit as their own
 * labeled undo entry (R3).
 */
function figmaEventBinding(
  hub: EventsHub,
  invoke: (type: FigmaEventType, fire: () => void) => void = (_type, fire) => fire(),
): Pick<FigmaLike, 'on' | 'once' | 'off'> {
  const registry = new Map<FigmaEventType, Map<FigmaEventCallback, NeutralEventCallback<NeutralEventKind>>>();

  const neutralFor = (type: FigmaEventType): NeutralEventKind => {
    const neutral = FIGMA_EVENT_KIND[type];
    if (!neutral) throw new Unimplemented(`figma.on:${type}`, 'figma');
    return neutral;
  };

  const on = (type: FigmaEventType, callback: FigmaEventCallback): void => {
    const neutral = neutralFor(type);
    const adapted: NeutralEventCallback<NeutralEventKind> = (payload) =>
      invoke(type, () => (neutral === 'documentchange' ? callback(payload) : callback()));
    hub.on(neutral, adapted);
    let byCb = registry.get(type);
    if (!byCb) registry.set(type, (byCb = new Map()));
    byCb.set(callback, adapted);
  };

  const off = (type: FigmaEventType, callback: FigmaEventCallback): void => {
    const neutral = neutralFor(type);
    const adapted = registry.get(type)?.get(callback);
    if (!adapted) return;
    hub.off(neutral, adapted);
    registry.get(type)!.delete(callback);
  };

  const once = (type: FigmaEventType, callback: FigmaEventCallback): void => {
    const wrapped: FigmaEventCallback = (event) => {
      off(type, wrapped);
      callback(event);
    };
    on(type, wrapped);
  };

  return { on, once, off };
}

/**
 * Build a figma-shaped façade over a {@link FacadeContext}. Each member is a pure
 * name map onto the recorder tx: the `create*` methods stage a node (carrying its
 * kind so the proxy can expose `type`), `getNodeById` re-stages a pre-hydrated id
 * (a non-hydrated id lets the recorder's `HydrationError` propagate — an honest
 * bounded read), and `currentPage.selection` re-stages the run's selection ids.
 *
 * On a RICH run (`ctx.rich` present, from {@link runWithFacadeRich}) the read
 * surface widens: `getNodeById` / `findAll` / `findOne` / `selection` return proxies
 * that read REAL fills/strokes/effects/children/parent off the injected
 * {@link RichNodeSnapshot}, so a reading plugin sees existing-node values.
 *
 * The whole thing is wrapped in {@link makeStrictProxy}, so any unmapped figma
 * root API (`figma.ui`, `figma.clientStorage`, `figma.viewport`, …) throws
 * `Unimplemented('figma.<x>')` instead of returning a silent `undefined`.
 */
export function figmaFacade(ctx: FacadeContext): FigmaLike {
  const rich = ctx.rich;

  // Mutually-referential proxy factory (children/parent resolve to sibling
  // proxies). Both are const arrows referenced only at call time, so no TDZ hit.
  const resolveById = (id: NodeId): FigmaNode | null => {
    const s = rich?.getNode(id);
    return s ? makeRichNode(s) : null;
  };
  const makeRichNode = (snap: RichNodeSnapshot): FigmaNode =>
    figmaNodeProxy(ctx.tx.node(snap.id), snap.kind, { rich: snap, resolve: resolveById });

  // `selection` branches on rich; `findAll` / `findOne` are attached only on a rich
  // run (absent otherwise → the strict proxy throws `Unimplemented`).
  const currentPage = {
    get selection(): readonly FigmaNode[] {
      return rich ? rich.selection.map(makeRichNode) : ctx.selectionIds.map((id: NodeId) => figmaNodeProxy(ctx.tx.node(id)));
    },
  };
  if (rich) {
    Object.defineProperty(currentPage, 'findAll', {
      value: (callback?: (node: FigmaNode) => boolean): FigmaNode[] => {
        const nodes = rich.findAll().map(makeRichNode);
        return callback ? nodes.filter(callback) : nodes;
      },
      enumerable: true,
    });
    Object.defineProperty(currentPage, 'findOne', {
      value: (callback: (node: FigmaNode) => boolean): FigmaNode | null =>
        rich.findAll().map(makeRichNode).find(callback) ?? null,
      enumerable: true,
    });
  }

  // rect/frame handles already carry the full StagedAll surface; ellipse/text/line
  // are kind-narrowed statically, but the recorder hands back ONE uniform runtime
  // proxy for every kind, so widening to StagedAll is sound.
  const impl: Omit<FigmaLike, 'on' | 'once' | 'off'> = {
    createRectangle: () => figmaNodeProxy(ctx.tx.createRectangle(), 'rect'),
    createEllipse: () => figmaNodeProxy(ctx.tx.createEllipse() as StagedAll, 'ellipse'),
    createFrame: () => figmaNodeProxy(ctx.tx.createFrame(), 'frame'),
    createText: () => figmaNodeProxy(ctx.tx.createText() as StagedAll, 'text'),
    createLine: () => figmaNodeProxy(ctx.tx.createLine() as StagedAll, 'line'),
    getNodeById: (id) => (rich ? resolveById(nodeId(id)) : figmaNodeProxy(ctx.tx.node(nodeId(id)))),
    currentPage: makeStrictProxy(currentPage, 'figma', 'figma.currentPage') as FigmaLike['currentPage'],
  };

  // `on` / `once` / `off` are attached only on a session run (`ctx.events` present).
  // Absent otherwise → the strict proxy throws `Unimplemented('figma.on')` on access.
  if (ctx.events) Object.assign(impl, figmaEventBinding(ctx.events));

  return makeStrictProxy(impl as FigmaLike, 'figma', 'figma');
}

/**
 * Run a figma plugin function on ANY host: the shared inbound harness selects +
 * hydrates + records, hands the plugin a figma-shaped façade, then lands the
 * drained neutral op stream as one `'figma-plugin'`-labeled commit.
 */
export function runFigmaPlugin<R>(
  backend: Parameters<typeof runWithFacade>[0],
  pluginFn: (figma: FigmaLike) => R,
): Promise<R> {
  return runWithFacade(backend, 'figma-plugin', figmaFacade, pluginFn);
}

/**
 * The RICH counterpart of {@link runFigmaPlugin}: pre-loads the scene reads so the
 * façade's `getNodeById` / `findAll` / `selection[i].strokes` reflect REAL
 * existing-node values, and permits an async plugin. Backed by a reading backend
 * (glaze) — the one-shot `runFigmaPlugin` stays for headless generate/transform.
 */
export function runFigmaPluginRich<R>(
  backend: RichReadBackend,
  pluginFn: (figma: FigmaLike) => R | Promise<R>,
): Promise<R> {
  return runWithFacadeRich(backend, 'figma-plugin', figmaFacade, pluginFn);
}

/** Options figma's `showUI` accepts (the neutral `kind` is supplied by the façade). */
export type FigmaShowUIOptions = Omit<PluginUIShowOptions, 'kind'>;

/**
 * The long-lived figma global a SESSION plugin's `main` receives. The scene ops
 * mirror {@link FigmaLike} (they delegate to whatever action is live); the rest is
 * the long-lived surface a one-shot run never had — `showUI` / `ui` /
 * `clientStorage` / `notify` / `viewport` / image / fonts / `closePlugin` /
 * `commitUndo`, plus the session `on` / `once` / `off`.
 */
export interface FigmaSessionLike {
  createRectangle(): FigmaNode;
  createEllipse(): FigmaNode;
  createFrame(): FigmaNode;
  createText(): FigmaNode;
  createLine(): FigmaNode;
  getNodeById(id: string): FigmaNode | null;
  readonly currentPage: FigmaLike['currentPage'];
  on(type: FigmaEventType, callback: FigmaEventCallback): void;
  once(type: FigmaEventType, callback: FigmaEventCallback): void;
  off(type: FigmaEventType, callback: FigmaEventCallback): void;
  showUI(source: string, opts?: FigmaShowUIOptions): void;
  readonly ui: PluginUI;
  readonly clientStorage: PluginClientStorage;
  notify(message: string, opts?: NotifyOptions): NotifyHandle;
  readonly viewport: PluginViewport;
  createImage(bytes: Uint8Array): PluginImageHandle;
  getImageByHash(hash: string): PluginImageHandle | null;
  loadFontAsync(font: PluginFontName): Promise<void>;
  listAvailableFontsAsync(): Promise<PluginFontName[]>;
  closePlugin(message?: string): void;
  commitUndo(): void;
}

/**
 * The SESSION variant of the figma façade (R3). Unlike {@link figmaFacade} (one
 * run, one commit), this is the STABLE `figma` global a long-lived plugin holds:
 *
 * - Scene ops (`createRectangle` / `getNodeById` / `currentPage`) delegate to the
 *   `actionRunner`'s CURRENT inner façade — so a write inside `main()` lands in the
 *   run action, and a write inside an event handler lands in THAT handler's action.
 * - `on` / `once` / `off` map onto `runtime.events`, each handler dispatch wrapped
 *   in its own `runAction` (a labeled undo entry per event firing).
 * - The long-lived R5 surface maps 1:1 onto `runtime.*`; with R3's never-silent
 *   stubs, `figma.showUI` / `figma.clientStorage.getAsync` throw `Unimplemented`.
 * - `closePlugin` ends the session; `commitUndo` forces a commit boundary.
 *
 * The one-shot `runFigmaPlugin` / `runWithFacade` path is UNTOUCHED. All wrapped in
 * `makeStrictProxy`, so any unmapped figma root API throws at the access site.
 */
export function figmaSessionFacade(
  runtime: PluginRuntime,
  actionRunner: SessionActionRunner<FigmaLike>,
): FigmaSessionLike {
  const events = figmaEventBinding(runtime.events, (type, fire) => {
    void actionRunner.run(`plugin: ${type}`, () => fire());
  });

  const impl: FigmaSessionLike = {
    createRectangle: () => actionRunner.current().createRectangle(),
    createEllipse: () => actionRunner.current().createEllipse(),
    createFrame: () => actionRunner.current().createFrame(),
    createText: () => actionRunner.current().createText(),
    createLine: () => actionRunner.current().createLine(),
    getNodeById: (id) => actionRunner.current().getNodeById(id),
    get currentPage() {
      return actionRunner.current().currentPage;
    },
    ...events,
    showUI: (source, opts) => runtime.ui.show(source, { kind: 'html', ...opts }),
    get ui() {
      return runtime.ui;
    },
    get clientStorage() {
      return runtime.storage;
    },
    notify: (message, opts) => runtime.notify.show(message, opts),
    get viewport() {
      return runtime.viewport;
    },
    createImage: (bytes) => runtime.image.create(bytes),
    getImageByHash: (hash) => runtime.image.getByHash(hash),
    loadFontAsync: (font) => runtime.fonts.load(font),
    listAvailableFontsAsync: () => runtime.fonts.list(),
    closePlugin: (_message) => runtime.closeSession(),
    commitUndo: () => actionRunner.commitBoundary(),
  };

  return makeStrictProxy(impl, 'figma', 'figma');
}
