import type { JSX } from 'react';
import { getCopy } from '../content/i18n';
import type { Locale } from '../i18n/locales';
import { ToolkitTiles } from './toolkit-tiles';

/**
 * "Everything you expect from a design tool": the intro as one statement, as
 * every section's, then what Crystal does, shown in the editor
 * (toolkit-tiles.tsx).
 */
export function ToolkitSection({ locale }: { locale: Locale }): JSX.Element {
  const landingCopy = getCopy(locale);
  const copy = landingCopy.toolkit;

  return (
    <section
      aria-labelledby='toolkit-heading'
      className='toolkit-section landing-section'
      data-section='toolkit'
      id='toolkit'
    >
      <header className='section-intro'>
        <h2 id='toolkit-heading'>{copy.title}</h2> <p>{copy.lead}</p>
      </header>
      <ToolkitTiles copy={copy} scenes={landingCopy.agentSection} />
    </section>
  );
}
