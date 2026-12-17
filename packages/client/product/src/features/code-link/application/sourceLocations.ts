import type { WorkspaceDoc } from '@repo/workspace';
import { sha256 } from '@repo/shared';
import type { ImportedSourcePage } from './importSourceWebProject';

import {
  recordImportedCanvas,
  SOURCE_NAMESPACE as NAMESPACE,
} from './refreshSourcePages';
export interface SourceProject {
  readonly projectId: string;
  readonly name: string;
  readonly origin: 'attached' | 'folder';
}

export type LayerLocation = SourceProject &
  ImportedSourcePage['locations'][string] & { readonly fileHash: string };

function write(
  doc: WorkspaceDoc,
  targetId: string,
  key: string,
  data: unknown,
) {
  const result = doc.pluginData.writeShared({
    targetId,
    namespace: NAMESPACE,
    key,
    value: JSON.stringify(data),
  });
  if (!result.ok)
    throw new Error(`Could not save the source link (${result.error.kind}).`);
}

/** The page and its source locations travel through undo, sync and offline persistence together. */
export function writeSourceLocations(
  doc: WorkspaceDoc,
  pages: readonly ImportedSourcePage[],
  project: SourceProject,
  sources: ReadonlyMap<string, string>,
) {
  const hashes = new Map<string, string>();
  for (const page of pages) {
    write(doc, page.pageId, 'project', project);
    recordImportedCanvas(doc, page.pageId);
    for (const node of page.document.nodes.values()) {
      if (
        node.pageId !== page.pageId ||
        Object.hasOwn(page.locations, node.id) ||
        !readLayerLocation(doc, node.id)
      )
        continue;
      doc.pluginData.writeShared({
        targetId: node.id,
        namespace: NAMESPACE,
        key: 'location',
        value: '',
      });
    }
    for (const [nodeId, location] of Object.entries(page.locations)) {
      const text = sources.get(location.file);
      if (text === undefined)
        throw new Error(`Missing source file ${location.file}.`);
      const fileHash = hashes.get(location.file) ?? sha256(text);
      hashes.set(location.file, fileHash);
      write(doc, nodeId, 'location', { ...project, ...location, fileHash });
    }
  }
}

function isSourceProject(
  value: unknown,
): value is SourceProject & Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'origin' in value &&
    (value.origin === 'attached' || value.origin === 'folder') &&
    'projectId' in value &&
    typeof value.projectId === 'string' &&
    'name' in value &&
    typeof value.name === 'string'
  );
}

function parseProject(
  raw: string,
): (SourceProject & Record<string, unknown>) | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isSourceProject(value) ? value : null;
  } catch {
    return null;
  }
}

export function pageProjectData(doc: WorkspaceDoc, pageId: string) {
  return doc.pluginData.readShared(pageId, NAMESPACE, 'project');
}

export function pageSourceProject(
  doc: WorkspaceDoc,
  pageId: string,
): SourceProject | null {
  const raw = pageProjectData(doc, pageId);
  if (!raw) return null;
  const v = parseProject(raw);
  return v ? { projectId: v.projectId, name: v.name, origin: v.origin } : null;
}

export function readLayerLocation(doc: WorkspaceDoc, nodeId: string): string {
  return doc.pluginData.readShared(nodeId, NAMESPACE, 'location');
}

export function decodeLayerLocation(raw: string): LayerLocation | null {
  if (!raw) return null;
  const v = parseProject(raw);
  if (
    !v ||
    !('file' in v) ||
    typeof v.file !== 'string' ||
    !('fileHash' in v) ||
    typeof v.fileHash !== 'string' ||
    !('line' in v) ||
    typeof v.line !== 'number' ||
    !Number.isSafeInteger(v.line) ||
    v.line < 1 ||
    !('start' in v) ||
    typeof v.start !== 'number' ||
    !Number.isSafeInteger(v.start) ||
    v.start < 0 ||
    !('end' in v) ||
    typeof v.end !== 'number' ||
    !Number.isSafeInteger(v.end) ||
    v.end < v.start
  )
    return null;
  return {
    projectId: v.projectId,
    name: v.name,
    origin: v.origin,
    file: v.file,
    fileHash: v.fileHash,
    line: v.line,
    start: v.start,
    end: v.end,
  };
}
