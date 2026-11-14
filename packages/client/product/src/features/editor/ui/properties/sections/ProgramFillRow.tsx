import { useState } from 'react';
import type { Fill, ProgramInputSpec } from '@repo/paint';
import type {
  ProgramItem,
  ProgramKnobEdit,
} from '@/features/editor/core/utils/programInputsAcross';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Minus,
} from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { ProgramInputs } from '../inputs/ProgramInputs';
import { useProgramKnobs } from '../hooks/useProgramKnobs';

const MISSING_PROGRAM_LABEL = 'Missing program';
const MIXED_PROGRAM_LABEL = 'Mixed';

/**
 * A fill painted by a program: the stack row's gutter and opacity, with the
 * program's name as the toggle that expands its knobs. `items` holds the row's
 * program paint on every selected layer; when they name different programs the
 * row reads "Mixed" and offers no knobs.
 */
export function ProgramFillRow({
  fill,
  items,
  position,
  onInputChange,
  onOpacityChange,
  onToggleVisibility,
  onRemove,
}: {
  fill: Fill;
  items: readonly ProgramItem[];
  position: number;
  onInputChange: (
    programId: string,
    spec: ProgramInputSpec,
    value: ProgramKnobEdit,
  ) => void;
  onOpacityChange: (opacity: number) => void;
  onToggleVisibility: () => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { programId, name, specs, values } = useProgramKnobs(items);
  const label =
    programId === null ? MIXED_PROGRAM_LABEL : (name ?? MISSING_PROGRAM_LABEL);
  const rowLabel = `Fill ${position}`;
  const canExpand = programId !== null && specs.length > 0;
  const Chevron = expanded && canExpand ? ChevronDown : ChevronRight;

  return (
    <>
      <Properties.Field
        gutter={
          <>
            <IconButton
              icon={fill.visible ? Eye : EyeOff}
              variant='compact'
              size={13}
              ariaLabel={`${fill.visible ? 'Hide' : 'Show'} fill ${position}`}
              onClick={onToggleVisibility}
            />
            <IconButton
              icon={Minus}
              variant='compact'
              ariaLabel={`Remove fill ${position}`}
              onClick={onRemove}
            />
          </>
        }
      >
        <div className='flex min-w-0 gap-1'>
          {canExpand ? (
            <button
              type='button'
              aria-expanded={expanded}
              aria-label={`${label} knobs`}
              onClick={() => setExpanded((open) => !open)}
              className='text-foreground flex min-w-0 flex-1 items-center gap-1 text-left'
            >
              <Chevron size={12} aria-hidden />
              <span className='truncate'>{label}</span>
            </button>
          ) : (
            <span
              className={`min-w-0 flex-1 truncate ${name === null ? 'text-foreground-muted' : 'text-foreground'}`}
            >
              {label}
            </span>
          )}
          <PropertyInput
            value={Math.round(fill.opacity * 100)}
            onChange={(value) => onOpacityChange(value / 100)}
            ariaLabel={`${rowLabel} opacity`}
            suffix='%'
            min={0}
            max={100}
            showUnboundTokenPicker={false}
            className='w-[52px] shrink-0 !gap-0.5 !px-2 [&_.min-w-8]:!min-w-0'
          />
        </div>
      </Properties.Field>
      {expanded && canExpand ? (
        <ProgramInputs
          specs={specs}
          values={values}
          onChange={(spec, value) => onInputChange(programId!, spec, value)}
        />
      ) : null}
    </>
  );
}
