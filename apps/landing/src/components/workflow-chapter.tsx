import Image from 'next/image';
import type { CSSProperties, JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { workflowVisuals } from '../content/landing-visuals';
import styles from './workflow.module.css';

type WorkflowChapterProps = Readonly<{ index: number }>;

export function WorkflowChapter({ index }: WorkflowChapterProps): JSX.Element {
  const copy = landingCopy.framer.workflow.chapters[index];
  const visual = workflowVisuals[index];

  if (!copy || !visual) throw new RangeError(`Unknown workflow chapter: ${index}`);

  const visualStyle = {
    '--workflow-scale': visual.scale,
  } as CSSProperties;

  return (
    <article className={styles.chapter} data-workflow-chapter>
      <div className={styles.visual} style={visualStyle}>
        <Image
          alt={copy.title}
          fill
          sizes="(max-width: 800px) 136vw, 1120px"
          src={visual.src}
          style={{ objectPosition: visual.position }}
        />
        <aside aria-hidden="true" className={styles.annotationRail}>
          <span>{copy.action}</span>
          <i />
          <i />
          <i />
        </aside>
      </div>
      <footer>
        <h3>{copy.title}</h3>
        <p>{copy.support}</p>
        <a href="#closing">{copy.action}</a>
      </footer>
    </article>
  );
}
