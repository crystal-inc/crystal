import { useSyncExternalStore } from 'react';
import {
  subscribeWebImportJobs,
  webImportJob,
  type WebImportJob,
} from '../core/webImportJobs';

/** The web import still filling this file, if any. */
export function useWebImportJob(workspaceId: string): WebImportJob | undefined {
  return useSyncExternalStore(subscribeWebImportJobs, () =>
    webImportJob(workspaceId),
  );
}
