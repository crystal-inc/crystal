import { useRef, useState, type ReactNode } from 'react';
import { MoreHorizontal } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { FolderRenameInput } from '../../../shared/components/FolderRenameInput';
import { validateGroupRename } from '../../domain/groupRename';
import type { EffectiveTokenEntry } from '../../domain/effectiveTokens';
import { TokenPillMenu } from '../../list/TokenPillMenu';
import type { TokenPillActions, TokenSetOption } from '../../list/types';
import type { UseTokenPanelActions } from '../../list/useTokenPanelActions';

const MENU_BUTTON =
  'ml-auto flex size-5 shrink-0 items-center justify-center rounded text-app-label-muted hover:bg-app-control-hover';

export function TokenTableRowMenu({
  entry,
  actions,
  moveTargets,
  children,
}: {
  readonly entry: EffectiveTokenEntry;
  readonly actions: TokenPillActions;
  readonly moveTargets: readonly TokenSetOption[];
  readonly children: ReactNode;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  return (
    <ContextMenu>
      <div ref={anchor} className='flex min-w-0 items-center'>
        <ContextMenu.Trigger className='min-w-0 flex-1'>
          {children}
        </ContextMenu.Trigger>
        <ContextMenu.ButtonTrigger
          label={`Actions for ${entry.token.path}`}
          className={MENU_BUTTON}
        >
          <MoreHorizontal size={12} aria-hidden='true' />
        </ContextMenu.ButtonTrigger>
      </div>
      <TokenPillMenu
        entry={entry}
        actions={actions}
        moveTargets={moveTargets}
        applyMenu={[]}
        anchor={() => anchor.current?.getBoundingClientRect() ?? new DOMRect()}
        trigger={() => anchor.current}
      />
    </ContextMenu>
  );
}

export function TokenTableGroupMenu({
  setId,
  prefix,
  paths,
  actions,
}: {
  readonly setId: string;
  readonly prefix: string;
  readonly paths: readonly string[];
  readonly actions: UseTokenPanelActions;
}) {
  const [renaming, setRenaming] = useState(false);
  if (renaming)
    return (
      <FolderRenameInput
        label={`Name of group ${prefix}`}
        currentPath={prefix}
        parse={(input) => validateGroupRename(prefix, input, paths)}
        onCommit={async (next) => {
          const saved =
            next === prefix ||
            (await actions.handleRenameGroup(setId, prefix, next));
          if (saved) setRenaming(false);
          return saved;
        }}
        onCancel={() => setRenaming(false)}
      />
    );
  return (
    <ContextMenu>
      <div className='flex items-center'>
        <ContextMenu.Trigger className='min-w-0 flex-1'>
          <span>{prefix}</span>
        </ContextMenu.Trigger>
        <ContextMenu.ButtonTrigger
          label={`Actions for group ${prefix}`}
          className={MENU_BUTTON}
        >
          <MoreHorizontal size={12} aria-hidden='true' />
        </ContextMenu.ButtonTrigger>
      </div>
      <ContextMenu.Content>
        <ContextMenu.Item onSelect={() => setRenaming(true)}>
          Rename
        </ContextMenu.Item>
        <ContextMenu.Item
          onSelect={() => void actions.handleDuplicateGroup(setId, prefix)}
        >
          Duplicate
        </ContextMenu.Item>
        <ContextMenu.Separator />
        <ContextMenu.Item
          destructive
          onSelect={() => void actions.handleDeleteGroup(setId, prefix)}
        >
          Delete
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
