import { useState } from 'react';
import type { ProgramEffect } from '@repo/paint';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Minus,
} from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Properties } from '../index';
import { ProgramInputs } from '../inputs/ProgramInputs';
import { useProgramKnobs } from '../hooks/useProgramKnobs';

const MISSING_PROGRAM_LABEL = 'Missing program';

/**
 * An effect drawn by a program: the stack row's gutter, with the program's
 * name as the toggle that expands its knobs.
 */
export function ProgramEffectRow({
  index,
  effect,
  onInputsChange,
  onToggleVisible,
  onRemove,
}: {
  index: number;
  effect: ProgramEffect;
  onInputsChange: (inputs: ProgramEffect['inputs']) => void;
  onToggleVisible: () => void;
  onRemove: () => void;
}) {
  const position = index + 1;
  const [expanded, setExpanded] = useState(false);
  const { name, specs, values, setInput } = useProgramKnobs(
    effect.programId,
    effect.inputs,
    onInputsChange,
  );
  const label = name ?? MISSING_PROGRAM_LABEL;
  const canExpand = specs.length > 0;
  const Chevron = expanded && canExpand ? ChevronDown : ChevronRight;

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
        {canExpand ? (
          <button
            type='button'
            aria-expanded={expanded}
            aria-label={`${label} knobs`}
            onClick={() => setExpanded((open) => !open)}
            className='text-foreground flex min-w-0 items-center gap-1 text-left'
          >
            <Chevron size={12} aria-hidden />
            <span className='truncate'>{label}</span>
          </button>
        ) : (
          <span
            className={`truncate ${name === null ? 'text-foreground-muted' : 'text-foreground'}`}
          >
            {label}
          </span>
        )}
      </Properties.Field>
      {expanded && canExpand ? (
        <ProgramInputs specs={specs} values={values} onChange={setInput} />
      ) : null}
    </div>
  );
}
