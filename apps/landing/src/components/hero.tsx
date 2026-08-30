import Image from 'next/image';
import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import styles from './hero.module.css';

export function Hero(): JSX.Element {
  return (
    <section className={styles.hero} data-section="hero">
      <div
        className={styles.panel}
        data-load-motion="hero"
        data-motion-surface
      >
        <div className={styles.copy} data-hero-copy>
          <p className={styles.eyebrow}>{landingCopy.framer.hero.eyebrow}</p>
          <h1>
            {landingCopy.framer.hero.title}{' '}
            <em>{landingCopy.framer.hero.titleAccent}</em>
          </h1>
          <p className={styles.support} data-hero-support>
            {landingCopy.framer.hero.utility}
          </p>
          <a className={styles.cta} href="#product-preview">
            {landingCopy.framer.hero.primary}
          </a>
        </div>
        <figure
          className={styles.product}
          data-product-screen
          id="product-preview"
        >
          <Image
            alt={landingCopy.framer.hero.editorAlt}
            height={900}
            priority
            sizes="(max-width: 640px) calc(100vw - 48px), min(64vw, 860px)"
            src="/crystal-editor.png"
            width={1440}
          />
        </figure>
      </div>
    </section>
  );
}
