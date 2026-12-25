import type { SourceProject } from './sourceLocations';

export interface FileProject {
  readonly project: SourceProject;
  /** The project is attached to this file on this device, so it can run here. */
  readonly attached: boolean;
  /** The pages imported from its sources. */
  readonly screens: readonly { readonly id: string; readonly name: string }[];
}

/** The code projects of a file: those attached on this device, and those its pages were imported from. */
export function fileProjects(
  attached: readonly { readonly id: string; readonly name: string }[],
  pages: readonly { readonly id: string; readonly name: string }[],
  /** The project each imported page came from, by page id. */
  sources: ReadonlyMap<string, SourceProject>,
): FileProject[] {
  const projects = new Map<string, FileProject>(
    attached.map(({ id, name }) => [
      id,
      {
        project: { projectId: id, name, origin: 'attached' },
        attached: true,
        screens: [],
      },
    ]),
  );
  for (const page of pages) {
    const project = sources.get(page.id);
    if (!project) continue;
    const known = projects.get(project.projectId) ?? {
      project,
      attached: false,
      screens: [],
    };
    projects.set(project.projectId, {
      ...known,
      screens: [...known.screens, page],
    });
  }
  return [...projects.values()];
}
