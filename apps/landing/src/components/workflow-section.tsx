import type { JSX } from 'react';
import { landingCopy } from '../content/landing-copy';
import { WorkflowChapter } from './workflow-chapter';
import styles from './workflow.module.css';

export function WorkflowSection(): JSX.Element {
  return (
    <section className={styles.workflow} data-section="workflow" id="workflow">
      <header className={styles.heading} data-motion-surface>
        <h2>{landingCopy.framer.workflow.title}</h2>
        <a href="#closing">{landingCopy.framer.workflow.action}</a>
      </header>
      <div className={styles.chapters}>
        {landingCopy.framer.workflow.chapters.map((chapter, index) => (
          <WorkflowChapter index={index} key={chapter.title} />
        ))}
      </div>
    </section>
  );
}
