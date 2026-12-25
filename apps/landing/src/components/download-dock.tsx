import type { JSX, ReactNode } from 'react';
import styles from './download-dock.module.css';

/**
 * The Dock's apps, left to right, Crystal among the tools a designer keeps
 * beside it. Each icon is the app's own, as macOS draws it
 * (public/download/dock/).
 */
const APPS = [
  { id: 'claude', name: 'Claude' },
  { id: 'linear', name: 'Linear' },
  { id: 'crystal', name: 'Crystal' },
  { id: 'ghostty', name: 'Ghostty' },
  { id: 'slack', name: 'Slack' },
] as const;

/**
 * A Mac's Dock with Crystal in it, over what it is given: the downloads
 * or the waitlist. Pointed at, the Dock magnifies as a Mac's does; pointing at
 * a download or the waitlist's button makes the icons bounce, as an app's does
 * while it opens.
 */
export function DownloadDock({
  children,
}: {
  children: ReactNode;
}): JSX.Element {
  return (
    <div className={styles.stage}>
      <div aria-hidden='true' className={styles.dock}>
        {APPS.map(({ id }) => (
          <span
            className={
              id === 'crystal'
                ? `${styles.place} ${styles.crystal}`
                : styles.place
            }
            key={id}
          >
            <img
              alt=''
              className={styles.icon}
              draggable={false}
              height={256}
              src={`/download/dock/${id}.png`}
              width={256}
            />
          </span>
        ))}
      </div>
      {children}
    </div>
  );
}
