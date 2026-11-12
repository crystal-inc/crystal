import type { ProgramInputSpec, ProgramInputValue } from '@repo/paint';
import { useProgramDefinition } from '@/features/editor/core/hooks/useProgramDefinition';
import type { MIXED } from '@/features/editor/core/utils/mixed';
import {
  commonProgramId,
  commonProgramInputs,
  type ProgramItem,
} from '@/features/editor/core/utils/programInputsAcross';

/**
 * The knobs of one program row (a fill paint or an effect) across every
 * selected layer: the program they share, its definition's input specs, and
 * each knob's common value or `MIXED`.
 *
 * Values are read from the items it is given (the committed items); a write
 * starts from each layer's own stored inputs, so a scrub tick re-derives from
 * the committed state and knobs that differ per layer keep their values.
 */
export function useProgramKnobs(items: readonly ProgramItem[]): {
  /** `null` when the layers use different programs at this row. */
  readonly programId: string | null;
  /** `null` while the program has no definition in the document. */
  readonly name: string | null;
  readonly specs: readonly ProgramInputSpec[];
  readonly values: Readonly<Record<string, ProgramInputValue | typeof MIXED>>;
} {
  const programId = commonProgramId(items);
  const definition = useProgramDefinition(programId);
  const specs = definition?.inputs ?? [];
  return {
    programId,
    name: definition?.name ?? null,
    specs,
    values: commonProgramInputs(items, specs) ?? {},
  };
}
