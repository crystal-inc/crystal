import { useCallback, useSyncExternalStore } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import { usePages } from '@/features/editor/core/hooks/usePage';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/mutations/useWorkspaceProjects';
import { fileProjects, type FileProject } from '../application/fileProjects';
import {
  pageSourceProject,
  type SourceProject,
} from '../application/sourceLocations';

/** The code projects of the open file, following its pages and what is attached on this device. */
export function useFileProjects(doc: WorkspaceDoc): {
  readonly projects: readonly FileProject[];
  /** Attaching a project folder of this device; null where the platform has none. */
  readonly attach: {
    readonly pending: boolean;
    pick(): Promise<void>;
  } | null;
  readonly error: string | null;
} {
  const device = useWorkspaceProjects(doc.id);
  const { pages } = usePages();
  // Text, so that a snapshot taken again compares equal.
  const sources = useSyncExternalStore(
    useCallback((notify) => doc.pluginData.subscribe(notify), [doc]),
    useCallback(
      () =>
        JSON.stringify(
          doc
            .getPages()
            .map(({ id }) => [id, pageSourceProject(doc, id)] as const)
            .filter(([, project]) => project),
        ),
      [doc],
    ),
  );
  return {
    projects: fileProjects(
      device.projects,
      pages,
      new Map(JSON.parse(sources) as [string, SourceProject][]),
    ),
    attach: device.available
      ? { pending: device.pending, pick: device.pickProject }
      : null,
    error: device.error,
  };
}
