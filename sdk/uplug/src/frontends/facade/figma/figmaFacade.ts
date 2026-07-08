import { type FacadeContext, type RichReadBackend, runWithFacade, runWithFacadeRich } from '../runWithFacade';
import { makeStrictProxy } from '../unimplemented';
import { type FigmaNode, figmaNodeProxy } from './node';
import { type NodeId, nodeId } from '../../../ir/operation';
import type { RichNodeSnapshot } from '../../../ir/read';
import type { StagedAll } from '../../universal/recorder';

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
  const impl: FigmaLike = {
    createRectangle: () => figmaNodeProxy(ctx.tx.createRectangle(), 'rect'),
    createEllipse: () => figmaNodeProxy(ctx.tx.createEllipse() as StagedAll, 'ellipse'),
    createFrame: () => figmaNodeProxy(ctx.tx.createFrame(), 'frame'),
    createText: () => figmaNodeProxy(ctx.tx.createText() as StagedAll, 'text'),
    createLine: () => figmaNodeProxy(ctx.tx.createLine() as StagedAll, 'line'),
    getNodeById: (id) => (rich ? resolveById(nodeId(id)) : figmaNodeProxy(ctx.tx.node(nodeId(id)))),
    currentPage: makeStrictProxy(currentPage, 'figma', 'figma.currentPage') as FigmaLike['currentPage'],
  };
  return makeStrictProxy(impl, 'figma', 'figma');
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
