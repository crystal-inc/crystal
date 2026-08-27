import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import styles from './trust-band.module.css';

export function TrustBand(): JSX.Element {
  return (
    <section
      aria-label={landingCopy.navigationLabel}
      className={styles.band}
      data-section="trust-band"
    >
      <div className={styles.grid}>
        {landingCopy.framer.wordmarks.map((wordmark, index) => (
          <span data-wordmark key={`${wordmark}-${index}`}>
            {wordmark}
          </span>
        ))}
      </div>
    </section>
  );
}
