import type { JSX } from 'react';
import { getCopy } from '../content/i18n';
import type { Locale } from '../i18n/locales';
import { HeroStage } from './hero-stage';
import { SceneFrame } from './scene-frame';
import { TitleWords } from './title-words';

/**
 * The editor window below the hero copy, on the hero's sky (hero-stage.tsx).
 * At first the hero-editor scene: an agent building out an identity on a
 * busy canvas. Scrolled to the middle of the screen (hero-merge.ts), the copy
 * goes, the section's intro and a switch come in above, and the window
 * becomes the agent turn, with Claude Code's terminal behind its lower left.
 * The switch picks what drives the canvas: the chat beside it, or the
 * terminal over MCP.
 */
export function HeroPreview({ locale }: { locale: Locale }): JSX.Element {
  const landingCopy = getCopy(locale);
  const copy = landingCopy.agentSection;

  return (
    <div className='hero-preview' data-hero-merge data-hero-visual>
      <div className='hero-pin' data-hero-scene>
        <HeroStage />
        <div className='hero-merge-head' data-hero-head>
          <header className='section-intro'>
            <h2>
              <TitleWords className='merge-title-word'>{copy.title}</TitleWords>
            </h2>{' '}
            <p>{copy.lead}</p>
          </header>
          <div
            aria-label={copy.modes.label}
            className='hero-modes'
            role='group'
          >
            <button
              aria-pressed='true'
              className='hero-mode nav-action'
              data-hero-mode-button='chat'
              type='button'
            >
              {copy.modes.chat}
            </button>
            <button
              aria-pressed='false'
              className='hero-mode nav-action'
              data-hero-mode-button='mcp'
              type='button'
            >
              {copy.modes.mcp}
            </button>
          </div>
        </div>
        <div className='hero-window' data-hero-mode='chat' data-hero-window>
          <figure
            className='hero-editor'
            data-hero-pane='chat'
            data-product-screen
          >
            <SceneFrame
              className='hero-editor-scene'
              // On a low screen only the window's top shows above the fold, and
              // it would stand empty until scrolled to.
              playFrom={0.1}
              label={landingCopy.framer.hero.editorAlt}
              src='/scenes/hero-editor.html'
              width={1280}
            />
            <SceneFrame
              className='hero-editor-scene hero-agent-scene'
              held
              label={copy.window.alt}
              playFrom={0.1}
              segment='chat'
              src='/scenes/agent-turn.html?view=window'
              width={1280}
            />
          </figure>
          <figure className='hero-terminal' data-hero-pane='mcp'>
            <SceneFrame
              className='hero-terminal-scene'
              held
              label={copy.terminal.alt}
              playFrom={0.1}
              segment='chat'
              src='/scenes/agent-turn.html?view=terminal'
              width={563}
            />
          </figure>
        </div>
      </div>
    </div>
  );
}
