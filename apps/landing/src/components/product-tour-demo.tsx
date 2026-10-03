'use client';

import Image from 'next/image';
import type { JSX } from 'react';
import { EditorEmbedFrame } from './editor-embed-frame';
import { TourCanvasDemo } from './tour-canvas-demo';
import { connectPointerParallax } from './pointer-parallax';

export function ProductTourDemo({
  mode,
}: {
  mode: 'agent' | 'autocomplete';
}): JSX.Element {
  const agent = mode === 'agent';
  return (
    <figure
      className={`tour-demo tour-demo-${mode}`}
      role='img'
      aria-label={
        agent
          ? 'Design agent creates a project navigation component on the Crystal canvas'
          : 'Autocomplete previews the Settings tab, then accepts it with Tab'
      }
    >
      <EditorEmbedFrame
        agent={agent}
        className='tour-real-editor-frame'
        title={
          agent ? 'Crystal agent workspace' : 'Crystal autocomplete canvas'
        }
      />
      <div className='tour-real-playground' aria-hidden='true'>
        <TourCanvasDemo mode={mode} />
      </div>
    </figure>
  );
}

const integrations = [
  { name: 'Figma', src: '/integrations/figma.svg' },
  { name: 'Slack', src: '/integrations/slack.png' },
  { name: 'GitHub', src: '/integrations/github.svg' },
  { name: 'Notion', src: '/integrations/notion.svg' },
  { name: 'Linear', src: '/integrations/linear.svg' },
  { name: 'Google Drive', src: '/integrations/google-drive.png' },
];

export function IntegrationIcons(): JSX.Element {
  return (
    <div
      className='integration-icons'
      ref={connectPointerParallax}
      role='img'
      aria-label='Figma, Slack, GitHub, Notion, Linear and Google Drive'
    >
      {integrations.map((item, index) => (
        <div
          aria-hidden='true'
          className={`integration-icon integration-icon-${index}`}
          key={item.name}
        >
          <Image src={item.src} alt='' width={74} height={74} unoptimized />
        </div>
      ))}
    </div>
  );
}
