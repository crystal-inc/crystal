import { useState } from 'react';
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
 * Set SELECTION is the one thing with nothing to drive here: in the panel it
 * chooses which Set's Tokens the list below shows, and the canvas list shows
 * every enabled Set merged. It is held locally so the rows behave the way they
 * do everywhere else, and so the day the canvas list follows a Set, the state
 * is already where it would need to be.
 */
export function CanvasTokenSettings() {
  const [selectedSetId, setSelectedSetId] = useState<string | null>(null);

  return (
    <div className='flex w-[280px] flex-col py-1'>
      <TokenThemesSection />
      <TokenSetsSection
        activeSetId={selectedSetId}
        onSelectSet={setSelectedSetId}
      />
    </div>
  );
}
