import {
  decodeProject,
  decodeTeam,
  decodeWorkspace,
  encodeProject,
  encodeWorkspace,
} from '../catalogCodec';
import type { WorkspaceCatalog } from '../WorkspaceCatalog';
import { LocalWorkspacePreviewRepository } from './LocalWorkspacePreviewRepository';
import {
  readCurrentTeamId,
  readIdentity,
  writeCurrentTeamId,
} from './catalogBootstrap';
import {
  acquireCatalogResource,
  type LocalWorkspaceCatalogOptions,
} from './catalogResource';
import {
  createRecordMap,
  listWorkspaces,
  nextSortKey,
  readMutableWorkspace,
  readRecord,
  readRequiredTeam,
  requireTeam,
  sortedRecords,
  sortedTeams,
  writeWorkspace,
} from './catalogRecords';
import { recordVisit, readVisitRegister } from './catalogVisits';
import {
  assertActive,
  assertRoundTrips,
  requireGeneratedId,
  requireName,
  validateLocation,
} from './catalogValidation';
import type { Project, Workspace } from '../types';

export type { LocalWorkspaceCatalogOptions } from './catalogResource';
export { inspectLocalWorkspaceCatalogResourcesForTests } from './catalogResource';

export async function createLocalWorkspaceCatalog(
  options: LocalWorkspaceCatalogOptions = {},
): Promise<WorkspaceCatalog> {
  const resource = await acquireCatalogResource(options);
  return buildCatalogFacade(resource);
}

function buildCatalogFacade(
  resource: Awaited<ReturnType<typeof acquireCatalogResource>>,
): WorkspaceCatalog {
  const { ydoc, roots } = resource;
  const facadeListeners = new Set<() => void>();
  const dispatch = () => {
    for (const listener of [...facadeListeners]) {
      try {
        listener();
      } catch (error) {
        console.error('[LocalWorkspaceCatalog] subscriber failed', error);
      }
    }
  };
  resource.listeners.add(dispatch);
  let destroyed = false;
  const previews = new LocalWorkspacePreviewRepository({
    ydoc,
    values: resource.persistence.customValues(),
    previews: roots.previews,
    generateId: resource.generateId,
    leaseNamespace: requireGeneratedId(
      resource.generatePreviewLeaseNamespace(),
      'Workspace preview namespace',
    ),
    assertActive: () => assertActive(destroyed),
  });

  const catalog: WorkspaceCatalog = {
    previews,
    async getLocalIdentity() {
      assertActive(destroyed);
      return readIdentity(roots.identity);
    },

    async getCurrentTeam() {
      assertActive(destroyed);
      const teamId = readCurrentTeamId(roots.identity);
      return readRequiredTeam(roots.teams, teamId);
    },

    async listTeams() {
      assertActive(destroyed);
      return sortedTeams(roots.teams);
    },

    async setCurrentTeam(teamId) {
      assertActive(destroyed);
      const yTeam = roots.teams.get(teamId);
      // A stale id is an ordinary answer, not a thrown failure — and nothing
      // is written on the way out, so the current Team is left untouched.
      if (!yTeam) return { ok: false, reason: 'MissingTeam', teamId };
      const team = decodeTeam(readRecord(yTeam));
      ydoc.transact(() => {
        writeCurrentTeamId(roots.identity, teamId);
      }, catalog);
      return { ok: true, team };
    },

    async listProjects(teamId) {
      assertActive(destroyed);
      return sortedRecords(roots.projects, decodeProject, 'project').filter(
        (project) => project.teamId === teamId && project.trashedAt === null,
      );
    },

    async listWorkspaces(query) {
      assertActive(destroyed);
      return listWorkspaces(roots, query, previews, readVisitRegister);
    },

    async createProject(input) {
      assertActive(destroyed);
      const name = requireName(input.name);
      requireTeam(roots.teams, input.teamId);
      if (roots.projects.has(input.id)) {
        throw new Error(`Project "${input.id}" already exists`);
      }

      const sortKey = nextSortKey(roots.projects);
      const project: Project = {
        id: input.id,
        teamId: input.teamId,
        name,
        sortKey,
        createdBy: input.actorId,
        updatedBy: input.actorId,
        createdAt: input.at,
        updatedAt: input.at,
        trashedAt: null,
      };
      const persisted = assertRoundTrips(encodeProject(project), decodeProject);
      ydoc.transact(() => {
        roots.projects.set(project.id, createRecordMap(persisted, sortKey));
      }, catalog);
      return project;
    },

    async createWorkspace(input) {
      assertActive(destroyed);
      const name = requireName(input.name);
      validateLocation(roots, input.location);
      if (roots.workspaces.has(input.id)) {
        throw new Error(`Workspace "${input.id}" already exists`);
      }

      const sortKey = nextSortKey(roots.workspaces);
      const workspace: Workspace = {
        id: input.id,
        name,
        location: input.location,
        sortKey,
        createdBy: input.actorId,
        updatedBy: input.actorId,
        createdAt: input.at,
        updatedAt: input.at,
        trashedAt: null,
      };
      const persisted = assertRoundTrips(encodeWorkspace(workspace), decodeWorkspace);
      ydoc.transact(() => {
        roots.workspaces.set(workspace.id, createRecordMap(persisted, sortKey));
      }, catalog);
      return workspace;
    },

    async renameWorkspace(input) {
      assertActive(destroyed);
      const name = requireName(input.name);
      const workspace = readMutableWorkspace(roots.workspaces, input.id);
      writeWorkspace(ydoc, catalog, roots.workspaces, {
        ...workspace,
        name,
        updatedBy: input.actorId,
        updatedAt: input.at,
      });
    },

    async moveWorkspace(input) {
      assertActive(destroyed);
      validateLocation(roots, input.location);
      const workspace = readMutableWorkspace(roots.workspaces, input.id);
      writeWorkspace(ydoc, catalog, roots.workspaces, {
        ...workspace,
        location: input.location,
        updatedBy: input.actorId,
        updatedAt: input.at,
      });
    },

    async trashWorkspace(id, actorId, at) {
      assertActive(destroyed);
      const workspace = readMutableWorkspace(roots.workspaces, id);
      writeWorkspace(ydoc, catalog, roots.workspaces, {
        ...workspace,
        updatedBy: actorId,
        updatedAt: at,
        trashedAt: at,
      });
    },

    async recordVisit(workspaceId, userId, at, options) {
      options?.signal?.throwIfAborted();
      assertActive(destroyed);
      readMutableWorkspace(roots.workspaces, workspaceId);
      recordVisit(
        ydoc,
        catalog,
        roots.visits,
        resource.visitMaxima,
        workspaceId,
        userId,
        at,
        () => options?.signal?.throwIfAborted(),
      );
    },

    subscribe(listener) {
      assertActive(destroyed);
      facadeListeners.add(listener);
      return () => facadeListeners.delete(listener);
    },

    async destroy() {
      if (destroyed) return;
      destroyed = true;
      resource.listeners.delete(dispatch);
      facadeListeners.clear();
      await resource.release();
    },
  };

  return catalog;
}
