import { decodeProject, isWorkspaceLocationAllowed } from '../catalogCodec';
import type { CatalogRoots } from './catalogRoots';
import { readRecord, requireTeam } from './catalogRecords';
import type { WorkspaceLocation } from '../types';

export function validateLocation(
  roots: CatalogRoots,
  location: WorkspaceLocation,
): void {
  if (location.kind === 'draft') {
    if (location.userId !== roots.identity.get('userId')) {
      throw new Error('Draft workspace must belong to the local user');
    }
    return;
  }
  requireTeam(roots.teams, location.teamId);
  const projectMap = roots.projects.get(location.projectId);
  const project = projectMap
    ? decodeProject(readRecord(projectMap))
    : undefined;
  if (!isWorkspaceLocationAllowed(location, project)) {
    throw new Error(
      `Project "${location.projectId}" is not a live Project in Team "${location.teamId}"`,
    );
  }
}

export function requireName(value: string): string {
  const name = value.trim();
  if (name.length === 0) throw new Error('Name must not be empty');
  if (name.length > 256) throw new Error('Name must not exceed 256 characters');
  return name;
}

export function requireGeneratedId(value: string, kind: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${kind} ID generator returned an empty value`);
  }
  return value;
}

export function assertRoundTrips<T>(
  persisted: T,
  decode: (raw: unknown) => unknown,
): T {
  decode(persisted);
  return persisted;
}

export function assertActive(destroyed: boolean): void {
  if (destroyed) throw new Error('Local workspace catalog is destroyed');
}
