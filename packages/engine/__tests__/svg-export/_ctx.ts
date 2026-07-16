import type { ExportDegradation } from '../../src/export';
import { createIdGen, type SerializeContext } from '../../src/svg-export/context';

/**
 * A fresh `SerializeContext` for unit-testing individual emit modules. The
 * degradations the emitter records via `addDegradation` are collected into the
 * exposed `degradations` array so a test can assert them directly (the real
 * serializer drains the same stream per node into an `ExportReport`).
 */
export interface TestSerializeContext extends SerializeContext {
  degradations: ExportDegradation[];
}

export function makeCtx(precision = 3): TestSerializeContext {
  const degradations: ExportDegradation[] = [];
  return {
    defs: [],
    precision,
    nextId: createIdGen(),
    addDegradation(code, detail) {
      degradations.push(detail === undefined ? { code } : { code, detail });
    },
    degradations,
  };
}
