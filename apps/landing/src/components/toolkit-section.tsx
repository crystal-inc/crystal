import type { JSX } from 'react';
import { toolkitCopy } from '../content/toolkit-copy';
import {
  CanvasPreview,
  ComponentsPreview,
  LayoutPreview,
  TokensPreview,
} from './toolkit-previews';

const previews = {
  canvas: CanvasPreview,
  tokens: TokensPreview,
  components: ComponentsPreview,
  layout: LayoutPreview,
};

export function ToolkitSection(): JSX.Element {
  return (
    <section
      aria-labelledby='toolkit-heading'
      className='toolkit-section landing-container'
      data-section='toolkit'
    >
      <header className='toolkit-heading'>
        <h2 id='toolkit-heading'>{toolkitCopy.title}</h2>
        <p>{toolkitCopy.description}</p>
      </header>
      <div className='toolkit-grid'>
        {toolkitCopy.features.map((feature) => {
          const Preview = previews[feature.id];
          return (
            <article
              className='toolkit-card'
              id={`toolkit-${feature.id}`}
              key={feature.id}
            >
              <h3>{feature.label}</h3>
              <Preview />
            </article>
          );
        })}
      </div>
    </section>
  );
}
