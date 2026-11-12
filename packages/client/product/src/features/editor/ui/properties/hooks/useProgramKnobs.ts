import { useCallback, useMemo } from 'react';
import {
  readProgramInput,
  withProgramInput,
  type ProgramInputSpec,
  type ProgramInputValue,
} from '@repo/paint';
import { useProgramDefinition } from '@/features/editor/core/hooks/useProgramDefinition';

type StoredInputs = Readonly<Record<string, ProgramInputValue>>;

/**
 * The knobs of one program item (a fill paint or an effect): the definition's
 * input specs, the effective value of each, and the write that turns an edit
 * into the inputs to store.
 *
 * Values are read from the inputs it is given (the committed item), and a write
 * starts from those same stored inputs, so a scrub tick always re-derives from
 * the committed state and inputs the definition no longer declares survive
 * untouched.
 */
export function useProgramKnobs(
  programId: string,
  inputs: StoredInputs,
  onInputsChange: (inputs: StoredInputs) => void,
): {
  /** `null` while the program has no definition in the document. */
  readonly name: string | null;
  readonly specs: readonly ProgramInputSpec[];
  readonly values: Readonly<Record<string, ProgramInputValue>>;
  readonly setInput: (spec: ProgramInputSpec, value: ProgramInputValue) => void;
} {
  const definition = useProgramDefinition(programId);
  const specs = definition?.inputs ?? [];
  const values = useMemo(
    () =>
      Object.fromEntries(
        specs.map((spec) => [
          spec.name,
          readProgramInput(spec, inputs[spec.name]),
        ]),
      ),
    [specs, inputs],
  );
  const setInput = useCallback(
    (spec: ProgramInputSpec, value: ProgramInputValue) =>
      onInputsChange(withProgramInput(inputs, spec, value)),
    [inputs, onInputsChange],
  );
  return { name: definition?.name ?? null, specs, values, setInput };
}
