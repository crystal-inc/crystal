import { useId, useState } from 'react';
import type { TokenType } from '@repo/engine/tokens';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { ContextMenu } from '@repo/ui-kit/overlays';
import type { ApplyMenuNode } from '../../shared/components/buildApplyMenu';
import { FolderRenameInput } from '../../shared/components/FolderRenameInput';
import { validateGroupRename } from '../domain/groupRename';
import type { TokenGroupBlock } from '../domain/tokenSections';
import { TokenPill } from './TokenPill';
import type {
  TokenCreateRequest,
  TokenGroupActions,
  TokenPillActions,
  TokenSetOption,
} from './types';

interface TokenGroupBlockViewProps {
  readonly type: TokenType;
  readonly block: TokenGroupBlock;
  readonly hasSelection: boolean;
  readonly appliedPaths: ReadonlySet<string>;
  readonly applyMenu: readonly ApplyMenuNode[];
  readonly moveTargetsFor: (setId: string) => readonly TokenSetOption[];
  readonly pathsInSet: (setId: string) => readonly string[];
  readonly pillActions: TokenPillActions;
  readonly groupActions: TokenGroupActions;
  readonly onCreate: (request: TokenCreateRequest) => void;
}

/** Why a group's edits are unavailable: they act on ONE Set's Tokens. */
const MULTI_SET_REASON =
  'This group spans several sets — open a set in Manage Sets & Themes to edit it';

/**
 * One dot-path block of a type Section: an 11px muted sub-heading (with a
 * hover- or focus-revealed `+` and a right-click group menu) over its wrapping pills. The root
 * block (`prefix === ''`) has no heading. Group edits need exactly one Set.
 */
export function TokenGroupBlockView(props: TokenGroupBlockViewProps) {
  const { type, block, pillActions, groupActions } = props;
  const [renaming, setRenaming] = useState(false);
  const reasonId = useId();
  const soleSetId = block.setIds.length === 1 ? block.setIds[0]! : null;

  const pills = (
    <div className='flex flex-wrap gap-1'>
      {block.entries.map((entry) => (
        <TokenPill
          key={`${entry.setId}:${entry.token.id}`}
          entry={entry}
          applied={props.appliedPaths.has(entry.token.path)}
          hasSelection={props.hasSelection}
          applyMenu={props.applyMenu}
          moveTargets={props.moveTargetsFor(entry.setId)}
          actions={pillActions}
        />
      ))}
    </div>
  );

  if (block.prefix === '') return pills;

  return (
    <div className='flex flex-col gap-1.5'>
      {renaming && soleSetId !== null ? (
        <FolderRenameInput
          currentPath={block.prefix}
          parse={(input) =>
            validateGroupRename(
              block.prefix,
              input,
              props.pathsInSet(soleSetId),
            )
          }
          onCommit={async (next) => {
            const done =
              next === block.prefix ||
              (await groupActions.rename(soleSetId, block.prefix, next));
            if (done) setRenaming(false);
            return done;
          }}
          onCancel={() => setRenaming(false)}
        />
      ) : (
        <ContextMenu>
          <ContextMenu.Trigger className='group relative flex h-5 items-center'>
            <span
              className='truncate text-caption font-medium text-app-label-muted'
              aria-describedby={soleSetId === null ? reasonId : undefined}
            >
              {block.prefix}
            </span>
            <SectionAddButton
              label={`Add token in ${block.prefix}`}
              // Revealed on hover or keyboard focus: one per heading, right under
              // the Section's own always-visible +, would read as noise.
              className='ml-auto opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100'
              onClick={(event) =>
                props.onCreate({
                  type,
                  prefix: block.prefix,
                  anchor: event.currentTarget.getBoundingClientRect(),
                  trigger: event.currentTarget,
                })
              }
            />
          </ContextMenu.Trigger>
          <ContextMenu.Content>
            <ContextMenu.Item
              disabled={soleSetId === null}
              onSelect={() => setRenaming(true)}
            >
              Rename
            </ContextMenu.Item>
            <ContextMenu.Item
              disabled={soleSetId === null}
              onSelect={() => {
                if (soleSetId !== null)
                  groupActions.duplicate(soleSetId, block.prefix);
              }}
            >
              Duplicate
            </ContextMenu.Item>
            <ContextMenu.Separator />
            <ContextMenu.Item
              destructive
              disabled={soleSetId === null}
              onSelect={() => {
                if (soleSetId !== null)
                  groupActions.remove(soleSetId, block.prefix);
              }}
            >
              Delete
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu>
      )}
      {soleSetId === null ? (
        <span id={reasonId} className='sr-only'>
          {MULTI_SET_REASON}
        </span>
      ) : null}
      {pills}
    </div>
  );
}
