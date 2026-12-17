import { CODE_LINK_LIMITS } from '@repo/api-contracts';
import {
  isSourceFile,
  selectProjectSources,
  SKIPPED_DIRECTORIES,
} from '@repo/code-link/projectFiles';
import type { WorkspaceDoc } from '@repo/workspace';
import type { ProjectSources } from './projectSources';
import { MAX_SOURCE_IMAGE_BYTES, isSourceImagePath } from './sourceImages';

export interface BrowserProjectFolder {
  readonly name: string;
  readSources(): Promise<ProjectSources>;
  readFile(path: string): Promise<string | undefined>;
}

/** Read admitted source text and retain local raster handles for on-demand reads. */
export function browserProjectFolder(
  files: Iterable<File>,
): BrowserProjectFolder {
  let name = '';
  const candidates: { path: string; size: number; file: File }[] = [];
  const images = new Map<string, File>();
  for (const file of files) {
    const [root, ...parts] = file.webkitRelativePath.split('/');
    if (
      !root ||
      !parts.length ||
      parts.some((part) => !part || part === '..' || part === '.')
    )
      continue;
    if (name && root !== name) throw new Error('Select one project folder.');
    name = root;
    const path = parts.join('/');
    const leaf = parts.pop()!;
    if (parts.some((p) => p.startsWith('.') || SKIPPED_DIRECTORIES.has(p)))
      continue;
    if (isSourceImagePath(leaf)) {
      if (
        file.size <= MAX_SOURCE_IMAGE_BYTES &&
        images.size < CODE_LINK_LIMITS.files
      )
        images.set(path, file);
      continue;
    }
    if (!isSourceFile(leaf) || leaf.endsWith('-lock.json')) continue;
    candidates.push({ path, size: file.size, file });
  }
  if (!name) throw new Error('The selected folder is empty.');
  const { selected, truncated } = selectProjectSources(
    candidates,
    CODE_LINK_LIMITS,
  );
  const admitted = new Map(selected.map(({ path, file }) => [path, file]));
  return {
    name,
    async readSources() {
      const sources = new Map(
        await Promise.all(
          [...admitted].map(
            async ([path, file]) => [path, await file.text()] as const,
          ),
        ),
      );
      return {
        sources,
        truncated,
        readAsset: async (path: string) => images.get(path),
      };
    },
    async readFile(path) {
      return admitted.get(path)?.text();
    },
  };
}

// The latest folder grant belongs to this in-memory document. A new selection replaces it.
// After a reload or when viewing another project the inspector requests a fresh selection.
const folderGrants = new WeakMap<
  WorkspaceDoc,
  { projectId: string; folder: BrowserProjectFolder }
>();

export function rememberBrowserFolder(
  doc: WorkspaceDoc,
  projectId: string,
  folder: BrowserProjectFolder,
) {
  folderGrants.set(doc, { projectId, folder });
}

export function grantedBrowserFolder(
  doc: WorkspaceDoc,
  projectId: string,
): BrowserProjectFolder | undefined {
  const grant = folderGrants.get(doc);
  return grant?.projectId === projectId ? grant.folder : undefined;
}

/** A browser discloses the picked root name, but never its absolute path. */
export function assertProjectFolderName(
  folder: BrowserProjectFolder,
  expected: string,
) {
  if (folder.name !== expected)
    throw new Error(`Choose the original project folder “${expected}”.`);
}
