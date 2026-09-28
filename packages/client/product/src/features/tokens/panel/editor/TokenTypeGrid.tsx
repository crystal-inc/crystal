import { useId, useState } from 'react';
import type { TokenType } from '@repo/engine/tokens';
import { cn } from '@repo/ui-kit/utils/cn';
import { TOKEN_TYPE_ICONS } from '../../shared/domain/tokenTypeIcons';
import type { TokenTypeCatalogEntry } from '../../shared/domain/tokenTypeGroups';
import { splitTypeGrid } from '../domain/editorTypes';

const { common: COMMON, more: MORE } = splitTypeGrid();

interface TokenTypeGridProps {
  readonly value: TokenType | null;
  readonly onChange: (type: TokenType) => void;
}

/**
 * The type a new Token is created as (spec §4.5): the common types first, the
 * rest of the registry behind "More". Opens already expanded when the chosen
 * type is one of the rest, so the selection is never hidden.
 */
export function TokenTypeGrid({ value, onChange }: TokenTypeGridProps) {
  const labelId = useId();
  const [showMore, setShowMore] = useState(
    () => value !== null && MORE.some((entry) => entry.type === value),
  );

  const option = (entry: TokenTypeCatalogEntry) => {
    const Icon = TOKEN_TYPE_ICONS[entry.type];
    const checked = entry.type === value;
    return (
      <button
        key={entry.type}
        type='button'
        role='radio'
        aria-checked={checked}
        title={entry.label}
        onClick={() => onChange(entry.type)}
        className={cn(
          'flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 text-caption transition-colors',
          checked
            ? 'bg-app-inverted text-app-inverted-foreground'
            : 'bg-[var(--panel-input-bg)] text-foreground hover:bg-surface-hover',
        )}
      >
        <Icon aria-hidden='true' size={12} strokeWidth={1.5} />
        <span className='truncate'>{entry.label}</span>
      </button>
    );
  };

  return (
    <div className='flex flex-col gap-1'>
      <span id={labelId} className='text-property-label text-app-label-muted'>
        Type
      </span>
      <div
        role='radiogroup'
        aria-labelledby={labelId}
        className='grid grid-cols-3 gap-1'
      >
        {COMMON.map(option)}
        {showMore ? MORE.map(option) : null}
      </div>
      {showMore ? null : (
        <button
          type='button'
          aria-expanded={false}
          onClick={() => setShowMore(true)}
          className='self-start text-caption text-foreground-muted hover:text-foreground'
        >
          More
        </button>
      )}
    </div>
  );
}
