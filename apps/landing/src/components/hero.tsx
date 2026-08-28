import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import styles from './hero.module.css';

export function Hero(): JSX.Element {
  return (
    <section className={styles.hero} data-section="hero">
      <div
        className={styles.inner}
        data-load-motion="hero"
        data-motion-surface
      >
        <h1>{landingCopy.framer.hero.title}</h1>
        <div className={styles.bottomRow}>
          <div className={styles.actions}>
            <a className={styles.primary} href="#product-theater">
              {landingCopy.framer.hero.primary}
            </a>
            <a className={styles.secondary} href="#workflow">
              {landingCopy.framer.hero.secondary}
            </a>
          </div>
          <p data-hero-utility>{landingCopy.framer.hero.utility}</p>
        </div>
      </div>
    </section>
  );
}
