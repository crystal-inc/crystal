import { useSyncExternalStore } from 'react';
import {
  equalFillListsAcrossPrograms,
  withProgramKnobEdit,
  type ProgramKnobEdit,
} from '@/features/editor/core/utils/programInputsAcross';
import { generateId } from '@repo/shared';
import {
  BLACK,
  isProgramPaint,
  solidFill,
  type Fill,
  type Paint,
  type ProgramInputSpec,
  type ProgramPaint,
} from '@repo/paint';
import { captureTextRange, identifyTextFills } from '@repo/engine/nodes';
import {
  textRangeReferenceForTarget,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import { createSetPropertyIntent } from '@repo/engine/operations';
import {
  modeForNode,
  useTextEditScope,
} from '@/features/editor/core/text/editScope';
import { applyMarkAtScope } from '@/features/editor/core/text/applyTextEdit';
import { readTextScopeFills } from '@/features/editor/core/text/readTextScopeFills';
import { resolveActiveTextEditorMarks } from '@/features/editor/core/text-creation-properties/textValueReader';
import {
  MIXED,
  isMixed,
  reduceToMixed,
} from '@/features/editor/core/utils/mixed';
import {
  getActiveTextEditingContextSnapshot,
  subscribeActiveTextEditingContext,
} from '@/features/text-editor/activeContext';
import { useEditSelection } from './useEditSelection';

const EMPTY_FILLS: readonly Fill[] = [];

/** Text owns caret/range semantics; the Fill controls and authored paints are shared. */
export function useTextFill(targets: readonly ResolvedSceneTarget[]) {
  const ids = targets.flatMap(({ target }) =>
    target.kind === 'node' ? [target.nodeId] : [],
  );
  const scope = useTextEditScope(ids);
  const snapshot = useSyncExternalStore(
    subscribeActiveTextEditingContext,
    getActiveTextEditingContextSnapshot,
    getActiveTextEditingContextSnapshot,
  );
  const edit = useEditSelection(targets);
  const read = (resolved: ResolvedSceneTarget) => {
    const { node, target } = resolved;
    const mode =
      target.kind === 'node'
        ? modeForNode(scope, target.nodeId)
        : { kind: 'whole' as const };
    const active =
      target.kind === 'node' &&
      snapshot.context?.nodeId === target.nodeId &&
      snapshot.context.fragment === node.components.text?.doc &&
      snapshot.state &&
      mode.kind !== 'whole'
        ? {
            doc: snapshot.state.doc,
            ...(mode.kind === 'cursor'
              ? { cursorMarks: resolveActiveTextEditorMarks(snapshot.state) }
              : {}),
          }
        : undefined;
    return readTextScopeFills(node, mode, active);
  };
  const common = reduceToMixed(
    targets.map(read),
    EMPTY_FILLS,
    equalFillListsAcrossPrograms,
  );
  const mixed = isMixed(common);
  const fills = mixed ? EMPTY_FILLS : common;
  const active =
    scope.kind === 'range'
      ? targets.find(
          ({ target }) =>
            target.kind === 'node' && target.nodeId === scope.nodeId,
        )
      : undefined;
  const reference = active && textRangeReferenceForTarget(active);
  const range =
    scope.kind === 'range' && reference
      ? captureTextRange(reference, { from: scope.from, to: scope.to })
      : undefined;

  const write = (
    label: string,
    change: (current: readonly Fill[]) => readonly Fill[],
  ) => {
    if (scope.kind === 'cursor') {
      const next = identifyTextFills(change(fills));
      void applyMarkAtScope(scope, ids, 'fills', next).catch((error) =>
        console.error('Edit text fill failed:', error),
      );
      return;
    }
    edit(label, (resolved) => {
      if (
        scope.kind === 'range' &&
        !(
          resolved.target.kind === 'node' &&
          resolved.target.nodeId === scope.nodeId
        )
      )
        return undefined;
      const current = read(resolved);
      return createSetPropertyIntent(
        resolved.target,
        { kind: 'text-field', field: 'fills', ...(range ? { range } : {}) },
        identifyTextFills(change(current === MIXED ? EMPTY_FILLS : current)),
      );
    });
  };

  return {
    fills,
    mixed,
    range,
    bindingEnabled: scope.kind !== 'cursor',
    addFill: () =>
      write('Add fill', (current) => [
        ...current,
        { ...solidFill(BLACK), referenceId: generateId() },
      ]),
    removeFill: (index: number) =>
      write('Remove fill', (current) =>
        current.filter((_, position) => position !== index),
      ),
    updateFill: (index: number, patch: Partial<Fill>) =>
      write('Change fill', (current) =>
        current.map((fill, position) =>
          position === index ? { ...fill, ...patch } : fill,
        ),
      ),
    /** Every selected layer's program paint at one row (see `useFill`). */
    programPaintsAt: (index: number): readonly ProgramPaint[] =>
      targets.flatMap((resolved) => {
        const current = read(resolved);
        const paint = isMixed(current) ? undefined : current[index]?.paint;
        return paint && isProgramPaint(paint) ? [paint] : [];
      }),
    /** One knob on every layer, each from its own stored inputs (see `useFill`). */
    setProgramInput: (
      index: number,
      programId: string,
      spec: ProgramInputSpec,
      value: ProgramKnobEdit,
    ) =>
      write('Change fill', (current) =>
        current.map((fill, position) =>
          position === index &&
          isProgramPaint(fill.paint) &&
          fill.paint.programId === programId
            ? {
                ...fill,
                paint: {
                  ...fill.paint,
                  inputs: withProgramKnobEdit(fill.paint.inputs, spec, value),
                },
              }
            : fill,
        ),
      ),
    toggleFillVisibility: (index: number) =>
      write('Change fill visibility', (current) =>
        current.map((fill, position) =>
          position === index ? { ...fill, visible: !fill.visible } : fill,
        ),
      ),
    collapseTo: (paint: Paint, opacity: number) =>
      write('Replace fill', () => [{ paint, opacity, visible: true }]),
    clearAll: () => write('Clear fills', () => []),
  };
}
