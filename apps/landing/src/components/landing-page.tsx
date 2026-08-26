import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';

export function LandingPage(): JSX.Element {
  return (
    <main>
      <h1>{landingCopy.hero}</h1>
      {' '}
      <section>
        <h2>{landingCopy.demoLabel}</h2>
      </section>
      {' '}
      <section>
        <h2>{landingCopy.statement}</h2>
      </section>
      {' '}
      <section>
        <h2>{landingCopy.features[0]}</h2>
      </section>
      {' '}
      <section>
        <h2>{landingCopy.closing}</h2>
      </section>
    </main>
  );
}
