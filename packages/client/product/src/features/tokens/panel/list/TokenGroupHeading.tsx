import { useId, useState } from 'react';
import type { TokenType } from '@repo/engine/tokens';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { FolderRenameInput } from '../../shared/components/FolderRenameInput';
import { validateGroupRename } from '../domain/groupRename';
import type { TokenGroupBlock } from '../domain/tokenSections';
import type { TokenCreateRequest, TokenGroupActions } from './types';

interface TokenGroupHeadingProps {
  readonly type: TokenType;
  readonly block: TokenGroupBlock;
  readonly inline: boolean;
  readonly pathsInSet: (setId: string) => readonly string[];
  readonly groupActions: TokenGroupActions;
  readonly onCreate: (request: TokenCreateRequest) => void;
}

/** Why a group's edits are unavailable: they act on ONE Set's Tokens. */
const MULTI_SET_REASON =
  'This group spans several sets. Open a set in Manage Sets & Themes to edit it';

/** An inline prefix keeps the same group actions as a standalone heading. */
export function TokenGroupHeading(props: TokenGroupHeadingProps) {
  const { type, block, inline, groupActions } = props;
  const [renaming, setRenaming] = useState(false);
  const reasonId = useId();
  const soleSetId = block.setIds.length === 1 ? block.setIds[0]! : null;

  return (
    <div
      className={
        inline
          ? 'min-w-0 max-w-[48%] opacity-0 group-hover/type:opacity-100 group-focus-within/type:opacity-100 focus-within:opacity-100'
          : 'px-2 py-0.5'
      }
    >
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
          <ContextMenu.Trigger className='group relative flex h-5 items-center gap-1'>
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
    </div>
  );
}
