'use client';

import { useCallback, useState, type JSX } from 'react';
import { connectTourDemo, type TourDemoMode } from './tour-demo-playback';

const VIEWS = ['Overview', 'Activity', 'Settings'] as const;

function ViewIcon({ view }: { view: (typeof VIEWS)[number] }): JSX.Element {
  return (
    <svg
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.65'
      strokeLinecap='round'
      strokeLinejoin='round'
    >
      {view === 'Overview' ? (
        <>
          <rect x='3.5' y='3.5' width='6.5' height='6.5' rx='1.5' />
          <rect x='14' y='3.5' width='6.5' height='6.5' rx='1.5' />
          <rect x='3.5' y='14' width='6.5' height='6.5' rx='1.5' />
          <rect x='14' y='14' width='6.5' height='6.5' rx='1.5' />
        </>
      ) : view === 'Activity' ? (
        <path d='M2.5 12h4l3-8 5 16 3-8h4' />
      ) : (
        <>
          <path d='M4 7h8m5 0h3M4 17h3m5 0h8' />
          <circle cx='14.5' cy='7' r='2.5' />
          <circle cx='9.5' cy='17' r='2.5' />
        </>
      )}
    </svg>
  );
}

export function TourCanvasDemo({ mode }: { mode: TourDemoMode }): JSX.Element {
  const [phase, setPhase] = useState(0);
  const connect = useCallback(
    (canvas: HTMLDivElement | null) => {
      const frame = canvas
        ?.closest('figure')
        ?.querySelector<HTMLIFrameElement>('iframe[data-editor-chrome]');
      if (!frame) return;
      return connectTourDemo(frame, mode, setPhase);
    },
    [mode],
  );
  const agent = mode === 'agent';
  const suggesting = !agent && phase >= 2 && phase < 4;
  const activeView = agent || phase >= 4 ? 'Settings' : 'Activity';

  return (
    <div
      className={`tour-canvas-demo tour-canvas-${mode}`}
      ref={connect}
      data-phase={phase}
      aria-hidden='true'
    >
      <div className='demo-navigation' data-visible={!agent || phase >= 1}>
        <span className='demo-frame-name'>Project navigation</span>
        <div className='demo-segmented-control' data-active-view={activeView}>
          <span
            className='demo-active-segment'
            data-visible={!agent || phase >= 5}
          />
          {VIEWS.map((view, index) => (
            <div
              className='demo-view'
              key={view}
              data-visible={
                agent ? phase >= index + 2 : index < 2 || phase >= 2
              }
              data-active={view === activeView && (!agent || phase >= 5)}
              data-suggestion={index === 2 && suggesting}
            >
              <ViewIcon view={view} />
              <span>{view}</span>
            </div>
          ))}
        </div>
        {suggesting ? (
          <kbd className='demo-inline-tab' data-pressed={phase === 3}>
            Tab <span>↵</span>
          </kbd>
        ) : null}
      </div>
    </div>
  );
}
