import { useState } from 'react';
import { ManageTokenThemesModal } from '@/features/tokens/themes/components/ManageTokenThemesModal';
import { TokenEditorPopover } from './editor/TokenEditorPopover';
import { useTokenEditor } from './editor/useTokenEditor';
import { ThemeGroupControls } from './header/ThemeGroupControls';
import { TokenSearchRow } from './header/TokenSearchRow';
import { TokensToolbar } from './header/TokensToolbar';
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

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='flex shrink-0 flex-col gap-2 px-3 pt-1 pb-2'>
        <TokensToolbar
          onCreate={(anchor) =>
            editor.openCreate({ type: null, prefix: null, anchor })
          }
        />
        <ThemeGroupControls onEditThemes={() => setThemesOpen(true)} />
        <TokenSearchRow query={query} onQueryChange={setQuery} />
      </div>
      {/* The list scrolls on its own below the fixed header rows. */}
      <section
        aria-label='Tokens'
        className='flex min-h-0 flex-1 flex-col overflow-y-auto pb-3'
      >
        <TokenListPane
          query={query}
          editor={editor}
          listActions={listActions}
        />
      </section>
      {editor.target ? (
        <TokenEditorPopover
          key={editor.target.key}
          target={editor.target}
          onClose={editor.close}
        />
      ) : null}
      <ManageTokenThemesModal
        open={themesOpen}
        onClose={() => setThemesOpen(false)}
      />
      {listActions.confirmDialog}
    </div>
  );
}
