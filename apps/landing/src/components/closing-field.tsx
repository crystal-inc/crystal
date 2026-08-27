import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import styles from './landing-page.module.css';

export function ClosingField(): JSX.Element {
  return (
    <section
      className={styles.closingField}
      data-section="closing-field"
      id="closing-field"
    >
      <h2>{landingCopy.closing}</h2>{' '}
      <a className={styles.closingLink} href="#product-proof">
        {landingCopy.closingAction}
      </a>
    </section>
  );
}
