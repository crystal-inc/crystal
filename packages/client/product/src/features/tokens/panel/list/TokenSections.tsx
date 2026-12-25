import { useState } from 'react';
import type { TokenType } from '@repo/engine/tokens';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { ChevronRight } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  FILE_PANEL_HEADING_CLASS,
  FILE_PANEL_LIST_CLASS,
  FILE_PANEL_TEXT_CLASS,
  FILE_PANEL_TRAILING_CLASS,
} from '@/shared/app-shell/filePanelRows';
import type { ApplyMenuNode } from '../../shared/components/buildApplyMenu';
import type { TokenSection } from '../domain/tokenSections';
import { TokenGroupHeading } from './TokenGroupHeading';
import { TokenPill } from './TokenPill';
import type {
  TokenCreateRequest,
  TokenGroupActions,
  TokenPillActions,
  TokenSetOption,
} from './types';

export interface TokenSectionsProps {
  readonly sections: readonly TokenSection[];
  /** A search is active: every Section with matches is forced open. */
  readonly searching: boolean;
  readonly hasSelection: boolean;
  readonly editingTokenId?: string | null;
  readonly appliedPaths: ReadonlySet<string>;
  readonly applyMenuFor: (type: TokenType) => readonly ApplyMenuNode[];
  readonly moveTargetsFor: (setId: string) => readonly TokenSetOption[];
  readonly pathsInSet: (setId: string) => readonly string[];
  readonly pillActions: TokenPillActions;
  readonly groupActions: TokenGroupActions;
  readonly onCreate: (request: TokenCreateRequest) => void;
}

/** A lone path shares its type heading. With several paths each needs its own label. */
export function TokenSections(props: TokenSectionsProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<TokenType>>(
    () => new Set(),
  );
  const setOpen = (type: TokenType, open: boolean) => {
    // A search forces every matching Section open, so a header press then is
    // not the user's collapse choice and must not rewrite the one that
    // returns when the search is cleared.
    if (props.searching) return;
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (open) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  return (
    <div className={cn('flex min-w-0 flex-col gap-4', FILE_PANEL_TEXT_CLASS)}>
      {props.sections.map((section) => {
        const open = props.searching || !collapsed.has(section.type);
        const applyMenu = open ? props.applyMenuFor(section.type) : [];
        const single = section.groups.length === 1 ? section.groups[0] : null;
        const heading = (
          block: TokenSection['groups'][number],
          inline: boolean,
        ) =>
          block.prefix ? (
            <TokenGroupHeading
              block={block}
              type={section.type}
              inline={inline}
              groupActions={props.groupActions}
              pathsInSet={props.pathsInSet}
              onCreate={props.onCreate}
            />
          ) : null;
        return (
          <section key={section.type}>
            <div
              className={cn(
                FILE_PANEL_HEADING_CLASS,
                'group/type relative gap-1 pr-10 pl-0',
              )}
            >
              <button
                type='button'
                aria-label={section.label}
                aria-expanded={open}
                className='flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-[inherit] pl-2 focus-visible:outline-2 focus-visible:-outline-offset-2'
                onClick={() => setOpen(section.type, !open)}
              >
                <span className='truncate'>{section.label}</span>
                {!open && <ChevronRight size={12} aria-hidden='true' />}
                <span
                  className={cn('absolute right-2', FILE_PANEL_TRAILING_CLASS)}
                >
                  {section.count}
                </span>
              </button>
              {single && open ? heading(single, true) : null}
              <SectionAddButton
                label={`Add ${section.label} token`}
                className='opacity-0 group-hover/type:opacity-100 group-focus-within/type:opacity-100 focus-visible:opacity-100'
                onClick={(event) =>
                  props.onCreate({
                    type: section.type,
                    prefix: null,
                    anchor: event.currentTarget.getBoundingClientRect(),
                    trigger: event.currentTarget,
                  })
                }
              />
            </div>
            {open ? (
              <div className='flex min-w-0 flex-col gap-3'>
                {section.groups.map((block) => (
                  <div key={block.prefix} className={FILE_PANEL_LIST_CLASS}>
                    {single ? null : heading(block, false)}
                    {block.entries.map((entry) => (
                      <TokenPill
                        key={`${entry.setId}:${entry.token.id}`}
                        entry={entry}
                        editing={props.editingTokenId === entry.token.id}
                        applied={props.appliedPaths.has(entry.token.path)}
                        hasSelection={props.hasSelection}
                        applyMenu={applyMenu}
                        moveTargets={props.moveTargetsFor(entry.setId)}
                        actions={props.pillActions}
                      />
                    ))}
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
