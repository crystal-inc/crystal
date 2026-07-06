import { type FacadeContext, runWithFacade } from '../runWithFacade';
import { makeStrictProxy } from '../unimplemented';
import { type FigmaNode, figmaNodeProxy } from './node';
import { type NodeId, nodeId } from '../../../ir/operation';
import type { StagedAll } from '../../universal/recorder';

/** The slice of the figma plugin root (`figma`) this thin façade re-shapes. */
export interface FigmaLike {
  createRectangle(): FigmaNode;
  createEllipse(): FigmaNode;
  createFrame(): FigmaNode;
  createText(): FigmaNode;
  createLine(): FigmaNode;
  getNodeById(id: string): FigmaNode;
  readonly currentPage: { get selection(): readonly FigmaNode[] };
}

/**
 * Build a figma-shaped façade over a {@link FacadeContext}. Each member is a pure
 * name map onto the recorder tx: the `create*` methods stage a node (carrying its
 * kind so the proxy can expose `type`), `getNodeById` re-stages a pre-hydrated id
 * (a non-hydrated id lets the recorder's `HydrationError` propagate — an honest
 * bounded read), and `currentPage.selection` re-stages the run's selection ids.
 *
 * The whole thing is wrapped in {@link makeStrictProxy}, so any unmapped figma
 * root API (`figma.ui`, `figma.clientStorage`, `figma.viewport`, …) throws
 * `Unimplemented('figma.<x>')` instead of returning a silent `undefined`.
 */
export function figmaFacade(ctx: FacadeContext): FigmaLike {
  // rect/frame handles already carry the full StagedAll surface; ellipse/text/line
  // are kind-narrowed statically, but the recorder hands back ONE uniform runtime
  // proxy for every kind, so widening to StagedAll is sound.
  const impl: FigmaLike = {
    createRectangle: () => figmaNodeProxy(ctx.tx.createRectangle(), 'rect'),
    createEllipse: () => figmaNodeProxy(ctx.tx.createEllipse() as StagedAll, 'ellipse'),
    createFrame: () => figmaNodeProxy(ctx.tx.createFrame(), 'frame'),
    createText: () => figmaNodeProxy(ctx.tx.createText() as StagedAll, 'text'),
    createLine: () => figmaNodeProxy(ctx.tx.createLine() as StagedAll, 'line'),
    getNodeById: (id) => figmaNodeProxy(ctx.tx.node(nodeId(id))),
    currentPage: makeStrictProxy(
      {
        get selection(): readonly FigmaNode[] {
          return ctx.selectionIds.map((id: NodeId) => figmaNodeProxy(ctx.tx.node(id)));
        },
      },
      'figma',
      'figma.currentPage',
    ),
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
