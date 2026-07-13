import { createSvgLossyReport } from '../../src/svg-export/lossyReport';
import { createIdGen, type SerializeContext } from '../../src/svg-export/context';

/** A fresh `SerializeContext` for unit-testing individual emit modules. */
export function makeCtx(precision = 3): SerializeContext {
  return {
    defs: [],
    report: createSvgLossyReport(),
    precision,
    nextId: createIdGen(),
  };
}
