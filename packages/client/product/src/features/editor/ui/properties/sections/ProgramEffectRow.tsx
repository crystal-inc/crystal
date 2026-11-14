import { useState } from 'react';
import type { ProgramEffect, ProgramInputSpec } from '@repo/paint';
import type {
  ProgramItem,
  ProgramKnobEdit,
} from '@/features/editor/core/utils/programInputsAcross';
import { Eye, EyeOff, Minus } from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Properties } from '../index';
import { ProgramInputs } from '../inputs/ProgramInputs';
import { useProgramKnobs } from '../hooks/useProgramKnobs';
import { ProgramRowHeader } from './ProgramRowHeader';

const MISSING_PROGRAM_LABEL = 'Missing program';
const MIXED_PROGRAM_LABEL = 'Mixed';

/**
 * An effect drawn by a program: the stack row's gutter, with the program's
 * name as the toggle that expands its knobs. `items` holds the row's program
 * effect on every selected layer; when they name different programs (or a
 * layer has no program effect there) the row reads "Mixed" and offers no knobs.
 */
export function ProgramEffectRow({
  index,
  effect,
  items,
  onInputChange,
  onToggleVisible,
  onRemove,
}: {
  index: number;
  effect: ProgramEffect;
  items: readonly ProgramItem[];
  onInputChange: (
    programId: string,
    spec: ProgramInputSpec,
    value: ProgramKnobEdit,
  ) => void;
  onToggleVisible: () => void;
  onRemove: () => void;
}) {
  const position = index + 1;
  const [expanded, setExpanded] = useState(false);
  const { programId, name, specs, values } = useProgramKnobs(items);
  const label =
    programId === null ? MIXED_PROGRAM_LABEL : (name ?? MISSING_PROGRAM_LABEL);
  const canExpand = programId !== null && specs.length > 0;

  return (
    <div role='group' aria-label={`Effect ${position}`}>
      <Properties.Field
        gutter={
          <>
            <IconButton
              icon={effect.visible ? Eye : EyeOff}
              variant='compact'
              ariaLabel={`${effect.visible ? 'Hide' : 'Show'} effect ${position}`}
              onClick={onToggleVisible}
            />
            <IconButton
              icon={Minus}
              variant='compact'
              ariaLabel={`Remove effect ${position}`}
              onClick={onRemove}
            />
          </>
        }
      >
        <ProgramRowHeader
          label={label}
          missing={name === null}
          expanded={canExpand ? expanded : undefined}
          onToggle={canExpand ? () => setExpanded((open) => !open) : undefined}
        />
      </Properties.Field>
      {expanded && canExpand ? (
        <ProgramInputs
          specs={specs}
          values={values}
          onChange={(spec, value) => onInputChange(programId!, spec, value)}
        />
      ) : null}
    </div>
  );
}
