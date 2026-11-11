import type { ProgramEffect } from '@repo/paint';
import { Eye, EyeOff, Minus } from '@repo/ui-kit/icons';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Properties } from '../index';

/**
 * A program effect, listed but not editable: the built-in effect controls do
 * not describe it, so only showing and removing it are offered here.
 */
export function ProgramEffectRow({
  index,
  effect,
  onToggleVisible,
  onRemove,
}: {
  index: number;
  effect: ProgramEffect;
  onToggleVisible: () => void;
  onRemove: () => void;
}) {
  const position = index + 1;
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
        <span className='truncate text-foreground-muted'>Program effect</span>
      </Properties.Field>
    </div>
  );
}
