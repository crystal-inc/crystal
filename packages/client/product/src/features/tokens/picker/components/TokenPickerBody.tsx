import { useRef } from 'react';
import { Plus } from '@repo/ui-kit/icons';
import {
  MENU_LABEL_CLASS_NAME,
  MENU_NOTE_CLASS_NAME,
  MENU_SEPARATOR_CLASS_NAME,
  MenuRow,
  MenuSearch,
} from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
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
}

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
}: TokenPickerBodyProps) {
  const { groups, search, setSearch, context } = usePickerFilter(
    accepts,
    sceneTarget,
  );
  const list = useRef<HTMLDivElement>(null);
  return (
    <div className='flex flex-col'>
      <MenuSearch
        type='search'
        aria-label='Search tokens'
        autoFocus
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          // Another search is another list: it starts at its top.
          if (list.current) list.current.scrollTop = 0;
        }}
      />

      <div ref={list} className='mt-1 max-h-[240px] overflow-y-auto'>
        {groups.length === 0 ? (
          <p className={cn(MENU_NOTE_CLASS_NAME, 'py-3 text-center')}>
            No matching tokens
          </p>
        ) : (
          groups.map((group) => (
            <div key={group.setId} role='group' aria-label={group.setName}>
              <div aria-hidden='true' className={MENU_LABEL_CLASS_NAME}>
                {group.setName}
              </div>
              {group.tokens.map(({ path, token }) => (
                <PickerTokenRow
                  key={path}
                  path={path}
                  token={token}
                  context={context}
                  current={path === currentPath}
                  onPick={onPick}
                />
              ))}
            </div>
          ))
        )}
      </div>

      {currentPath !== null || onCreateFromValue ? (
        <>
          <div aria-hidden='true' className={MENU_SEPARATOR_CLASS_NAME} />
          {currentPath !== null ? (
            <MenuRow onClick={onDetach}>Detach</MenuRow>
          ) : null}
          {onCreateFromValue ? (
            <MenuRow
              icon={<Plus strokeWidth={1.5} />}
              onClick={onCreateFromValue}
            >
              Create token from this value
            </MenuRow>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
