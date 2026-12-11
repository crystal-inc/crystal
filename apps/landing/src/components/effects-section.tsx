'use client';

import type { JSX } from 'react';
import type { landingCopy as englishCopy } from '../content/landing-copy';
import { useCopy } from '../i18n/locale-context';
import { halftoneFlow } from './effects/halftone-flow';
import { lightField } from './effects/light-field';
import { pointerLens } from './effects/pointer-lens';
import { ShaderSurface } from './shader-surface';
import type { ShaderProgram } from './shader-canvas';

type EffectId = (typeof englishCopy.effects.items)[number]['id'];

/** Each tile's program, running live on the page as it runs on the canvas. */
const PROGRAMS: Record<EffectId, () => ShaderProgram> = {
  light: lightField,
  flow: halftoneFlow,
  lens: pointerLens,
};

/**
 * "Beyond what an editor can draw": a strip of tiles across the page, as
 * Raycast lays out its objects. Three GPU programs run live, raised off the
 * page, each over its caption; blank tiles carry the strip out past both
 * edges of the column and fade.
 */
export function EffectsSection(): JSX.Element {
  const copy = useCopy().effects;

  return (
    <section
      aria-labelledby='effects-heading'
      className='effects-section landing-section'
      data-section='effects'
      id='effects'
    >
      <header className='section-intro'>
        <h2 id='effects-heading'>{copy.title}</h2> <p>{copy.lead}</p>
      </header>
      <div className='effect-field'>
        <div className='effect-row'>
          <EffectGhost />
          <ul aria-label={copy.panelsLabel} className='effect-tiles'>
            {copy.items.map((item) => (
              <li className='effect-item' data-panel={item.id} key={item.id}>
                <div className='effect-stage' data-effect={item.id}>
                  <ShaderSurface
                    className='effect-canvas'
                    program={PROGRAMS[item.id as EffectId]}
                  />
                </div>
                <p className='effect-caption'>
                  <strong>{item.name}.</strong> {item.description}
                </p>
              </li>
            ))}
          </ul>
          <EffectGhost />
        </div>
      </div>
    </section>
  );
}

/** A blank tile at the strip's end, where it runs off the page. */
function EffectGhost(): JSX.Element {
  return (
    <span aria-hidden='true' className='effect-item is-ghost'>
      <span className='effect-stage' />
    </span>
  );
}
