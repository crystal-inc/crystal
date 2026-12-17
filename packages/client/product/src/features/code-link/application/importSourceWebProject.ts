import { readWebScreens } from '@repo/code-link/source-web';
import type { CrystalDocument } from '@repo/crystal-format';
import { sha256 } from '@repo/shared';
import { mountSourceScreen, withSourceLayout } from './sourceLayoutHost';
import { measureSourcePage } from './measureSourcePage';
import { resolveSourceUtilities } from './sourceUtilities';
import { createSourceImageResolver } from './sourceImages';
import type { ProjectSources } from './projectSources';

export interface ImportedSourcePage {
  pageId: string;
  title: string;
  document: CrystalDocument;
  locations: Record<
    string,
    { file: string; start: number; end: number; line: number }
  >;
}
export interface SourceWebImportResult {
  pages: ImportedSourcePage[];
  diagnostics: string[];
}

export async function importSourceWebProject(input: {
  sources: ReadonlyMap<string, string>;
  projectId: string;
  name: string;
  readAsset?: ProjectSources['readAsset'];
}): Promise<SourceWebImportResult> {
  const diagnostics = new Set<string>();
  const issue = (message: string) => {
    if (diagnostics.size < 150) diagnostics.add(message);
    else diagnostics.add('Additional source diagnostics were omitted.');
  };
  const pages: ImportedSourcePage[] = [];
  const resolveImages = createSourceImageResolver(
    input.sources,
    input.readAsset,
    issue,
  );
  const offsets = new Map<string, number[]>();
  function lineAt(file: string, offset: number) {
    let lines = offsets.get(file);
    if (!lines) {
      lines = [0];
      for (const m of (input.sources.get(file) ?? '').matchAll(/\r\n|[\r\n]/g))
        lines.push(m.index! + m[0].length);
      offsets.set(file, lines);
    }
    let low = 1,
      high = lines.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (lines[mid]! <= offset) low = mid + 1;
      else high = mid;
    }
    return low;
  }
  await withSourceLayout(async (doc) => {
    for await (const source of readWebScreens(input.sources, issue)) {
      const pageId =
        'web-' +
        sha256(
          JSON.stringify([input.projectId, source.file, source.title]),
        ).slice(0, 24);
      const title =
        source.title === '/' ? input.name : input.name + ' · ' + source.title;
      try {
        const screen = await resolveSourceUtilities(source, issue);
        const images = await resolveImages(screen);
        const nodes = mountSourceScreen(doc, screen, images, issue);
        await Promise.all(
          Array.from(doc.images)
            .filter((img) => img.hasAttribute('src'))
            .map((img) => img.decode()),
        );
        const page = await measureSourcePage(doc, nodes, {
          pageId,
          title,
          lineAt,
          issue,
          source: {
            file: source.file,
            start: 0,
            end: input.sources.get(source.file)!.length,
          },
        });
        if (page) pages.push(page);
      } catch (error) {
        issue(
          source.file +
            ': ' +
            (error instanceof Error
              ? error.message
              : 'Unable to lay out this screen.'),
        );
      }
      // The next screen may involve another compiler; let input/paint proceed between screens.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  });
  return { pages, diagnostics: [...diagnostics] };
}
