import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { Hero } from './hero';
import styles from './landing-page.module.css';
import { Navigation } from './navigation';
import { ProductDemo } from './product-demo';

export function LandingPage(): JSX.Element {
  return (
    <div className={styles.page}>
      <Navigation />{' '}
      <main>
        <Hero />{' '}
        <section
          className={styles.productProof}
          data-section="product-proof"
          id="product-proof"
        >
          <h2>{landingCopy.demoLabel}</h2>
          <ProductDemo />
        </section>{' '}
        <section className={styles.placeholder} id="editorial-statement">
          <h2>{landingCopy.statement}</h2>
        </section>{' '}
        <section className={styles.placeholder} id="feature-chapters">
          <h2>{landingCopy.features[0]}</h2>
        </section>{' '}
        <section className={styles.placeholder} id="closing-field">
          <h2>{landingCopy.closing}</h2>
        </section>
      </main>
    </div>
  );
}
