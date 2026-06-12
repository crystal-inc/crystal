import { useRef } from 'react';
import { ArrowUpRight, Braces } from 'lucide-react';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { useOrderedSets } from '@/features/variables/shared/hooks';
import { useVariableManagerVisibility } from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { Properties } from '../index';

/** Empty-state right-panel section: per-document variable sets. Matches
 *  the Fill/Stroke pattern from the selected state — section header with
 *  an open-manager action, body is a `Properties.Stack` of full-width
 *  filled chip rows (one per set) or an italic empty-state line. */
export function VariablesSection() {
  const sets = useOrderedSets();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { toggle } = useVariableManagerVisibility();

  const handleOpen = () => toggle(buttonRef);

  return (
    <Properties.Section
      label='Variables'
      defaultOpen={false}
      action={
        <IconButton
          icon={ArrowUpRight}
          variant='compact'
          size={12}
          onClick={handleOpen}
          title='Open variables manager'
        />
      }
    >
      <Properties.Stack gap='1'>
        {sets.length === 0 && (
          <div className='flex items-center h-7 text-[11px] text-foreground-muted italic opacity-60'>
            No sets
          </div>
        )}
        {sets.map((set) => {
          const count = Object.keys(set.variables).length;
          return (
            <button
              key={set.id}
              ref={buttonRef}
              type='button'
              onClick={handleOpen}
              className='flex items-center gap-2 h-7 px-2 rounded-md cursor-pointer text-[11px] hover:bg-[var(--surface-hover)] transition-colors'
              style={{ background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }}
            >
              <Braces size={12} className='text-foreground-muted shrink-0' />
              <span className='truncate flex-1 text-left text-foreground'>{set.name}</span>
              <span className='tabular-nums text-foreground-muted shrink-0'>{count}</span>
            </button>
          );
        })}
      </Properties.Stack>
    </Properties.Section>
  );
}
