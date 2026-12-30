import { shallow } from 'zustand/shallow';
import type { WorkspaceDoc } from '@repo/workspace';
import { hasComponent } from '@repo/engine/nodes';

/**
 * One component (a component set) of the open document, as the Components
 * panel lists it.
 *
 * Folders come from the name: `Buttons/Primary` sits in the `Buttons` folder
 * and reads as `Primary`, the convention other design tools share. Nothing is
 * stored besides the name, so moving a component between folders is renaming
 * it.
 */
export interface DocumentComponentEntry {
  readonly pageId: string;
  readonly pageName: string;
  readonly componentSetId: string;
  /** The full name, folder path included. */
  readonly name: string;
  /** The folder path (`Buttons/Icon`), or null at the root. */
  readonly folder: string | null;
  /** The name inside its folder. */
  readonly label: string;
  /** The variant an instance shows by default: what a preview draws. */
  readonly defaultVariantId: string;
  readonly variantCount: number;
  /** Instances of this component across the document. */
  readonly usageCount: number;
  /** Whether its main component can be opened: only on a page a user works on. */
  readonly revealable: boolean;
}

/** One folder of the Components tree: its subfolders, then its components. */
export interface ComponentFolderNode {
  /** The folder's own name: the last segment of its path. */
  readonly name: string;
  /** The full path (`Forms/Inputs`); '' for the root. */
  readonly path: string;
  readonly folders: readonly ComponentFolderNode[];
  readonly entries: readonly DocumentComponentEntry[];
  /** Components in this folder and every folder under it. */
  readonly total: number;
}

/** Split a component name into its folder path and the name inside it. */
export function splitComponentName(name: string): {
  folder: string | null;
  label: string;
} {
  const segments = name
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) return { folder: null, label: name.trim() };
  const label = segments[segments.length - 1]!;
  return segments.length === 1
    ? { folder: null, label }
    : { folder: segments.slice(0, -1).join('/'), label };
}

/** Every component set of the document, in no particular order. */
export function listDocumentComponents(
  doc: WorkspaceDoc,
): DocumentComponentEntry[] {
  const registry = doc.componentRegistry;
  const entries: DocumentComponentEntry[] = [];
  const userPages = new Set(doc.getUserPages().map((page) => page.id));
  for (const { address, node } of registry.getAllComponentSets()) {
    if (!hasComponent(node, 'componentSet')) continue;
    const page = doc.getPage(address.pageId);
    if (!page) continue;
    const { folder, label } = splitComponentName(node.name);
    entries.push({
      pageId: address.pageId,
      pageName: page.name,
      revealable: userPages.has(page.id),
      componentSetId: address.nodeId,
      name: node.name,
      folder,
      label,
      defaultVariantId: node.components.componentSet.defaultVariantId,
      variantCount: registry.getVariants(address).length,
      usageCount: registry.getInstances(address).length,
    });
  }
  return entries;
}

/**
 * `next` with every entry that says what it said in `previous` kept as the same
 * object, and `previous` itself when nothing changed: most edits of a document
 * change no component, so the panel has nothing to draw.
 */
export function keepUnchangedEntries(
  previous: readonly DocumentComponentEntry[],
  next: readonly DocumentComponentEntry[],
): readonly DocumentComponentEntry[] {
  const keyOf = (entry: DocumentComponentEntry) =>
    `${entry.pageId}:${entry.componentSetId}`;
  const before = new Map(previous.map((entry) => [keyOf(entry), entry]));
  const kept = next.map((entry) => {
    const old = before.get(keyOf(entry));
    return old && shallow(old, entry) ? old : entry;
  });
  return shallow(previous, kept) ? previous : kept;
}

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

/**
 * The Components tree, rooted at the document: a folder per path segment,
 * subfolders before components, each in name order. `query` keeps the
 * components whose full name contains it, case aside, and drops folders left
 * empty.
 */
export function buildComponentTree(
  entries: readonly DocumentComponentEntry[],
  query = '',
  /** Folders to show even with nothing in them (left out of a search). */
  emptyFolders: readonly string[] = [],
): ComponentFolderNode {
  const needle = query.trim().toLocaleLowerCase();
  interface Draft {
    name: string;
    path: string;
    folders: Map<string, Draft>;
    entries: DocumentComponentEntry[];
  }
  const root: Draft = { name: '', path: '', folders: new Map(), entries: [] };
  const folderAt = (path: string | null) => {
    let folder = root;
    for (const segment of path?.split('/') ?? []) {
      let next = folder.folders.get(segment);
      if (!next) {
        next = {
          name: segment,
          path: folder.path ? `${folder.path}/${segment}` : segment,
          folders: new Map(),
          entries: [],
        };
        folder.folders.set(segment, next);
      }
      folder = next;
    }
    return folder;
  };
  if (!needle) for (const path of emptyFolders) if (path) folderAt(path);
  for (const entry of entries) {
    if (needle && !entry.name.toLocaleLowerCase().includes(needle)) continue;
    folderAt(entry.folder).entries.push(entry);
  }
  const seal = (draft: Draft): ComponentFolderNode => {
    const folders = [...draft.folders.values()]
      .map(seal)
      .sort((a, b) => collator.compare(a.name, b.name));
    const sorted = draft.entries.sort(
      (a, b) =>
        collator.compare(a.label, b.label) ||
        collator.compare(a.componentSetId, b.componentSetId),
    );
    return {
      name: draft.name,
      path: draft.path,
      folders,
      entries: sorted,
      total:
        sorted.length + folders.reduce((sum, folder) => sum + folder.total, 0),
    };
  };
  return seal(root);
}
