import * as Y from 'yjs';
import {
  decodeProject,
  decodeTeam,
  decodeWorkspace,
  encodeProject,
  encodeTeam,
  encodeWorkspace,
} from './catalogCodec';
import {
  applyBootstrap,
  createBootstrap,
  decodeBootstrap,
} from './local/catalogBootstrap';
import { getCatalogRoots } from './local/catalogRoots';
import { createRecordMap } from './local/catalogRecords';
import type { TeamId } from './types';

export type CatalogBootstrapIds = Readonly<{
  userId: string;
  teamId: string;
  projectId: string;
  workspaceId: string;
}>;
export type CatalogTeamAlias = Readonly<{ from: string; to: string }>;
export type HostedCatalogBootstrap = Readonly<{
  bootstrapIds: CatalogBootstrapIds;
  teamAliases: readonly CatalogTeamAlias[];
}>;

export function decodeHostedCatalogBootstrap(
  raw: unknown,
): HostedCatalogBootstrap {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('bootstrapIds' in raw) ||
    !('teamAliases' in raw)
  )
    throw new Error('Invalid hosted catalog bootstrap');
  const ids = raw.bootstrapIds;
  if (!ids || typeof ids !== 'object')
    throw new Error('Invalid hosted catalog bootstrap');
  const id = (key: string) => {
    const value = Reflect.get(ids, key);
    if (typeof value !== 'string' || !value || value.length > 256)
      throw new Error('Invalid hosted catalog ID');
    return value;
  };
  if (!Array.isArray(raw.teamAliases))
    throw new Error('Invalid hosted catalog aliases');
  const teamAliases = raw.teamAliases.map((alias: unknown) => {
    if (
      !alias ||
      typeof alias !== 'object' ||
      !('from' in alias) ||
      !('to' in alias) ||
      typeof alias.from !== 'string' ||
      typeof alias.to !== 'string' ||
      !alias.from ||
      !alias.to ||
      alias.from === alias.to
    )
      throw new Error('Invalid hosted catalog alias');
    return { from: alias.from, to: alias.to };
  });
  return {
    bootstrapIds: {
      userId: id('userId'),
      teamId: id('teamId'),
      projectId: id('projectId'),
      workspaceId: id('workspaceId'),
    },
    teamAliases,
  };
}

/** One initializer for both offline catalogs and server-issued hosted defaults. */
export function seedWorkspaceCatalog(
  document: Y.Doc,
  ids: CatalogBootstrapIds,
  at: number,
): void {
  applyBootstrap(
    document,
    getCatalogRoots(document),
    decodeBootstrap(
      createBootstrap(
        () => {
          throw new Error('Catalog IDs required');
        },
        at,
        ids,
      ),
    ),
  );
}

/** HTTP and tab updates share the same atomic alias normalization. */
export function applyWorkspaceCatalogUpdate(
  document: Y.Doc,
  update: Uint8Array,
  aliases: readonly CatalogTeamAlias[],
  origin?: unknown,
): void {
  document.transact(() => {
    if (update.length) Y.applyUpdate(document, update, origin);
    remapWorkspaceCatalogTeams(document, aliases, origin);
  }, origin);
}

/** Rekey team references only; project/document identities and their metadata remain stable. */
export function remapWorkspaceCatalogTeams(
  document: Y.Doc,
  aliases: readonly CatalogTeamAlias[],
  origin?: unknown,
): void {
  if (!aliases.length) return;
  const roots = getCatalogRoots(document);
  document.transact(() => {
    for (const { from, to } of aliases) {
      if (from === to) continue;
      const old = roots.teams.get(from);
      if (old) {
        const team = decodeTeam(old.get('record'));
        if (!roots.teams.has(to))
          roots.teams.set(
            to,
            createRecordMap(encodeTeam({ ...team, id: to as TeamId }), null),
          );
        roots.teams.delete(from);
      }
      for (const record of roots.projects.values()) {
        const project = decodeProject(record.get('record'));
        if (project.teamId === from)
          record.set(
            'record',
            encodeProject({ ...project, teamId: to as TeamId }),
          );
      }
      for (const record of roots.workspaces.values()) {
        const workspace = decodeWorkspace(record.get('record'));
        if (
          workspace.location.kind === 'project' &&
          workspace.location.teamId === from
        )
          record.set(
            'record',
            encodeWorkspace({
              ...workspace,
              location: { ...workspace.location, teamId: to as TeamId },
            }),
          );
      }
      if (roots.identity.get('currentTeamId') === from)
        roots.identity.set('currentTeamId', to);
    }
  }, origin);
}
