import type { ExportDegradation } from '../../src/export';
import {
  createIdGen,
  type DegradationKind,
  type SerializeContext,
} from '../../src/svg-export/context';

/** A recorded degradation plus the outcome `kind` the serializer would drain it
 *  to (`omitted` for a dropped feature, `approximated` for a still-drawn lossy
 *  substitute). `code` stays readable directly (extends `ExportDegradation`). */
export interface RecordedDegradation extends ExportDegradation {
  kind: DegradationKind;
}

/**
 * A fresh `SerializeContext` for unit-testing individual emit modules. The
 * degradations the emitter records via `addDegradation` are collected into the
 * exposed `degradations` array (each tagged with its drained outcome `kind`) so a
 * test can assert them directly (the real serializer drains the same stream per
 * node into an `ExportReport`).
 */
export interface TestSerializeContext extends SerializeContext {
  degradations: RecordedDegradation[];
}

export function makeCtx(precision = 3): TestSerializeContext {
  const degradations: RecordedDegradation[] = [];
  return {
    defs: [],
    precision,
    nextId: createIdGen(),
    addDegradation(code, detail, kind = 'omitted') {
      degradations.push(
        detail === undefined ? { code, kind } : { code, detail, kind },
      );
    },
    degradations,
  };
}
