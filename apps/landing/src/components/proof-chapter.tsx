import Image from 'next/image';
import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { proofVisuals } from '../content/landing-visuals';
import styles from './proof-chapters.module.css';

type ProofChapterProps = Readonly<{ index: number }>;

export function ProofChapter({ index }: ProofChapterProps): JSX.Element {
  const copy = landingCopy.framer.proof.chapters[index];
  const visual = proofVisuals[index];

  if (!copy || !visual) {
    throw new RangeError(`Unknown proof chapter: ${index}`);
  }

  return (
    <article className={styles.chapter} data-proof-chapter>
      <header>
        <h2>{copy.title}</h2>
        <p>{copy.support}</p>
      </header>
      <div className={styles.visual}>
        <Image
          alt={copy.title}
          fill
          sizes="(max-width: 800px) 130vw, 1180px"
          src={visual.src}
          style={{
            objectPosition: visual.position,
            transform: `scale(${visual.scale})`,
          }}
        />
        <div aria-hidden="true" className={styles.gridOverlay} />
      </div>
    </article>
  );
}
