import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import styles from './closing-composer.module.css';

export function ClosingComposer(): JSX.Element {
  return (
    <section className={styles.section} data-section='closing' id='closing'>
      <div className={styles.inner} data-motion-surface>
        <h2>{landingCopy.framer.closing.title}</h2>
        <div
          aria-label={landingCopy.framer.closing.prompt}
          className={styles.composer}
          data-inert-composer
          role='img'
        >
          <span>{landingCopy.framer.closing.prompt}</span>
          <div className={styles.utility}>
            <small>{landingCopy.framer.closing.utility}</small>
            <i aria-hidden='true'>↑</i>
          </div>
        </div>
      </div>
    </section>
  );
}
