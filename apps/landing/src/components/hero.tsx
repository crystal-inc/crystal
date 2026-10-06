import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { ProductTour } from './product-tour';
import { WaitlistTrigger } from './waitlist';
import { ContactDisclosure } from './contact-disclosure';

export function Hero(): JSX.Element {
  const copy = landingCopy.framer.hero;

  return (
    <section className='hero' data-section='hero'>
      <div
        className='hero-copy text-center text-ink'
        data-hero-copy
        data-tour-chrome
      >
        <h1 className='hero-title text-balance'>{copy.title}</h1>
        <p className='hero-description text-pretty'>{copy.description}</p>
        <div className='hero-actions flex items-center justify-center'>
          <WaitlistTrigger
            className='landing-button inline-flex cursor-pointer items-center justify-center gap-3 rounded-full bg-ink font-medium text-white transition-colors hover:bg-black'
            data-hero-support
            placement='hero'
          >
            {copy.utility}
            <svg
              aria-hidden='true'
              className='size-4'
              fill='none'
              viewBox='0 0 16 16'
            >
              <path
                d='m6 4 4 4-4 4'
                stroke='currentColor'
                strokeLinecap='round'
                strokeLinejoin='round'
                strokeWidth='1.5'
              />
            </svg>
          </WaitlistTrigger>
          <ContactDisclosure>
            <summary>{copy.contactAction}</summary>
            <div className='hero-contact-message'>
              <a href={copy.contactHref} className='hero-contact-link'>
                <svg
                  className='hero-contact-mail'
                  aria-hidden='true'
                  viewBox='0 0 24 24'
                  fill='none'
                >
                  <rect
                    x='3'
                    y='5'
                    width='18'
                    height='14'
                    rx='3'
                    stroke='currentColor'
                    strokeWidth='1.5'
                  />
                  <path
                    d='m4 7 6.8 5.1a2 2 0 0 0 2.4 0L20 7'
                    stroke='currentColor'
                    strokeWidth='1.5'
                    strokeLinecap='round'
                  />
                </svg>
                <span className='hero-contact-text'>
                  <span className='hero-contact-email'>
                    hello@crystal.design
                  </span>
                  <span className='hero-contact-caption'>
                    We&apos;d be happy to chat.
                  </span>
                </span>
                <svg
                  className='hero-contact-arrow'
                  aria-hidden='true'
                  viewBox='0 0 16 16'
                  fill='none'
                >
                  <path
                    d='M4 12 12 4M4 4h8v8'
                    stroke='currentColor'
                    strokeWidth='1.3'
                    strokeLinecap='round'
                    strokeLinejoin='round'
                  />
                </svg>
              </a>
            </div>
          </ContactDisclosure>
        </div>
      </div>
      <ProductTour />
    </section>
  );
}
