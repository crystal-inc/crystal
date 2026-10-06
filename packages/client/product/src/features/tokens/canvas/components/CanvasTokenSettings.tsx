import { useActiveTokenSet } from '@/features/editor/core/tokens';
import { TokenThemesSection } from '../../panel/views/TokenThemesSection';
import { TokenSetsSection } from '../../panel/views/TokenSetsSection';

/**
 * What is ACTIVE, beside the canvas: the same Token Themes control and the same
 * Set list the panel shows, unchanged.
 *
 * Deliberately the panel's own components rather than read-only copies. These
 * decide what resolves, so a second implementation would be a second place for
 * the rules to drift — and a Set's status control is the whole reason to open
 * this.
 *
 * Set SELECTION is the panel's too, through `useActiveTokenSet`, because
 * choosing a Set is one act with one meaning: the Set a designer is authoring
 * into. It used to be held in this component's own `useState`, which nothing
 * else read, so a click here marked a row in a popover that is unmounted on
 * close and left the panel in whatever Set it was already in — the Set's
 * status control was the only thing on this surface that reached the document
 * at all, which is why turning a Set off and on again was the only way to end
 * up in it.
 *
 * Themes are EDITED in the Tokens panel's Table, so "Edit themes" is handed up
 * (`onEditThemes`) rather than opening a second editor here.
 */
export function CanvasTokenSettings({
  onEditThemes,
}: {
  readonly onEditThemes: () => void;
}) {
  const { activeSetId, selectSet } = useActiveTokenSet();

  return (
    <div className='flex w-[280px] flex-col py-1'>
      <TokenThemesSection onEditThemes={onEditThemes} />
      <TokenSetsSection activeSetId={activeSetId} onSelectSet={selectSet} />
    </div>
  );
}
