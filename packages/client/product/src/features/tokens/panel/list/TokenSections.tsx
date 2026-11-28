import { useState } from 'react';
import type { TokenType } from '@repo/engine/tokens';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { Plus } from '@repo/ui-kit/icons';
import { Section } from '@repo/ui-kit/layout/Section';
import type { ApplyMenuNode } from '../../shared/components/buildApplyMenu';
import type { TokenSection } from '../domain/tokenSections';
import { TokenGroupBlockView } from './TokenGroupBlockView';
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
  readonly appliedPaths: ReadonlySet<string>;
  readonly applyMenuFor: (type: TokenType) => readonly ApplyMenuNode[];
  readonly moveTargetsFor: (setId: string) => readonly TokenSetOption[];
  readonly pathsInSet: (setId: string) => readonly string[];
  readonly pillActions: TokenPillActions;
  readonly groupActions: TokenGroupActions;
  readonly onCreate: (request: TokenCreateRequest) => void;
}

/** One ui-kit Section per non-empty Token type (spec §4.2), then the add-type row. */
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
    <div className='flex flex-col'>
      {props.sections.map((section) => (
        <Section
          key={section.type}
          label={section.label}
          count={section.count}
          labelSize='label'
          bodyClassName='px-3 pb-3.5'
          open={props.searching || !collapsed.has(section.type)}
          onOpenChange={(open) => setOpen(section.type, open)}
          action={
            <SectionAddButton
              label={`Add ${section.label} token`}
              onClick={(event) =>
                props.onCreate({
                  type: section.type,
                  prefix: null,
                  anchor: event.currentTarget.getBoundingClientRect(),
                  trigger: event.currentTarget,
                })
              }
            />
          }
        >
          <div className='flex flex-col gap-3'>
            {section.groups.map((block) => (
              <TokenGroupBlockView
                key={block.prefix}
                type={section.type}
                block={block}
                hasSelection={props.hasSelection}
                appliedPaths={props.appliedPaths}
                applyMenu={props.applyMenuFor(section.type)}
                moveTargetsFor={props.moveTargetsFor}
                pathsInSet={props.pathsInSet}
                pillActions={props.pillActions}
                groupActions={props.groupActions}
                onCreate={props.onCreate}
              />
            ))}
          </div>
        </Section>
      ))}
      <button
        type='button'
        className='mx-3 mt-2 flex h-7 self-start items-center gap-1.5 rounded-md px-2 text-label text-app-label-muted transition-colors hover:bg-surface-hover hover:text-foreground'
        onClick={(event) =>
          props.onCreate({
            type: null,
            prefix: null,
            anchor: event.currentTarget.getBoundingClientRect(),
            trigger: event.currentTarget,
          })
        }
      >
        <Plus aria-hidden='true' size={12} strokeWidth={1.5} />
        Add token type
      </button>
    </div>
  );
}
