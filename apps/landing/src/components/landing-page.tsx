import type { JSX } from 'react';
import { Hero } from './hero';
import styles from './landing-page.module.css';
import { Navigation } from './navigation';

export function LandingPage(): JSX.Element {
  return (
    <div className={styles.page}>
      <Navigation />
      <main id='main-content'>
        <Hero />
      </main>
    </div>
  );
}
