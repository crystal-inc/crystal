import { sha256 } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  assertProjectFolderName,
  rememberBrowserFolder,
  type BrowserProjectFolder,
} from './browserProjectFolder';
import { readProjectSources, type ProjectExecute } from './projectSources';
import type { LayerLocation } from './sourceLocations';

const LINES_AROUND = 2;
const MAX_LINE_LENGTH = 800;

/**
 * The lines around a layer's saved location, numbered, from the chosen
 * `folder` or from the attached project. Rejects when the file is not the one
 * the layer was imported from: its line numbers would point elsewhere.
 */
export async function readSourceExcerpt(input: {
  doc: WorkspaceDoc;
  location: LayerLocation;
  folder?: BrowserProjectFolder;
  execute?: ProjectExecute;
}): Promise<string> {
  const { doc, location, folder } = input;
  if (folder && location.origin === 'folder')
    assertProjectFolderName(folder, location.name);
  const source = folder
    ? await folder.readFile(location.file)
    : (
        await readProjectSources(
          { workspaceId: doc.id, projectId: location.projectId },
          input.execute,
        )
      ).sources.get(location.file);
  if (source === undefined)
    throw new Error('This file was not found in the selected project sources.');
  if (sha256(source) !== location.fileHash)
    throw new Error(
      'This file has changed since import. The saved location refers to the imported version.',
    );
  if (folder) rememberBrowserFolder(doc, location.projectId, folder);
  const first = Math.max(0, location.line - 1 - LINES_AROUND);
  return source
    .split(/\r\n|\n|\r/)
    .slice(first, location.line + LINES_AROUND)
    .map(
      (line, index) =>
        `${first + index + 1}  ${line.length > MAX_LINE_LENGTH ? line.slice(0, MAX_LINE_LENGTH) + '…' : line}`,
    )
    .join('\n');
}
