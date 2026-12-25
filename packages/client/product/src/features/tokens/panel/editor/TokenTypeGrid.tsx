import { useId } from 'react';
import type { TokenType } from '@repo/engine/tokens';
import { Select } from '@repo/ui-kit/inputs/Select';
import { MoreHorizontal } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { Tooltip } from '@repo/ui-kit/overlays';
import { TOKEN_TYPE_ICONS } from '../../shared/domain/tokenTypeIcons';
import type { TokenTypeCatalogEntry } from '../../shared/domain/tokenTypeGroups';
import { splitTypeGrid } from '../domain/editorTypes';
import { ACTIVE_SURFACE_CLASS } from '@repo/ui-kit/buttons/activeSurface';
import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';

const { common: COMMON, more: MORE } = splitTypeGrid();

interface TokenTypeGridProps {
  readonly value: TokenType | null;
  readonly onChange: (type: TokenType) => void;
}

/** Five common types and one select for the remaining registry entries. */
export function TokenTypeGrid({ value, onChange }: TokenTypeGridProps) {
  const labelId = useId();
  const other = MORE.find((entry) => entry.type === value);
  const OtherIcon = other ? TOKEN_TYPE_ICONS[other.type] : MoreHorizontal;

  const option = (entry: TokenTypeCatalogEntry) => {
    const Icon = TOKEN_TYPE_ICONS[entry.type];
    const checked = entry.type === value;
    return (
      <Tooltip key={entry.type} text={entry.label}>
        <button
          type='button'
          role='radio'
          aria-checked={checked}
          onClick={() => onChange(entry.type)}
          className={cn(
            'flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 text-caption transition-colors',
            checked
              ? ACTIVE_SURFACE_CLASS
              : `text-foreground hover:bg-surface-hover ${FIELD_SURFACE_CLASS}`,
          )}
        >
          <Icon aria-hidden='true' size={12} strokeWidth={1.5} />
          <span className='truncate'>{entry.label}</span>
        </button>
      </Tooltip>
    );
  };

  return (
    <div className='flex flex-col gap-1'>
      <span id={labelId} className='text-property-label text-app-label-muted'>
        Type
      </span>
      <div className='grid grid-cols-3 gap-1'>
        <div role='radiogroup' aria-labelledby={labelId} className='contents'>
          {COMMON.map(option)}
        </div>
        <Select
          aria-label='More token types'
          value={other?.type ?? ''}
          placeholder='More'
          options={MORE.map((entry) => ({
            value: entry.type,
            label: entry.label,
          }))}
          onChange={(type) => {
            const entry = MORE.find((candidate) => candidate.type === type);
            if (entry) onChange(entry.type);
          }}
          leadingIcon={
            <OtherIcon aria-hidden='true' size={12} strokeWidth={1.5} />
          }
          className={cn(
            'h-7 min-w-0 gap-1 px-1.5 text-caption',
            // Over the field the trigger draws on, its icon and arrow included.
            other &&
              '[background:var(--app-active-bg)]! [box-shadow:var(--app-active-shadow)]! text-[var(--app-active-fg)] [&>*]:text-inherit',
          )}
        />
      </div>
    </div>
  );
}
