import { useCallback, useMemo } from 'react';
import {
  readProgramInput,
  withProgramInput,
  type ProgramInputSpec,
  type ProgramInputValue,
  type ProgramPaint,
} from '@repo/paint';
import { useProgramDefinition } from '@/features/editor/core/hooks/useProgramDefinition';

/**
 * The knobs of one program paint: the definition's input specs, the effective
 * value of each, and the write that turns an edit into the paint to store.
 *
 * Values are read from the paint it is given (the committed item), and a write
 * starts from that same paint's stored inputs, so a scrub tick always
 * re-derives from the committed state and inputs the definition no longer
 * declares survive untouched.
 */
export function useProgramFillKnobs(
  paint: ProgramPaint,
  onPaintChange: (paint: ProgramPaint) => void,
): {
  /** `null` while the program has no definition in the document. */
  readonly name: string | null;
  readonly specs: readonly ProgramInputSpec[];
  readonly values: Readonly<Record<string, ProgramInputValue>>;
  readonly setInput: (spec: ProgramInputSpec, value: ProgramInputValue) => void;
} {
  const definition = useProgramDefinition(paint.programId);
  const specs = definition?.inputs ?? [];
  const values = useMemo(
    () =>
      Object.fromEntries(
        specs.map((spec) => [
          spec.name,
          readProgramInput(spec, paint.inputs[spec.name]),
        ]),
      ),
    [specs, paint.inputs],
  );
  const setInput = useCallback(
    (spec: ProgramInputSpec, value: ProgramInputValue) =>
      onPaintChange({
        ...paint,
        inputs: withProgramInput(paint.inputs, spec, value),
      }),
    [paint, onPaintChange],
  );
  return { name: definition?.name ?? null, specs, values, setInput };
}
