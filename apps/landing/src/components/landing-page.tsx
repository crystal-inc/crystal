import type { JSX } from 'react';
import { Footer } from './footer';
import { Hero } from './hero';
import { Navigation } from './navigation';
import { ProductQuestions } from './product-questions';
import { TeamworkSection } from './teamwork-section';
import { ToolkitSection } from './toolkit-section';
import { WaitlistTrigger } from './waitlist';

export function LandingPage(): JSX.Element {
  return (
    <>
      <main id='main-content'>
        <div className='landing-story' data-tour-story>
          <div className='landing-page bg-white'>
            <Navigation />
            <div className='landing-container min-h-0 flex-1'>
              <Hero />
            </div>
          </div>
        </div>
        <TeamworkSection />
        <ToolkitSection />
        <ProductQuestions />
        <section
          className='landing-continuation landing-container'
          data-section='continuation'
        >
          <h2>Your next idea starts here.</h2>
          <WaitlistTrigger
            className='landing-button cursor-pointer rounded-full bg-ink font-medium text-white transition-colors hover:bg-black'
            placement='continuation'
          >
            Join the waitlist
          </WaitlistTrigger>
        </section>
      </main>
      <Footer />
    </>
  );
}
