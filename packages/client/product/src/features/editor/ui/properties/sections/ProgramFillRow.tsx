import { useState } from 'react';
import type { Fill, ProgramPaint } from '@repo/paint';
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

/**
 * A fill painted by a program: the stack row's gutter and opacity, with the
 * program's name as the toggle that expands its knobs.
 */
export function ProgramFillRow({
  fill,
  paint,
  position,
  onPaintChange,
  onOpacityChange,
  onToggleVisibility,
  onRemove,
}: {
  fill: Fill;
  paint: ProgramPaint;
  position: number;
  onPaintChange: (paint: ProgramPaint) => void;
  onOpacityChange: (opacity: number) => void;
  onToggleVisibility: () => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { name, specs, values, setInput } = useProgramKnobs(
    paint.programId,
    paint.inputs,
    (inputs) => onPaintChange({ ...paint, inputs }),
  );
  const label = name ?? MISSING_PROGRAM_LABEL;
  const rowLabel = `Fill ${position}`;
  const canExpand = specs.length > 0;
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
        <ProgramInputs specs={specs} values={values} onChange={setInput} />
      ) : null}
    </>
  );
}
