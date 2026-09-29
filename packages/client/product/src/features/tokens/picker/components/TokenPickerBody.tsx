import { useState, type FormEvent } from 'react';
import { Plus, Search } from '@repo/ui-kit/icons';
import type { SceneTarget } from '@repo/engine/scene';
import type { TokenType } from '@repo/engine/tokens';
import type { PickerAccepts } from '../domain/pickerGroups';
import { usePickerFilter } from '../hooks/usePickerFilter';
import { PickerTokenRow } from './PickerTokenRow';

export interface PickedToken {
  readonly name: string;
  readonly type: TokenType;
}

export interface TokenPickerBodyProps {
  readonly accepts: PickerAccepts;
  readonly sceneTarget?: SceneTarget;
  /** The bound path, or null. Detach is offered even when it is not listed. */
  readonly currentPath: string | null;
  readonly onPick: (token: PickedToken) => void;
  readonly onDetach: () => void;
  /** Absent when the field has no single value to make a Token from. */
  readonly onCreateFromValue?: () => void;
  readonly currentSource?: string;
  readonly onSourceCommit?: (source: string) => void | Promise<unknown>;
}

const ACTION =
  'flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-label text-foreground-secondary outline-none hover:bg-[var(--panel-input-bg)] hover:text-foreground focus-visible:bg-[var(--panel-input-bg)]';

/**
 * The picker's contents without its surface, so the floating picker and the
 * colour picker's Tokens tab are one list (spec §5.4).
 */
export function TokenPickerBody({
  accepts,
  sceneTarget,
  currentPath,
  onPick,
  onDetach,
  onCreateFromValue,
  currentSource,
  onSourceCommit,
}: TokenPickerBodyProps) {
  const { groups, search, setSearch } = usePickerFilter(accepts, sceneTarget);
  const [source, setSource] = useState(currentSource ?? '');

  const commitSource = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = source.trim();
    if (trimmed.length > 0) void onSourceCommit?.(trimmed);
  };

  return (
    <div className='flex flex-col'>
      <div className='flex h-7 items-center gap-1.5 rounded-md bg-[var(--panel-input-bg)] px-2'>
        <Search
          aria-hidden='true'
          size={12}
          strokeWidth={1.5}
          className='shrink-0 text-app-label-muted'
        />
        <input
          type='search'
          aria-label='Search tokens'
          autoComplete='off'
          autoFocus
          placeholder='Search tokens'
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className='min-w-0 flex-1 bg-transparent text-label text-foreground outline-none placeholder:text-app-label-muted'
        />
      </div>

      <div className='mt-1 max-h-[240px] overflow-y-auto'>
        {groups.length === 0 ? (
          <p className='px-2 py-3 text-center text-caption text-app-label-muted'>
            No matching tokens
          </p>
        ) : (
          groups.map((group) => (
            <div key={group.setId} role='group' aria-label={group.setName}>
              <div
                aria-hidden='true'
                className='px-2 pb-0.5 pt-1.5 text-caption text-app-label-muted'
              >
                {group.setName}
              </div>
              {group.tokens.map(({ path, token }) => (
                <PickerTokenRow
                  key={path}
                  path={path}
                  token={token}
                  current={path === currentPath}
                  onPick={onPick}
                />
              ))}
            </div>
          ))
        )}
      </div>

      {onSourceCommit ? (
        <form
          className='mt-1 flex h-7 items-center gap-1.5 rounded-md bg-[var(--panel-input-bg)] px-2'
          onSubmit={commitSource}
        >
          <input
            type='text'
            aria-label='Property source'
            className='min-w-0 flex-1 bg-transparent text-label text-foreground outline-none placeholder:text-app-label-muted'
            placeholder='{token} or literal'
            value={source}
            onChange={(event) => setSource(event.target.value)}
          />
          <button
            type='submit'
            className='text-label text-foreground-secondary hover:text-foreground'
          >
            Apply
          </button>
        </form>
      ) : null}

      {currentPath !== null || onCreateFromValue ? (
        <div className='mt-1 border-t-[0.5px] border-[var(--panel-separator)] pt-1'>
          {currentPath !== null ? (
            <button type='button' className={ACTION} onClick={onDetach}>
              Detach
            </button>
          ) : null}
          {onCreateFromValue ? (
            <button type='button' className={ACTION} onClick={onCreateFromValue}>
              <Plus aria-hidden='true' size={12} strokeWidth={1.5} />
              Create token from this value
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
