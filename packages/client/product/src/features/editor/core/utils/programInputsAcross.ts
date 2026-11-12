import {
  equalFill,
  readProgramInput,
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
 * The effective value of every knob across items using one program: the value
 * when every item reads the same (after `readProgramInput` clamps it to the
 * spec), `MIXED` when they disagree. `null` when the items use different
 * programs — their knobs are not the same knobs.
 */
export function commonProgramInputs(
  items: readonly ProgramItem[],
  specs: readonly ProgramInputSpec[],
): Record<string, ProgramInputValue | typeof MIXED> | null {
  if (commonProgramId(items) === null) return null;
  return Object.fromEntries(
    specs.map((spec) => {
      const [first, ...rest] = items.map((item) =>
        readProgramInput(spec, item.inputs[spec.name]),
      );
      return [
        spec.name,
        rest.every((value) => equalInputValue(first!, value)) ? first! : MIXED,
      ];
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
