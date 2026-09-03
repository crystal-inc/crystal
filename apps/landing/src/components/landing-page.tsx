import type { JSX } from 'react';
import { Hero } from './hero';
import { Intro } from './intro';
import { Navigation } from './navigation';
import { WaitlistProvider } from './waitlist';

export function LandingPage(): JSX.Element {
  return (
    <WaitlistProvider>
      <div className="relative h-svh overflow-hidden bg-white">
        <Intro />
        <Navigation />
        <main className="h-full" id="main-content">
          <Hero />
        </main>
      </div>
    </WaitlistProvider>
  );
}
