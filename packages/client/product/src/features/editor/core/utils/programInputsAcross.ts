import {
  equalFill,
  readProgramInput,
  withProgramInput,
  writeProgramInput,
  type Fill,
  type ProgramInputSpec,
  type ProgramInputValue,
} from '@repo/paint';
import { MIXED } from './mixed';

/** One program usage — a program fill's paint or a program effect. */
export interface ProgramItem {
  readonly programId: string;
  readonly inputs: Readonly<Record<string, ProgramInputValue>>;
}

/**
 * The program the items share, or `null` when there are none or they name
 * different programs.
 */
export function commonProgramId(items: readonly ProgramItem[]): string | null {
  const first = items[0]?.programId;
  if (first === undefined) return null;
  return items.every((item) => item.programId === first) ? first : null;
}

function equalInputValue(a: ProgramInputValue, b: ProgramInputValue): boolean {
  if (typeof a !== 'object' || typeof b !== 'object') return a === b;
  return a.length === b.length && a.every((axis, index) => axis === b[index]);
}

/**
 * What the panel shows for one knob across items: the common value, `MIXED`
 * when they disagree, or — for a point — a pair whose axes are each a value or
 * `MIXED`, so an axis the layers share keeps showing it.
 */
export type ProgramKnobValue =
  | ProgramInputValue
  | typeof MIXED
  | readonly [number | typeof MIXED, number | typeof MIXED];

/** One edit of a knob: a whole value, or one axis of a point. */
export type ProgramKnobEdit =
  | ProgramInputValue
  | { readonly axis: 0 | 1; readonly value: number };

export function isAxisEdit(
  edit: ProgramKnobEdit,
): edit is { readonly axis: 0 | 1; readonly value: number } {
  return typeof edit === 'object' && !Array.isArray(edit);
}

/**
 * `inputs` with one knob edited. An axis edit merges into the item's OWN
 * stored point (its default only when it stores none), so a multi-layer edit
 * of X leaves every layer's Y alone.
 */
export function withProgramKnobEdit(
  inputs: Readonly<Record<string, ProgramInputValue>>,
  spec: ProgramInputSpec,
  edit: ProgramKnobEdit,
): Readonly<Record<string, ProgramInputValue>> {
  if (!isAxisEdit(edit)) return withProgramInput(inputs, spec, edit);
  const own = readProgramInput(spec, inputs[spec.name]);
  const next: [number, number] = [
    Array.isArray(own) ? (own[0] ?? 0) : 0,
    Array.isArray(own) ? (own[1] ?? 0) : 0,
  ];
  next[edit.axis] = edit.value;
  return withProgramInput(inputs, spec, writeProgramInput(spec, next));
}

/**
 * The effective value of every knob across items using one program: the value
 * when every item reads the same (after `readProgramInput` clamps it to the
 * spec), `MIXED` when they disagree — per axis for a point, so a shared axis
 * is not hidden. `null` when the items use different programs — their knobs
 * are not the same knobs.
 */
export function commonProgramInputs(
  items: readonly ProgramItem[],
  specs: readonly ProgramInputSpec[],
): Record<string, ProgramKnobValue> | null {
  if (commonProgramId(items) === null) return null;
  return Object.fromEntries(
    specs.map((spec) => {
      const [first, ...rest] = items.map((item) =>
        readProgramInput(spec, item.inputs[spec.name]),
      );
      if (rest.every((value) => equalInputValue(first!, value)))
        return [spec.name, first!];
      if (spec.type === 'point') {
        const axes = [0, 1].map((axis) => {
          const own = (first as readonly number[])[axis]!;
          return rest.every(
            (value) => (value as readonly number[])[axis] === own,
          )
            ? own
            : MIXED;
        }) as [number | typeof MIXED, number | typeof MIXED];
        if (axes[0] !== MIXED || axes[1] !== MIXED) return [spec.name, axes];
      }
      return [spec.name, MIXED];
    }),
  );
}

/**
 * Two fill lists that the panel can show as the same rows: equal fill by fill,
 * except that two program paints at one position always match — their program
 * and knobs are reconciled per row instead (`commonProgramInputs`).
 */
export function equalFillListsAcrossPrograms(
  left: readonly Fill[],
  right: readonly Fill[],
): boolean {
  return (
    left.length === right.length &&
    left.every((fill, index) => {
      const other = right[index]!;
      if (fill.paint.type === 'program' && other.paint.type === 'program')
        return (
          fill.opacity === other.opacity &&
          fill.visible === other.visible &&
          fill.blendMode === other.blendMode
        );
      return equalFill(fill, other);
    })
  );
}
