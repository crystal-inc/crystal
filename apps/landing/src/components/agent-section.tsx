import type { JSX } from 'react';
import { getCopy } from '../content/i18n';
import type { Locale } from '../i18n/locales';
import { SceneFrame } from './scene-frame';

/**
 * "Design with an agent" where the hero's window does not turn into it
 * (under 900px or under reduced motion, hero-merge.ts): the section's intro
 * over the agent turn in an editor window of its own, as the hero shows its
 * scene. Elsewhere the hero becomes this section as it scrolls, so this one
 * stays out of view (agent-section.css).
 */
export function AgentSection({ locale }: { locale: Locale }): JSX.Element {
  const copy = getCopy(locale).agentSection;

  return (
    <section
      aria-labelledby='agent-heading'
      className='agent-section landing-section'
      data-section='agent'
      id='agent'
    >
      <header className='section-intro'>
        <h2 id='agent-heading'>{copy.title}</h2> <p>{copy.lead}</p>
      </header>
      <figure className='agent-window'>
        <SceneFrame
          className='hero-editor-scene'
          label={copy.window.alt}
          segment='chat'
          src='/scenes/agent-turn.html?view=window'
          width={1280}
        />
      </figure>
    </section>
  );
}
