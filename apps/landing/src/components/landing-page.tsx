import type { JSX } from 'react';
import type { Locale } from '../i18n/locales';
import { AgentSection } from './agent-section';
import { DirectionsSection } from './directions-section';
import { DownloadSection } from './download-section';
import { EffectsSection } from './effects-section';
import { FaqSection } from './faq-section';
import { Footer } from './footer';
import { Hero } from './hero';
import { LandingMotion } from './landing-motion';
import { Navigation } from './navigation';
import { ToolkitSection } from './toolkit-section';

export function LandingPage({ locale }: { locale: Locale }): JSX.Element {
  return (
    <LandingMotion>
      <Navigation locale={locale} />
      <main className='landing-page bg-white' id='main-content'>
        <Hero locale={locale} />
        <AgentSection locale={locale} />
        <DirectionsSection locale={locale} />
        <ToolkitSection locale={locale} />
        <EffectsSection />
        <FaqSection locale={locale} />
        <DownloadSection locale={locale} />
      </main>
      <Footer locale={locale} />
    </LandingMotion>
  );
}
