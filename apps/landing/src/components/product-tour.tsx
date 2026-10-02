'use client';

import { useCallback, useRef, useState, type JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { productTourCopy } from '../content/product-tour-copy';
import { EditorEmbedFrame } from './editor-embed-frame';
import {
  getProductTourState,
  type ProductTourStep,
} from './product-tour-progress';
import {
  connectProductTour,
  type ProductTourControls,
} from './product-tour-scroll';
import { ToolPlayground } from './tool-playground';
import { IntegrationIcons, ProductTourDemo } from './product-tour-demo';

export function ProductTour(): JSX.Element {
  const [state, setState] = useState(() => getProductTourState(0));
  const controls = useRef<ProductTourControls | undefined>(undefined);
  const connect = useCallback((preview: HTMLDivElement | null) => {
    if (!preview) return;
    const subscription = connectProductTour(preview, setState);
    controls.current = subscription;
    return () => {
      subscription?.destroy();
      controls.current = undefined;
    };
  }, []);
  const copy = productTourCopy[state.step];

  return (
    <div className='hero-preview relative' data-hero-visual ref={connect}>
      <div
        className='tour-panel'
        data-tour-panel
        data-parallax-surface
        data-scene={state.expansion === 1 ? state.step : undefined}
      >
        <div
          aria-hidden='true'
          className='hero-background absolute inset-0'
          data-hero-field
        />
        {state.active ? (
          <>
            <nav className='tour-navigation' aria-label='Product tour'>
              {productTourCopy.map((point, index) => (
                <button
                  aria-current={state.step === index ? 'step' : undefined}
                  aria-label={point.label}
                  className='tour-point'
                  key={point.label}
                  onClick={() =>
                    controls.current?.goToStep(index as ProductTourStep)
                  }
                  title={point.label}
                  type='button'
                >
                  <span className='tour-progress-bar' aria-hidden='true' />
                </button>
              ))}
            </nav>
            <button
              className='tour-close'
              aria-label='Close product tour'
              onClick={() => controls.current?.exit()}
              type='button'
            >
              <svg aria-hidden='true' fill='none' viewBox='0 0 24 24'>
                <path
                  d='m6 6 12 12M18 6 6 18'
                  stroke='currentColor'
                  strokeWidth='1.8'
                  strokeLinecap='round'
                />
              </svg>
            </button>
          </>
        ) : null}
        {state.expansion === 1 ? (
          <div className='tour-copy' aria-live='polite' aria-atomic='true'>
            <div className='tour-copy-content' key={copy.label}>
              <h2 className='tour-title'>{copy.title}</h2>
              <p className='tour-description'>{copy.description}</p>
            </div>
          </div>
        ) : null}
        {state.expansion === 1 ? (
          state.step === 2 ? (
            <IntegrationIcons />
          ) : (
            <ProductTourDemo
              key={state.step}
              mode={state.step === 0 ? 'agent' : 'autocomplete'}
            />
          )
        ) : (
          <figure
            aria-label={landingCopy.framer.hero.editorAlt}
            className='hero-editor absolute m-0 aspect-[3/2]'
            data-product-screen
            id='product-preview'
            role='img'
          >
            <EditorEmbedFrame
              className='pointer-events-none absolute top-0 left-0 z-[4] h-[800px] w-[1200px] origin-top-left rounded-[16px] border-0 [transform:scale(var(--embed-scale,1))]'
              title={landingCopy.framer.hero.editorAlt}
            />
            <ToolPlayground />
          </figure>
        )}
      </div>
    </div>
  );
}
