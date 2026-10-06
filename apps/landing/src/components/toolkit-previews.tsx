import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import type { JSX } from 'react';
import { EditorEmbedFrame } from './editor-embed-frame';

export function CanvasPreview(): JSX.Element {
  return (
    <div className='toolkit-preview canvas-preview' aria-hidden='true'>
      <figure className='toolkit-canvas-window'>
        <EditorEmbedFrame
          className='toolkit-editor-frame'
          title='Crystal canvas preview'
          loading='lazy'
        />
        <svg className='toolkit-vector' viewBox='0 0 500 300' fill='none'>
          <path
            d='M78 206C78 90 176 68 240 153C304 238 421 184 407 85'
            stroke='#0b0b0b'
            strokeWidth='2'
          />
          <path
            d='m78 206 0-98m162 45-53-70m53 70 61 80m106-148 10 86'
            stroke='#a3a3aa'
            strokeWidth='1'
          />
          <g fill='white' stroke='#0b0b0b' strokeWidth='1.5'>
            <rect x='73' y='201' width='10' height='10' />
            <rect x='235' y='148' width='10' height='10' />
            <rect x='402' y='80' width='10' height='10' />
            <circle cx='78' cy='108' r='4' />
            <circle cx='187' cy='83' r='4' />
            <circle cx='301' cy='233' r='4' />
            <circle cx='417' cy='171' r='4' />
          </g>
        </svg>
      </figure>
    </div>
  );
}

export function TokensPreview(): JSX.Element {
  return (
    <div className='toolkit-preview tokens-preview' aria-hidden='true'>
      <FloatingContainer className='toolkit-token-panel' radius={16}>
        <div className='toolkit-token-heading'>
          <span>Design tokens</span>
          <span>Global</span>
        </div>
        <div className='toolkit-token-row'>
          <i />
          <span>color.ink</span>
          <code>#0B0B0B</code>
        </div>
        <div className='toolkit-token-row'>
          <i />
          <span>color.coral</span>
          <code>#F58C73</code>
        </div>
        <div className='toolkit-token-row'>
          <i />
          <span>color.sky</span>
          <code>#89A9F0</code>
        </div>
        <div className='toolkit-token-footer'>Color · Typography · Spacing</div>
      </FloatingContainer>
    </div>
  );
}

export function ComponentsPreview(): JSX.Element {
  return (
    <div className='toolkit-preview components-preview' aria-hidden='true'>
      <svg
        className='toolkit-component-links'
        viewBox='0 0 600 364'
        fill='none'
        preserveAspectRatio='none'
      >
        <path
          d='M300 133v48H162v60m138-60h138v60'
          stroke='white'
          strokeWidth='1.5'
          vectorEffect='non-scaling-stroke'
        />
      </svg>
      <FloatingContainer className='toolkit-component-master' radius={16}>
        <span className='toolkit-component-name'>◇ Button</span>
        <div className='toolkit-component-button'>Join the waitlist</div>
      </FloatingContainer>
      <FloatingContainer
        className='toolkit-component-instance left'
        radius={16}
      >
        <span className='toolkit-component-name'>◇ Primary</span>
        <div className='toolkit-component-button'>Join the waitlist</div>
      </FloatingContainer>
      <FloatingContainer
        className='toolkit-component-instance right'
        radius={16}
      >
        <span className='toolkit-component-name'>◇ Secondary</span>
        <div className='toolkit-component-button'>Join the waitlist</div>
      </FloatingContainer>
    </div>
  );
}

export function LayoutPreview(): JSX.Element {
  return (
    <div className='toolkit-preview layout-preview' aria-hidden='true'>
      <FloatingContainer className='toolkit-layout-frame' radius={16}>
        <div className='toolkit-layout-heading'>
          <span>Auto layout</span>
          <span>↕ 24</span>
        </div>
        <div className='toolkit-layout-row'>Header</div>
        <div className='toolkit-layout-gap'>24</div>
        <div className='toolkit-layout-row'>Content</div>
        <div className='toolkit-layout-gap'>24</div>
        <div className='toolkit-layout-row'>Footer</div>
      </FloatingContainer>
    </div>
  );
}
