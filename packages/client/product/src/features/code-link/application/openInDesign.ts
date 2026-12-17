import {
  applyPatch,
  diff,
  fromWorkspace,
  withPageFrom,
} from '@repo/crystal-format';
import type { WorkspaceDoc } from '@repo/workspace';
import { submitWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  pageSourceProject,
  writeSourceLocations,
  type SourceProject,
} from './sourceLocations';
import { planSourceRefresh } from './refreshSourcePages';
import type { ProjectSources } from './projectSources';

export interface SourceDesign {
  readonly pages: readonly { pageId: string; title: string }[];
  readonly diagnostics: readonly string[];
}

const LABEL = 'Open project in design';

export async function openInDesign(input: {
  doc: WorkspaceDoc;
  project: SourceProject;
  readSources(): Promise<ProjectSources>;
  isCurrent(): boolean;
  onStep?(step: string): void;
  confirmRefresh?: (editedPages: readonly string[]) => Promise<boolean>;
}): Promise<SourceDesign> {
  const { doc, project, onStep } = input;
  const assertCurrent = () => {
    if (!input.isCurrent())
      throw new Error('The active document changed during import.');
  };
  onStep?.('Reading project sources');
  const { sources, truncated, readAsset } = await input.readSources();
  assertCurrent();
  onStep?.('Reading screens from source');
  const { importSourceWebProject } = await import('./importSourceWebProject');
  const imported = await importSourceWebProject({
    sources,
    readAsset,
    projectId: project.projectId,
    name: project.name,
  });
  assertCurrent();
  const diagnostics = [...imported.diagnostics];
  if (truncated)
    diagnostics.unshift(
      'Some source files exceeded the import limits. The imported screens may be incomplete.',
    );
  if (!imported.pages.length)
    throw new Error(
      diagnostics.join('\n') ||
        'No supported web screens were found in these source files.',
    );

  const refresh = input.confirmRefresh
    ? await planSourceRefresh(
        doc,
        imported.pages,
        input.confirmRefresh,
        project.origin === 'folder',
      )
    : null;
  if (refresh && !refresh.approved)
    return { pages: [], diagnostics: ['Refresh cancelled.'] };
  const label = refresh ? 'Refresh screens from source' : LABEL;
  onStep?.('Opening the screens');
  const pages = await submitWorkspaceAction(doc, label, async () => {
    assertCurrent();
    refresh?.assertUnchanged();
    const toWrite = imported.pages.filter(({ pageId }) => {
      if (!doc.getPage(pageId)) return true;
      const owner = pageSourceProject(doc, pageId);
      if (
        owner?.projectId !== project.projectId ||
        owner.origin !== project.origin
      )
        throw new Error('An existing page already uses this screen ID.');
      return !!refresh;
    });
    if (toWrite.length) {
      const before = fromWorkspace(doc);
      let after = before;
      for (const page of toWrite) {
        for (const nodeId of page.document.nodes.keys()) {
          if (
            after.nodes.has(nodeId) &&
            after.nodes.get(nodeId)?.pageId !== page.pageId
          )
            throw new Error(
              'An existing layer already uses an imported layer ID.',
            );
        }
        after = withPageFrom(after, page.document, page.pageId);
      }
      const applied = await applyPatch(doc, diff(before, after), {
        label,
        authority: { kind: 'user' },
      });
      if (applied.rejected.length)
        throw new Error(applied.rejected[0]!.message);
      assertCurrent();
      writeSourceLocations(doc, toWrite, project, sources);
    }
    return imported.pages.map(({ pageId, title }) => ({
      pageId,
      title: doc.getPage(pageId)?.name ?? title,
    }));
  });
  return { pages, diagnostics };
}
