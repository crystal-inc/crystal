import { useState } from 'react';
import type { Fill, ProgramInputSpec } from '@repo/paint';
import type {
  ProgramItem,
  ProgramKnobEdit,
} from '@/features/editor/core/utils/programInputsAcross';
import { Eye, EyeOff, Minus } from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { ROW_OPACITY_INPUT } from '../../values/color/ColorOpacityRow';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { ProgramInputs } from '../inputs/ProgramInputs';
import { useProgramKnobs } from '../hooks/useProgramKnobs';
import { ProgramRowHeader } from './ProgramRowHeader';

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
        <ProgramRowHeader
          label={label}
          missing={name === null}
          expanded={canExpand ? expanded : undefined}
          onToggle={canExpand ? () => setExpanded((open) => !open) : undefined}
          trailing={
            <PropertyInput
              value={Math.round(fill.opacity * 100)}
              onChange={(value) => onOpacityChange(value / 100)}
              ariaLabel={`${rowLabel} opacity`}
              suffix='%'
              min={0}
              max={100}
              showUnboundTokenPicker={false}
              {...ROW_OPACITY_INPUT}
            />
          }
        />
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
