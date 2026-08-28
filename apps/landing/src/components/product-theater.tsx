import Image from 'next/image';
import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import styles from './product-theater.module.css';

export function ProductTheater(): JSX.Element {
  return (
    <section
      className={styles.section}
      data-section="product-theater"
      id="product-theater"
    >
      <h2 className={styles.visuallyHidden}>
        {landingCopy.framer.hero.theaterHeading}
      </h2>
      <div className={styles.stage} data-motion-surface>
        <figure className={styles.screen} data-product-screen>
          <Image
            alt={landingCopy.framer.hero.editorAlt}
            height={900}
            priority
            sizes="(max-width: 640px) calc(100vw - 32px), (max-width: 1023px) calc(100vw - 40px), 1536px"
            src="/crystal-editor.png"
            width={1440}
          />
        </figure>
      </div>
    </section>
  );
}
