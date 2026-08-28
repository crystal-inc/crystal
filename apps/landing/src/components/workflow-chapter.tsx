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

  const visualStyle =
    visual.kind === 'single'
      ? ({ '--workflow-scale': visual.crop.scale } as CSSProperties)
      : ({} as CSSProperties);

  return (
    <article className={styles.chapter} data-workflow-chapter>
      <div
        className={`${styles.visual} ${visual.kind === 'connection' ? styles.connectionVisual : ''}`}
        data-workflow-reveal
        style={visualStyle}
      >
        {visual.kind === 'single' ? (
          <Image
            alt={copy.title}
            fill
            sizes="(max-width: 800px) 136vw, 1120px"
            src={visual.crop.src}
            style={{ objectPosition: visual.crop.position }}
          />
        ) : (
          <div className={styles.connectionFrames}>
            <figure
              style={{ '--connection-scale': visual.editor.scale } as CSSProperties}
            >
              <Image
                alt={copy.title}
                fill
                sizes="(max-width: 800px) 118vw, 560px"
                src={visual.editor.src}
                style={{ objectPosition: visual.editor.position }}
              />
            </figure>
            <span aria-hidden="true" data-workflow-connection />
            <figure
              style={{ '--connection-scale': visual.agent.scale } as CSSProperties}
            >
              <Image
                alt={copy.support}
                fill
                sizes="(max-width: 800px) 118vw, 560px"
                src={visual.agent.src}
                style={{ objectPosition: visual.agent.position }}
              />
            </figure>
          </div>
        )}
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
