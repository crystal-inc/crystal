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
        <div aria-hidden="true" className={styles.focusField} />
        <figure className={styles.editorFrame}>
          <Image
            alt={landingCopy.framer.hero.editorAlt}
            fill
            priority
            sizes="(max-width: 800px) 120vw, 1180px"
            src="/crystal-editor.png"
          />
        </figure>
        <figure className={styles.agentFrame}>
          <Image
            alt={landingCopy.framer.hero.agentAlt}
            fill
            priority
            sizes="(max-width: 800px) 90vw, 720px"
            src="/crystal-agent.png"
          />
        </figure>
      </div>
    </section>
  );
}
