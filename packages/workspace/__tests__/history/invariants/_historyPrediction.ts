/**
 * What the history manager would do with one entry, judged before an undo,
 * and whether `Y.UndoManager` (the oracle world) then did the same. Used by
 * the differential test to recognise the documented, intended rule
 * differences (`history-semantics.test.ts`) — the manager judges the store's
 * STATE ("it still holds what this step left"), Yjs judges item HISTORY.
 */
import {
  UNRESOLVED,
  historyValuesEqual,
  type EntityInstance,
  type HistoryEntityPath,
  type HistoryStep,
  type HistoryTarget,
} from '@repo/engine/history';

export type StepPrediction =
  | {
      readonly kind: 'property';
      readonly entity: HistoryEntityPath;
      readonly key: string;
      readonly current: unknown;
      readonly writes: boolean;
      readonly before: unknown;
    }
  | {
      readonly kind: 'lifecycle';
      readonly entity: HistoryEntityPath;
      readonly writes: boolean;
      readonly before: EntityInstance | null;
    };

/** Only steps on entities that exist now are judged; the rest depend on
 * restores the entry itself makes. */
export function predict(
  steps: readonly HistoryStep[],
  target: HistoryTarget,
): StepPrediction[] {
  const predictions: StepPrediction[] = [];
  for (const step of steps) {
    if (step.kind === 'property') {
      const current = target.readProperty(step.entity, step.key);
      if (current === UNRESOLVED) continue;
      predictions.push({
        kind: 'property',
        entity: step.entity,
        key: step.key,
        current,
        writes: historyValuesEqual(current, step.after),
        before: step.before,
      });
    } else if (step.kind === 'lifecycle') {
      if (step.before === null && step.after === null) continue;
      const current = target.currentInstance(step.entity);
      if (current === UNRESOLVED) continue;
      const holds =
        step.after === null
          ? current === null
          : current !== null &&
            target.sameInstance(current, step.after, step.entity);
      predictions.push({
        kind: 'lifecycle',
        entity: step.entity,
        writes: holds,
        before: step.before,
      });
    }
  }
  return predictions;
}

/** Did the oracle decide some predicted step differently? `undone`: it undid
 * the predicted entry rather than skipping it as dead. Lifecycle results are
 * compared by presence (the oracle's incarnations are its own). */
export function differs(
  predictions: readonly StepPrediction[],
  undone: boolean,
  oracle: HistoryTarget,
): boolean {
  if (!undone) return predictions.some((prediction) => prediction.writes);
  for (const prediction of predictions) {
    if (prediction.kind === 'property') {
      const now = oracle.readProperty(prediction.entity, prediction.key);
      if (now === UNRESOLVED) continue;
      if (
        !historyValuesEqual(
          now,
          prediction.writes ? prediction.before : prediction.current,
        )
      )
        return true;
      continue;
    }
    if (!prediction.writes) continue;
    const now = oracle.currentInstance(prediction.entity);
    if (now === UNRESOLVED) continue;
    if ((prediction.before === null) !== (now === null)) return true;
  }
  return false;
}
