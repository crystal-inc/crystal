'use client';

import type { JSX } from 'react';
import { teamworkCopy } from '../content/teamwork-copy';
import { connectPointerParallax } from './pointer-parallax';

function TeamCursor({
  name,
  className,
}: {
  name: string;
  className: string;
}): JSX.Element {
  return (
    <div className={`teamwork-cursor ${className}`}>
      <svg viewBox='0 0 24 24' fill='none'>
        <path
          d='M7.92098 2.29951C6.93571 1.5331 5.5 2.23523 5.5 3.48349V20.4923C5.5 21.9145 7.2945 22.5382 8.17661 21.4226L12.3676 16.1224C12.6806 15.7267 13.1574 15.4958 13.6621 15.4958H20.5143C21.9425 15.4958 22.5626 13.6887 21.4353 12.8119L7.92098 2.29951Z'
          fill='currentColor'
          stroke='white'
          strokeWidth='1.2'
        />
      </svg>
      <span>{name}</span>
    </div>
  );
}

export function TeamworkSection(): JSX.Element {
  return (
    <section
      aria-labelledby='teamwork-heading'
      className='teamwork-section'
      ref={connectPointerParallax}
      data-section='teamwork'
      id='after-tour'
      tabIndex={-1}
    >
      <div className='teamwork-copy'>
        <h2 id='teamwork-heading'>{teamworkCopy.title}</h2>
        <p>{teamworkCopy.description}</p>
      </div>
      <div className='teamwork-cursors' aria-hidden='true'>
        <TeamCursor name='Maya' className='teamwork-cursor-coral' />
        <TeamCursor name='Leo' className='teamwork-cursor-blue' />
        <TeamCursor name='Alex' className='teamwork-cursor-lilac' />
        <TeamCursor name='You' className='teamwork-cursor-ink' />
      </div>
    </section>
  );
}
