import { useState } from 'react';
import { useTokenSets } from '@/features/editor/core/tokens';
import { useTokenImportFlow } from '../shared/hooks';
import { ManageTokenThemesModal } from '@/features/tokens/themes/components/ManageTokenThemesModal';
import { TokensEmptyState } from './empty/TokensEmptyState';
import { TokenEditorPopover } from './editor/TokenEditorPopover';
import { useTokenEditor } from './editor/useTokenEditor';
import { AddTokenButton } from './header/AddTokenButton';
import { ThemeGroupControls } from './header/ThemeGroupControls';
import { TokenSearchRow } from './header/TokenSearchRow';
import { TokenListPane } from './list/TokenListPane';
import { useTokenPanelActions } from './list/useTokenPanelActions';

/**
 * The Tokens panel — "List" (spec §4). Header rows, then the effective list.
 * The shell titlebar above owns the name, the pin and the `⋯` menu
 * (`TokensTitlebarActions`); nothing here repeats them.
 */
export function TokensView() {
  const editor = useTokenEditor();
  const listActions = useTokenPanelActions();
  const [query, setQuery] = useState('');
  const [themesOpen, setThemesOpen] = useState(false);
  const tokenSets = useTokenSets();
  const importFlow = useTokenImportFlow();
  const hasTokens = [...tokenSets.values()].some((set) => set.tokens.size > 0);

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      {/* With no Tokens the empty state is the whole panel: its own
          "Create first token" is the one way to start, so no header repeats it. */}
      {hasTokens ? (
        <div className='flex shrink-0 flex-col gap-2 border-b-[0.5px] border-[var(--panel-separator)] px-3 pt-1 pb-2'>
          <ThemeGroupControls onEditThemes={() => setThemesOpen(true)} />
          <TokenSearchRow
            query={query}
            onQueryChange={setQuery}
            action={
              <AddTokenButton
                onCreate={(anchor) =>
                  void editor.openCreate({ type: null, prefix: null, anchor })
                }
              />
            }
          />
        </div>
      ) : null}
      {/* The list scrolls on its own below the fixed header rows. */}
      <section
        aria-label='Tokens'
        className='flex min-h-0 flex-1 flex-col overflow-y-auto pb-3'
      >
        {hasTokens ? (
          <TokenListPane
            query={query}
            editor={editor}
            listActions={listActions}
          />
        ) : (
          <TokensEmptyState
            onCreate={(anchor) =>
              void editor.openCreate({ type: null, prefix: null, anchor })
            }
            onImport={importFlow.begin}
          />
        )}
      </section>
      {editor.target ? (
        <TokenEditorPopover
          key={editor.target.key}
          target={editor.target}
          onClose={() => void editor.close()}
          registerFlush={editor.registerFlush}
        />
      ) : null}
      <ManageTokenThemesModal
        open={themesOpen}
        onClose={() => setThemesOpen(false)}
      />
      {listActions.confirmDialog}
      {importFlow.dialog}
    </div>
  );
}
