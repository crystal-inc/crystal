import { type FacadeContext, runWithFacade } from '../runWithFacade';
import { makeStrictProxy } from '../unimplemented';
import { type PenpotShape, penpotShapeProxy } from './node';
import type { NodeId } from '../../../ir/operation';
import type { StagedAll } from '../../universal/recorder';

/** The slice of the penpot plugin root (`penpot`) this thin façade re-shapes. */
export interface PenpotLike {
  createRectangle(): PenpotShape;
  createEllipse(): PenpotShape;
  createBoard(): PenpotShape;
  createText(): PenpotShape;
  readonly selection: readonly PenpotShape[];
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
 * The whole thing is wrapped in {@link makeStrictProxy}, so any unmapped penpot
 * root API (`penpot.ui`, `penpot.library`, `penpot.viewport`, …) throws
 * `Unimplemented('penpot.<x>')` instead of returning a silent `undefined`.
 */
export function penpotFacade(ctx: FacadeContext): PenpotLike {
  // rect/frame handles already carry the full StagedAll surface; ellipse/text are
  // kind-narrowed statically, but the recorder hands back ONE uniform runtime
  // proxy for every kind, so widening to StagedAll is sound.
  const impl: PenpotLike = {
    createRectangle: () => penpotShapeProxy(ctx.tx.createRectangle(), 'rect'),
    createEllipse: () => penpotShapeProxy(ctx.tx.createEllipse() as StagedAll, 'ellipse'),
    createBoard: () => penpotShapeProxy(ctx.tx.createFrame(), 'frame'),
    createText: () => penpotShapeProxy(ctx.tx.createText() as StagedAll, 'text'),
    get selection(): readonly PenpotShape[] {
      return ctx.selectionIds.map((id: NodeId) => penpotShapeProxy(ctx.tx.node(id)));
    },
  };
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
